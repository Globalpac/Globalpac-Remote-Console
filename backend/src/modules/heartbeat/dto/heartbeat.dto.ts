import {
  IsString,
  IsNumber,
  IsNotEmpty,
  IsOptional,
  IsArray,
  IsIn,
  MaxLength,
} from 'class-validator';

/**
 * HeartbeatDto
 * Used for reporting device heartbeat data
 */
export class HeartbeatDto {
  @IsString()
  @IsNotEmpty()
  id: string;

  @IsString()
  @IsNotEmpty()
  uuid: string;

  @IsNumber()
  @IsNotEmpty()
  ver: number;

  @IsNumber()
  @IsNotEmpty()
  modified_at: number;

  /**
   * List of currently active connection IDs
   * The client reports the active connections it currently holds; the server uses this to maintain connection state
   */
  @IsOptional()
  @IsArray()
  conns?: number[];

  /**
   * Acesso contínuo do Suporte instalado (#55): "on" ou "off".
   */
  @IsOptional()
  @IsIn(['on', 'off'])
  'globalpac-clientes'?: string;

  /**
   * Senha fixa do acesso contínuo (#55), só com "on". Nunca vai para log.
   */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  'globalpac-clientes-senha'?: string;
}
