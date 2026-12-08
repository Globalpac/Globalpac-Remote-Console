/**
 * Prévia da tela antes de conectar (Globalpac-Remote #20).
 *
 * Tudo fica só na memória do processo. Nada vai para o banco, disco ou log.
 */

/** Grupo de usuários que pode pedir prévia. Sobrescreva com PREVIA_GRUPO_TI. */
export const PREVIA_GRUPO_PADRAO = 'TI';

/** Tempo para a máquina buscar o pedido no heartbeat (15 s) e responder. */
export const PREVIA_PEDIDO_TTL_MS = 45_000;

/** Tempo que a imagem pronta espera a TI buscar. Depois é apagada. */
export const PREVIA_RESULTADO_TTL_MS = 15_000;

/** Limite de pedidos abertos ao mesmo tempo no Console inteiro (12 por pessoa da TI no modo automático). */
export const PREVIA_MAX_PEDIDOS = 200;

/**
 * Modo da prévia, gravado na auditoria.
 * - clique: a TI pediu no menu da máquina. Cada pedido e cada visualização ficam na auditoria.
 * - auto: miniatura automática no cartão. Só ligar e desligar ficam na auditoria, com a contagem.
 */
export const PREVIA_MODOS = ['clique', 'auto'] as const;
export type PreviaModo = (typeof PREVIA_MODOS)[number];

/** Modo automático: o app atualiza a cada 15 s, no máximo 12 cartões por vez. */
export const PREVIA_AUTO_INTERVALO_S = 15;
export const PREVIA_AUTO_MAX_LOTE = 12;

/** Sessão automática sem nenhum pedido por este tempo é encerrada (e auditada). */
export const PREVIA_AUTO_OCIOSO_MS = 5 * 60_000;

/** Largura máxima e qualidade JPEG pedidas ao Conecta. */
export const PREVIA_LARGURA = 320;
export const PREVIA_QUALIDADE = 50;

/** Tamanho máximo do JPEG recebido (bytes). O body JSON do Express aceita 100 KB. */
export const PREVIA_MAX_JPEG_BYTES = 60_000;

export const PREVIA_SITUACOES = [
  'logado',
  'ocioso',
  'bloqueado',
  'sem_usuario',
] as const;

export type PreviaSituacao = (typeof PREVIA_SITUACOES)[number];

/** Campo novo na resposta do heartbeat. O cliente RustDesk ignora campos que não conhece. */
export const PREVIA_HEARTBEAT_CAMPO = 'globalpac_preview';

export function previaGrupoTi(): string {
  const raw = process.env.PREVIA_GRUPO_TI?.trim();
  return (raw || PREVIA_GRUPO_PADRAO).toLowerCase();
}
