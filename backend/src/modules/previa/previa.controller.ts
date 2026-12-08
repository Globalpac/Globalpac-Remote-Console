import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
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
import { PreviaRespostaDto } from './dto/previa-resposta.dto';
import {
  PreviaAcessoService,
  PreviaNegadaError,
} from './previa-acesso.service';
import { decodePreviaJpeg } from './previa-jpeg';
import { PreviaOcupadaError, PreviaStoreService } from './previa-store.service';

interface RequestWithUser {
  user?: { id?: string };
  id?: string;
}

export const PREVIA_AUDIT_TARGET = 'device';
export const PREVIA_AUDIT_PEDIR = 'previa.pedir';
export const PREVIA_AUDIT_VER = 'previa.ver';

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
 * - GET  /api/remoto/previa/permissao        a TI pode ver?
 * - POST /api/remoto/previa/:uuid            pede uma prévia (audita)
 * - GET  /api/remoto/previa/pedido/:pedido   busca o resultado (uma vez só)
 * - POST /api/remoto/previa/resposta         o Conecta manda a captura (sem login)
 */
@Controller('remoto/previa')
export class PreviaController {
  constructor(
    private readonly acesso: PreviaAcessoService,
    private readonly store: PreviaStoreService,
    private readonly audit: RbacAuditService,
  ) {}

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
  async pedir(@Param('uuid') uuid: string, @Req() req: RequestWithUser) {
    const userGuid = userGuidOf(req);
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
          requestId: req.id,
        });
      }
      throw error;
    }

    let pedido: string;
    try {
      pedido = this.store.criar({ userGuid, uuid, deviceId: peer.id });
    } catch (error) {
      if (error instanceof PreviaOcupadaError) {
        throw new HttpException(
          { ok: false, error: 'ocupada', message: error.message },
          409,
        );
      }
      throw error;
    }

    // Sem auditoria, sem prévia: se não gravar, o pedido é desfeito.
    try {
      await this.audit.record({
        actorUserGuid: userGuid,
        targetType: PREVIA_AUDIT_TARGET,
        targetGuid: uuid,
        action: PREVIA_AUDIT_PEDIR,
        result: 'allowed',
        afterState: { id: peer.id, pedido },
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
    return { ok: true, pedido };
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
