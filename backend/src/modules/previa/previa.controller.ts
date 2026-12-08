import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Peer } from '../../common/entities/peer.entity';
import { Public } from '../auth/decorators/public.decorator';
import { SkipConsoleAudit } from '../rbac/decorators/skip-console-audit.decorator';
import { RbacAuditService } from '../rbac/services/rbac-audit.service';
import {
  PreviaAutoLoteDto,
  PreviaAutoResultadosDto,
  PreviaAutoSessaoDto,
} from './dto/previa-auto.dto';
import { PreviaPedirDto } from './dto/previa-pedir.dto';
import { PreviaRespostaDto } from './dto/previa-resposta.dto';
import {
  PREVIA_AUDIT_AUTO_TARGET,
  PreviaAutoService,
} from './previa-auto.service';
import {
  PreviaAcessoService,
  PreviaNegadaError,
} from './previa-acesso.service';
import { decodePreviaJpeg } from './previa-jpeg';
import { PreviaOcupadaError, PreviaStoreService } from './previa-store.service';
import {
  PREVIA_AUTO_INTERVALO_S,
  PREVIA_AUTO_MAX_LOTE,
  type PreviaModo,
} from './previa.constants';

interface RequestWithUser {
  user?: { id?: string };
  id?: string;
}

export const PREVIA_AUDIT_TARGET = 'device';
export const PREVIA_AUDIT_PEDIR = 'previa.pedir';
export const PREVIA_AUDIT_VER = 'previa.ver';
export const PREVIA_AUDIT_AUTO_PEDIR = 'previa.auto.pedir';

function userGuidOf(req: RequestWithUser): string {
  const guid = req.user?.id;
  if (!guid) {
    throw new HttpException(
      { ok: false, error: 'login', message: 'Faça login.' },
      401,
    );
  }
  return guid;
}

/**
 * Prévia da tela antes de conectar (Globalpac-Remote #20).
 *
 * Modo clique (item "Prévia" no menu da máquina): cada pedido e cada
 * visualização ficam na auditoria.
 * - GET  /api/remoto/previa/permissao        a TI pode ver?
 * - POST /api/remoto/previa/:uuid            pede uma prévia (audita; corpo opcional: modo)
 * - GET  /api/remoto/previa/pedido/:pedido   busca o resultado (uma vez só)
 *
 * Modo automático (miniatura no cartão): a auditoria grava só o ligar e o
 * desligar, com a contagem de capturas.
 * - POST /api/remoto/previa/auto/ligar       liga e devolve a sessão
 * - POST /api/remoto/previa/auto/lote        pede os cartões visíveis (até 12)
 * - POST /api/remoto/previa/auto/resultados  busca as capturas prontas do lote
 * - POST /api/remoto/previa/auto/desligar    desliga e fecha a contagem
 *
 * - POST /api/remoto/previa/resposta         o Conecta manda a captura (sem login)
 *
 * Em todas as rotas da TI o servidor confere a conta (ativa, grupo da TI e
 * 2FA) e, para cada máquina, o devices.view.
 */
@Controller('remoto/previa')
export class PreviaController {
  constructor(
    private readonly acesso: PreviaAcessoService,
    private readonly store: PreviaStoreService,
    private readonly audit: RbacAuditService,
    private readonly auto: PreviaAutoService,
  ) {}

  /** Confere a conta da TI. Negado fica na auditoria. */
  private async exigirTi(
    userGuid: string,
    action: string,
    req: RequestWithUser,
  ): Promise<void> {
    try {
      await this.acesso.exigirTi(userGuid);
    } catch (error) {
      if (error instanceof PreviaNegadaError) {
        await this.audit.recordDenied({
          actorUserGuid: userGuid,
          targetType: PREVIA_AUDIT_AUTO_TARGET,
          targetGuid: null,
          action,
          reason: error.motivo,
          requestId: req.id,
        });
      }
      throw error;
    }
  }

  private ocupada(error: unknown): never {
    if (error instanceof PreviaOcupadaError) {
      throw new HttpException(
        { ok: false, error: 'ocupada', message: error.message },
        409,
      );
    }
    throw error;
  }

  @Get('permissao')
  @Header('Cache-Control', 'no-store')
  async permissao(@Req() req: RequestWithUser) {
    return { ok: true, permitido: await this.acesso.podeVer(userGuidOf(req)) };
  }

