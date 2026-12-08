import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PREVIA_MODOS, type PreviaModo } from '../previa.constants';

/** Pedido de uma prévia de uma máquina. Sem corpo, vale `clique`. */
export class PreviaPedirDto {
  /** `auto` só vale com uma sessão ligada (a sessão é quem fica na auditoria). */
  @IsOptional()
  @IsIn(PREVIA_MODOS)
  modo?: PreviaModo;

  @IsOptional()
  @IsUUID()
  sessao?: string;
}
