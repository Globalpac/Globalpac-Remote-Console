import {
  HttpException,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RbacAuditService } from '../rbac/services/rbac-audit.service';
import {
  PREVIA_AUTO_INTERVALO_S,
  PREVIA_AUTO_MAX_LOTE,
  PREVIA_AUTO_OCIOSO_MS,
} from './previa.constants';

export const PREVIA_AUDIT_AUTO_TARGET = 'previa';
export const PREVIA_AUDIT_AUTO_LIGAR = 'previa.auto.ligar';
export const PREVIA_AUDIT_AUTO_DESLIGAR = 'previa.auto.desligar';

const MAX_TENTATIVAS_AUDITORIA = 5;

interface Sessao {
  sessao: string;
  userGuid: string;
  ligadaEm: number;
  ultimoUso: number;
  lotes: number;
  capturas: number;
  comImagem: number;
  tentativasAuditoria: number;
}

export type PreviaAutoMotivo = 'usuario' | 'expirou' | 'console_encerrou';

function auditoriaIndisponivel(): HttpException {
  return new HttpException(
    {
      ok: false,
      error: 'auditoria',
      message: 'Não foi possível registrar a prévia. Tente de novo.',
    },
    503,
  );
}

/**
 * Sessões da miniatura automática (modo auto), só em memória.
 *
 * A auditoria do modo automático grava um evento ao ligar e outro ao
 * desligar, com a contagem de capturas. Não grava um evento por captura.
 * Sem o evento de ligar não há sessão; a sessão que ninguém desligou
 * (app fechado, rede caiu) é encerrada e auditada depois de PREVIA_AUTO_OCIOSO_MS.
 */
@Injectable()
export class PreviaAutoService implements OnModuleDestroy {
  private readonly logger = new Logger(PreviaAutoService.name);
  private readonly sessoes = new Map<string, Sessao>();
  private readonly timer: NodeJS.Timeout;

  constructor(
    private readonly audit: RbacAuditService,
    private readonly now: () => number = Date.now,
  ) {
    this.timer = setInterval(() => void this.varrer(), 10_000);
    this.timer.unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await Promise.allSettled(
      [...this.sessoes.values()].map((s) =>
        this.encerrar(s, 'console_encerrou', null),
      ),
    );
  }

  /** Sessões abertas agora (teste e diagnóstico). */
  abertas(): number {
    return this.sessoes.size;
  }

  /** Liga o modo automático. Quem já tem sessão aberta recebe a mesma, sem evento novo. */
  async ligar(
    userGuid: string,
    requestId?: string | null,
  ): Promise<{ sessao: string; nova: boolean }> {
    for (const aberta of this.sessoes.values()) {
      if (aberta.userGuid !== userGuid) continue;
      aberta.ultimoUso = this.now();
      return { sessao: aberta.sessao, nova: false };
    }
    const agora = this.now();
    const sessao: Sessao = {
      sessao: randomUUID(),
      userGuid,
      ligadaEm: agora,
      ultimoUso: agora,
      lotes: 0,
      capturas: 0,
      comImagem: 0,
      tentativasAuditoria: 0,
    };
    // Sem auditoria, sem sessão.
    try {
      await this.audit.record({
        actorUserGuid: userGuid,
        targetType: PREVIA_AUDIT_AUTO_TARGET,
        targetGuid: null,
        action: PREVIA_AUDIT_AUTO_LIGAR,
        result: 'allowed',
        afterState: {
          sessao: sessao.sessao,
          intervalo_s: PREVIA_AUTO_INTERVALO_S,
          max_cartoes: PREVIA_AUTO_MAX_LOTE,
        },
        requestId: requestId ?? null,
      });
    } catch {
      throw auditoriaIndisponivel();
    }
    this.sessoes.set(sessao.sessao, sessao);
    return { sessao: sessao.sessao, nova: true };
  }

  /** A sessão tem que existir e ser de quem chama. Renova o prazo. */
  validar(sessaoId: string, userGuid: string): void {
    const sessao = this.sessoes.get(sessaoId);
    if (!sessao || sessao.userGuid !== userGuid) {
      throw new HttpException(
        {
          ok: false,
          error: 'sessao_invalida',
          message: 'Ligue a miniatura automática de novo.',
        },
        409,
      );
    }
    sessao.ultimoUso = this.now();
  }

  /** Um lote de pedidos dos cartões visíveis. */
  contarLote(sessaoId: string): void {
    const sessao = this.sessoes.get(sessaoId);
    if (sessao) sessao.lotes += 1;
  }

  contarCaptura(sessaoId: string | null, comImagem: boolean): void {
    if (!sessaoId) return;
    const sessao = this.sessoes.get(sessaoId);
    if (!sessao) return;
    sessao.capturas += 1;
    if (comImagem) sessao.comImagem += 1;
  }

  /** Desliga. Quem manda de novo (ou já expirou) recebe `null`, sem evento novo. */
  async desligar(
    sessaoId: string,
    userGuid: string,
    requestId?: string | null,
  ): Promise<{ capturas: number; comImagem: number; lotes: number } | null> {
    const sessao = this.sessoes.get(sessaoId);
    if (!sessao || sessao.userGuid !== userGuid) return null;
    // Tira da lista antes: dois "desligar" ao mesmo tempo gravam um evento só.
    this.sessoes.delete(sessao.sessao);
    try {
      await this.registrarFim(sessao, 'usuario', requestId ?? null);
    } catch {
      this.sessoes.set(sessao.sessao, sessao);
      throw auditoriaIndisponivel();
    }
    return {
      capturas: sessao.capturas,
      comImagem: sessao.comImagem,
      lotes: sessao.lotes,
    };
  }

  /** Encerra sessões paradas e grava o desligar delas. */
  async varrer(): Promise<void> {
    const agora = this.now();
    for (const sessao of [...this.sessoes.values()]) {
      if (agora - sessao.ultimoUso <= PREVIA_AUTO_OCIOSO_MS) continue;
      await this.encerrar(sessao, 'expirou', null);
    }
  }

  private async encerrar(
    sessao: Sessao,
    motivo: PreviaAutoMotivo,
    requestId: string | null,
  ): Promise<void> {
    try {
      await this.registrarFim(sessao, motivo, requestId);
      this.sessoes.delete(sessao.sessao);
    } catch (error: unknown) {
      sessao.tentativasAuditoria += 1;
      const message = error instanceof Error ? error.message : String(error);
      if (sessao.tentativasAuditoria >= MAX_TENTATIVAS_AUDITORIA) {
        this.sessoes.delete(sessao.sessao);
        this.logger.error(
          `Sessão automática encerrada sem auditoria depois de ${sessao.tentativasAuditoria} tentativas: ${message}`,
        );
      } else {
        this.logger.warn(`Auditoria do fim da sessão automática: ${message}`);
      }
    }
  }

  private async registrarFim(
    sessao: Sessao,
    motivo: PreviaAutoMotivo,
    requestId: string | null,
  ): Promise<void> {
    const fim = motivo === 'usuario' ? this.now() : sessao.ultimoUso;
    await this.audit.record({
      actorUserGuid: sessao.userGuid,
      targetType: PREVIA_AUDIT_AUTO_TARGET,
      targetGuid: null,
      action: PREVIA_AUDIT_AUTO_DESLIGAR,
      result: 'allowed',
      afterState: {
        sessao: sessao.sessao,
        motivo,
        capturas: sessao.capturas,
        com_imagem: sessao.comImagem,
        lotes: sessao.lotes,
        duracao_s: Math.max(0, Math.round((fim - sessao.ligadaEm) / 1000)),
      },
      requestId,
    });
  }
}