  @Public()
  @SkipConsoleAudit()
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @Post('resposta')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  resposta(@Body() body: PreviaRespostaDto) {
    const jpeg = decodePreviaJpeg(body.jpeg);
    if (body.jpeg && !jpeg) {
      throw new HttpException({ ok: false, error: 'jpeg_invalido' }, 400);
    }
    const aceito = this.store.responder(body.uuid, body.nonce, {
      situacao: body.situacao,
      ociosoSegundos:
        typeof body.ocioso_s === 'number' ? Math.floor(body.ocioso_s) : null,
      jpeg,
      erro: body.erro?.trim() || null,
    });
    if (!aceito) {
      jpeg?.fill(0);
      throw new HttpException({ ok: false, error: 'pedido_invalido' }, 404);
    }
    return { ok: true };
  }

  @SkipConsoleAudit()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(':uuid')
  @HttpCode(HttpStatus.ACCEPTED)
  @Header('Cache-Control', 'no-store')
  async pedir(
    @Param('uuid') uuid: string,
    @Req() req: RequestWithUser,
    @Body() body: PreviaPedirDto = {},
  ) {
    const userGuid = userGuidOf(req);
    const modo: PreviaModo = body?.modo ?? 'clique';
    let peer: Peer;
    try {
      peer = await this.acesso.exigirMaquina(userGuid, uuid);
    } catch (error) {
      if (error instanceof PreviaNegadaError) {
        await this.audit.recordDenied({
          actorUserGuid: userGuid,
          targetType: PREVIA_AUDIT_TARGET,
          targetGuid: uuid,
          action: PREVIA_AUDIT_PEDIR,
          reason: error.motivo,
          beforeState: { modo },
          requestId: req.id,
        });
      }
      throw error;
    }

    if (modo === 'auto') {
      // No automático quem fica na auditoria é a sessão (ligar e desligar).
      if (!body.sessao) {
        throw new HttpException(
          {
            ok: false,
            error: 'sessao_invalida',
            message: 'Ligue a miniatura automática antes.',
          },
          409,
        );
      }
      this.auto.validar(body.sessao, userGuid);
      try {
        const pedido = this.store.criar({
          userGuid,
          uuid,
          deviceId: peer.id,
          modo,
          sessao: body.sessao,
        });
        return { ok: true, pedido, modo };
      } catch (error) {
        this.ocupada(error);
      }
    }

    let pedido: string;
    try {
      pedido = this.store.criar({ userGuid, uuid, deviceId: peer.id, modo });
    } catch (error) {
      this.ocupada(error);
    }

    // Sem auditoria, sem prévia: se não gravar, o pedido é desfeito.
    try {
      await this.audit.record({
        actorUserGuid: userGuid,
        targetType: PREVIA_AUDIT_TARGET,
        targetGuid: uuid,
        action: PREVIA_AUDIT_PEDIR,
        result: 'allowed',
        afterState: { id: peer.id, pedido, modo },
        requestId: req.id ?? null,
      });
    } catch {
      this.store.descartar(pedido);
      throw new HttpException(
        {
          ok: false,
          error: 'auditoria',
          message: 'Não foi possível registrar a prévia. Tente de novo.',
        },
        503,
      );
    }
    return { ok: true, pedido, modo };
  }

  @SkipConsoleAudit()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('auto/ligar')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async autoLigar(@Req() req: RequestWithUser) {
    const userGuid = userGuidOf(req);
    await this.exigirTi(userGuid, 'previa.auto.ligar', req);
    const { sessao, nova } = await this.auto.ligar(userGuid, req.id);
    return {
      ok: true,
      sessao,
      nova,
      intervalo_s: PREVIA_AUTO_INTERVALO_S,
      max_cartoes: PREVIA_AUTO_MAX_LOTE,
    };
  }

  @SkipConsoleAudit()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('auto/lote')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async autoLote(@Body() body: PreviaAutoLoteDto, @Req() req: RequestWithUser) {
    const userGuid = userGuidOf(req);
    await this.exigirTi(userGuid, PREVIA_AUDIT_AUTO_PEDIR, req);
    this.auto.validar(body.sessao, userGuid);

    const pedidos: { maquina: string; pedido: string }[] = [];
    const negadas: string[] = [];
    const ocupadas: string[] = [];
    for (const uuid of body.maquinas) {
      let peer: Peer;
      try {
        // A conta da TI já foi conferida; falta o devices.view de cada máquina.
        peer = await this.acesso.exigirAcessoMaquina(userGuid, uuid);
      } catch (error) {
        if (
          error instanceof ForbiddenException ||
          error instanceof NotFoundException
        ) {
          negadas.push(uuid);
          continue;
        }
        throw error;
      }
      try {
        const pedido = this.store.criar({
          userGuid,
          uuid,
          deviceId: peer.id,
          modo: 'auto',
          sessao: body.sessao,
        });
        pedidos.push({ maquina: uuid, pedido });
      } catch (error) {
        if (!(error instanceof PreviaOcupadaError)) throw error;
        ocupadas.push(uuid);
      }
    }
    this.auto.contarLote(body.sessao);
    return { ok: true, pedidos, negadas, ocupadas };
  }

