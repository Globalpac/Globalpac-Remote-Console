import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PREVIA_AUTO_MAX_LOTE } from '../previa.constants';

export class PreviaAutoSessaoDto {
  @IsUUID()
  sessao: string;
}

/** Pedido em lote dos cartões visíveis (modo automático). */
export class PreviaAutoLoteDto extends PreviaAutoSessaoDto {
  /** UUID das máquinas (campo `device_uuid` de /api/ab/peers). */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PREVIA_AUTO_MAX_LOTE)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(128, { each: true })
  maquinas: string[];
}

/** Busca das capturas prontas do lote (modo automático). */
export class PreviaAutoResultadosDto extends PreviaAutoSessaoDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PREVIA_AUTO_MAX_LOTE)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  pedidos: string[];
}
