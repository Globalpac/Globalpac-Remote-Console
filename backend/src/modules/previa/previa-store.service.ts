import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  PREVIA_LARGURA,
  PREVIA_MAX_PEDIDOS,
  PREVIA_PEDIDO_TTL_MS,
  PREVIA_QUALIDADE,
  PREVIA_RESULTADO_TTL_MS,
  PreviaModo,
  PreviaSituacao,
} from './previa.constants';

export interface PreviaResultado {
  situacao: PreviaSituacao;
  ociosoSegundos: number | null;
  /** JPEG em memória. É zerado assim que sai da memória. */
  jpeg: Buffer | null;
  erro: string | null;
}

interface Pedido {
  pedido: string;
  nonce: Buffer;
  uuid: string;
  deviceId: string;
  userGuid: string;
  modo: PreviaModo;
  /** Sessão do modo automático que fez o pedido (conta as capturas). */
  sessao: string | null;
  criadoEm: number;
  enviadoAoDispositivo: boolean;
  resultado: PreviaResultado | null;
  prontoEm: number | null;
}

export interface PreviaPedidoHeartbeat {
  nonce: string;
  largura: number;
  qualidade: number;
}

export type PreviaConsulta =
  | { status: 'aguardando' }
  | { status: 'expirada' }
  | { status: 'pronta'; resultado: PreviaResultado };

export class PreviaOcupadaError extends Error {}

/**
 * Pedidos de prévia em memória, com TTL curto.
 *
 * - Um pedido aberto por máquina.
 * - A imagem é entregue uma vez só a quem pediu e apagada na hora.
 * - Nada é persistido; reiniciar o Console apaga tudo.
 */
@Injectable()
export class PreviaStoreService implements OnModuleDestroy {
  private readonly pedidos = new Map<string, Pedido>();
  private readonly timer: NodeJS.Timeout | null;

  constructor(private readonly now: () => number = Date.now) {
    this.timer = setInterval(() => this.limpar(), 5_000);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    for (const pedido of [...this.pedidos.values()]) this.apagar(pedido);
  }

  /** Quantos pedidos estão na memória (só para teste e diagnóstico). */
  tamanho(): number {
    this.limpar();
    return this.pedidos.size;
  }

  criar(input: {
    userGuid: string;
    uuid: string;
    deviceId: string;
    modo?: PreviaModo;
    sessao?: string | null;
  }): string {
    this.limpar();
    const modo = input.modo ?? 'clique';
    for (const aberto of this.pedidos.values()) {
      if (aberto.uuid !== input.uuid || aberto.resultado) continue;
      if (aberto.userGuid === input.userGuid) {
        // O clique manda: se a TI pediu no menu, a visualização é auditada.
        if (modo === 'clique' && aberto.modo === 'auto') {
          aberto.modo = 'clique';
          aberto.sessao = null;
        }
        return aberto.pedido;
      }
      throw new PreviaOcupadaError('Já existe uma prévia em andamento.');
    }
    if (this.pedidos.size >= PREVIA_MAX_PEDIDOS) {
      throw new PreviaOcupadaError('Muitas prévias em andamento.');
    }
    const pedido: Pedido = {
      pedido: randomUUID(),
      nonce: randomBytes(32),
      uuid: input.uuid,
      deviceId: input.deviceId,
      userGuid: input.userGuid,
      modo,
      sessao: modo === 'auto' ? (input.sessao ?? null) : null,
      criadoEm: this.now(),
      enviadoAoDispositivo: false,
      resultado: null,
      prontoEm: null,
    };
    this.pedidos.set(pedido.pedido, pedido);
    return pedido.pedido;
  }

  /** Chamado pelo heartbeat. Entrega o pedido uma vez só. */
  paraHeartbeat(uuid: string): PreviaPedidoHeartbeat | null {
    this.limpar();
    for (const pedido of this.pedidos.values()) {
      if (pedido.uuid !== uuid || pedido.enviadoAoDispositivo) continue;
      if (pedido.resultado) continue;
      pedido.enviadoAoDispositivo = true;
      return {
        nonce: pedido.nonce.toString('hex'),
        largura: PREVIA_LARGURA,
        qualidade: PREVIA_QUALIDADE,
      };
    }
    return null;
  }

  /** Resposta da máquina. Só aceita o nonce do pedido aberto. */
  responder(
    uuid: string,
    nonceHex: string,
    resultado: PreviaResultado,
  ): boolean {
    this.limpar();
    if (!/^[0-9a-f]{64}$/i.test(nonceHex)) return false;
    const nonce = Buffer.from(nonceHex, 'hex');
    for (const pedido of this.pedidos.values()) {
      if (pedido.uuid !== uuid || pedido.resultado) continue;
      if (!pedido.enviadoAoDispositivo) continue;
      if (!timingSafeEqual(pedido.nonce, nonce)) continue;
      pedido.resultado = resultado;
      pedido.prontoEm = this.now();
      return true;
    }
    return false;
  }

  /** Consulta de quem pediu. A imagem sai da memória na primeira leitura. */
  consultar(pedidoId: string, userGuid: string): PreviaConsulta {
    this.limpar();
    const pedido = this.pedidos.get(pedidoId);
    if (!pedido || pedido.userGuid !== userGuid) return { status: 'expirada' };
    if (!pedido.resultado) return { status: 'aguardando' };
    const resultado = pedido.resultado;
    const copia: PreviaResultado = {
      ...resultado,
      jpeg: resultado.jpeg ? Buffer.from(resultado.jpeg) : null,
    };
    this.apagar(pedido);
    return { status: 'pronta', resultado: copia };
  }

  /** Desfaz um pedido (por exemplo, quando a auditoria falhou). */
  descartar(pedidoId: string): void {
    const pedido = this.pedidos.get(pedidoId);
    if (pedido) this.apagar(pedido);
  }

  /** Dados do pedido para a auditoria (sem imagem). */
  info(pedidoId: string): {
    uuid: string;
    deviceId: string;
    modo: PreviaModo;
    sessao: string | null;
  } | null {
    const pedido = this.pedidos.get(pedidoId);
    return pedido
      ? {
          uuid: pedido.uuid,
          deviceId: pedido.deviceId,
          modo: pedido.modo,
          sessao: pedido.sessao,
        }
      : null;
  }

  private limpar(): void {
    const agora = this.now();
    for (const pedido of [...this.pedidos.values()]) {
      const venceu = pedido.prontoEm
        ? agora - pedido.prontoEm > PREVIA_RESULTADO_TTL_MS
        : agora - pedido.criadoEm > PREVIA_PEDIDO_TTL_MS;
      if (venceu) this.apagar(pedido);
    }
  }

  private apagar(pedido: Pedido): void {
    pedido.resultado?.jpeg?.fill(0);
    pedido.nonce.fill(0);
    this.pedidos.delete(pedido.pedido);
  }
}