  @SkipConsoleAudit()
  @Throttle({ default: { limit: 240, ttl: 60_000 } })
  @Post('auto/resultados')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async autoResultados(
    @Body() body: PreviaAutoResultadosDto,
    @Req() req: RequestWithUser,
  ) {
    const userGuid = userGuidOf(req);
    await this.exigirTi(userGuid, PREVIA_AUDIT_AUTO_PEDIR, req);
    this.auto.validar(body.sessao, userGuid);

    const resultados: Record<string, unknown>[] = [];
    for (const pedidoId of body.pedidos) {
      const info = this.store.info(pedidoId);
      // Pedido do clique tem a auditoria própria; não sai por aqui.
      if (info && (info.modo !== 'auto' || info.sessao !== body.sessao)) {
        resultados.push({ pedido: pedidoId, status: 'invalida' });
        continue;
      }
      const consulta = this.store.consultar(pedidoId, userGuid);
      if (consulta.status !== 'pronta') {
        resultados.push({ pedido: pedidoId, status: consulta.status });
        continue;
      }
      const { resultado } = consulta;
      this.auto.contarCaptura(body.sessao, resultado.jpeg !== null);
      resultados.push({
        pedido: pedidoId,
        status: 'pronta',
        situacao: resultado.situacao,
        ocioso_s: resultado.ociosoSegundos,
        imagem: resultado.jpeg
          ? `data:image/jpeg;base64,${resultado.jpeg.toString('base64')}`
          : null,
        erro: resultado.erro,
      });
      resultado.jpeg?.fill(0);
    }
    return { ok: true, resultados };
  }

  @SkipConsoleAudit()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('auto/desligar')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async autoDesligar(
    @Body() body: PreviaAutoSessaoDto,
    @Req() req: RequestWithUser,
  ) {
    // Desligar não exige a conta da TI de novo: quem perdeu o acesso também
    // precisa conseguir fechar a sessão e deixar a contagem na auditoria.
    const userGuid = userGuidOf(req);
    const fim = await this.auto.desligar(body.sessao, userGuid, req.id);
    return fim
      ? {
          ok: true,
          capturas: fim.capturas,
          com_imagem: fim.comImagem,
          lotes: fim.lotes,
        }
      : { ok: true, ja_encerrada: true };
  }

  @SkipConsoleAudit()
  @Get('pedido/:pedido')
  @Header('Cache-Control', 'no-store')
  async consultar(
    @Param('pedido', new ParseUUIDPipe()) pedido: string,
    @Req() req: RequestWithUser,
  ) {
    const userGuid = userGuidOf(req);
    await this.acesso.exigirTi(userGuid);
    const info = this.store.info(pedido);
    if (info?.modo === 'auto') {
      throw new HttpException(
        {
          ok: false,
          error: 'modo_auto',
          message: 'Esse pedido é da miniatura automática.',
        },
        409,
      );
    }
    const consulta = this.store.consultar(pedido, userGuid);
    if (consulta.status !== 'pronta') return { ok: true, ...consulta };

    const { resultado } = consulta;
    try {
      await this.audit.record({
        actorUserGuid: userGuid,
        targetType: PREVIA_AUDIT_TARGET,
        targetGuid: info?.uuid ?? null,
        action: PREVIA_AUDIT_VER,
        result: 'allowed',
        afterState: {
          id: info?.deviceId ?? null,
          pedido,
          modo: 'clique',
          situacao: resultado.situacao,
          imagem: resultado.jpeg ? 'sim' : 'nao',
        },
        requestId: req.id ?? null,
      });
    } catch {
      resultado.jpeg?.fill(0);
      throw new HttpException(
        {
          ok: false,
          error: 'auditoria',
          message: 'Não foi possível registrar a prévia. Tente de novo.',
        },
        503,
      );
    }
    const imagem = resultado.jpeg
      ? `data:image/jpeg;base64,${resultado.jpeg.toString('base64')}`
      : null;
    resultado.jpeg?.fill(0);
    return {
      ok: true,
      status: 'pronta' as const,
      situacao: resultado.situacao,
      ocioso_s: resultado.ociosoSegundos,
      imagem,
      erro: resultado.erro,
    };
  }
}
