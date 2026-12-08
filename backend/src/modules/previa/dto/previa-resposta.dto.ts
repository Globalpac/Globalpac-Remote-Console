import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import {
  PREVIA_MAX_JPEG_BYTES,
  PREVIA_SITUACOES,
  type PreviaSituacao,
} from '../previa.constants';

/** Base64 de um JPEG de até PREVIA_MAX_JPEG_BYTES. */
const MAX_BASE64 = Math.ceil(PREVIA_MAX_JPEG_BYTES / 3) * 4;

/** Resposta do Conecta. Chega sem login; o nonce do pedido é a prova. */
export class PreviaRespostaDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  id: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  uuid: string;

  @IsString()
  @Matches(/^[0-9a-f]{64}$/i)
  nonce: string;

  @IsIn(PREVIA_SITUACOES)
  situacao: PreviaSituacao;

  @IsOptional()
  @IsInt()
  @Min(0)
  ocioso_s?: number;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_BASE64)
  @Matches(/^[A-Za-z0-9+/]+={0,2}$/)
  jpeg?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  erro?: string;
}
