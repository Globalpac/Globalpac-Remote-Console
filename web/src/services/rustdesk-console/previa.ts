import { request } from '@umijs/max';

/** Prévia da tela antes de conectar (Globalpac-Remote #20). */

export type PreviaSituacao = 'logado' | 'ocioso' | 'bloqueado' | 'sem_usuario';

export type PreviaPronta = {
  status: 'pronta';
  situacao: PreviaSituacao;
  ocioso_s: number | null;
  /** data:image/jpeg;base64,... Só na memória da página. */
  imagem: string | null;
  erro: string | null;
};

export type PreviaConsulta =
  | { status: 'aguardando' }
  | { status: 'expirada' }
  | PreviaPronta;

const skipErrorHandler = true;

export async function getPreviaPermissao(): Promise<boolean> {
  try {
    const data = await request<{ permitido?: boolean }>(
      '/api/remoto/previa/permissao',
      { method: 'GET', skipErrorHandler },
    );
    return data.permitido === true;
  } catch {
    return false;
  }
}

export async function pedirPrevia(uuid: string): Promise<string> {
  const data = await request<{ pedido: string }>(
    `/api/remoto/previa/${encodeURIComponent(uuid)}`,
    { method: 'POST', skipErrorHandler },
  );
  return data.pedido;
}

export async function consultarPrevia(pedido: string): Promise<PreviaConsulta> {
  return request<PreviaConsulta>(
    `/api/remoto/previa/pedido/${encodeURIComponent(pedido)}`,
    { method: 'GET', skipErrorHandler },
  );
}

/**
 * Espera a máquina responder. O Conecta busca o pedido no próximo heartbeat
 * (até 15 s), então o prazo padrão é de 45 s, igual ao TTL do servidor.
 */
export async function aguardarPrevia(
  pedido: string,
  options: {
    consultar?: (pedido: string) => Promise<PreviaConsulta>;
    esperar?: (ms: number) => Promise<void>;
    intervaloMs?: number;
    prazoMs?: number;
    cancelado?: () => boolean;
  } = {},
): Promise<PreviaPronta | null> {
  const consultar = options.consultar ?? consultarPrevia;
  const esperar =
    options.esperar ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const intervalo = options.intervaloMs ?? 1500;
  const tentativas = Math.ceil((options.prazoMs ?? 45_000) / intervalo);
  for (let i = 0; i < tentativas; i += 1) {
    if (options.cancelado?.()) return null;
    const consulta = await consultar(pedido);
    if (consulta.status === 'pronta') return consulta;
    if (consulta.status === 'expirada') return null;
    await esperar(intervalo);
  }
  return null;
}

export function previaSituacaoTexto(
  situacao: PreviaSituacao,
  ociosoSegundos: number | null,
): string {
  switch (situacao) {
    case 'logado':
      return 'Em uso';
    case 'ocioso': {
      const minutos = Math.max(1, Math.floor((ociosoSegundos ?? 0) / 60));
      return `Ocioso há ${minutos} min`;
    }
    case 'bloqueado':
      return 'Tela bloqueada';
    case 'sem_usuario':
      return 'Ninguém logado';
    default:
      return situacao;
  }
}
