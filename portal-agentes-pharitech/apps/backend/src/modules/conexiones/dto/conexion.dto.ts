import { ArrayMaxSize, IsArray, IsIn, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/**
 * La forma de `config` y `secretos` depende del tipo y se valida en el servicio (conexiones-tipos.ts).
 * `secretos`: un valor vacío significa «no cambiar». Para borrar uno, nombrarlo en `borrarSecretos`.
 */
export class CrearConexionDto {
  @IsString() @IsNotEmpty({ message: 'Escribe un nombre.' }) @MaxLength(120)
  nombre!: string;

  @IsIn(['META_WHATSAPP', 'AGENTCORE', 'AWS'], { message: "tipo debe ser 'META_WHATSAPP', 'AGENTCORE' o 'AWS'." })
  tipo!: 'META_WHATSAPP' | 'AGENTCORE' | 'AWS';

  @IsOptional() @IsString() @MaxLength(400)
  descripcion?: string;

  @IsObject()
  config!: Record<string, unknown>;

  @IsOptional() @IsObject()
  secretos?: Record<string, string>;
}

export class EditarConexionDto {
  @IsOptional() @IsString() @IsNotEmpty({ message: 'Escribe un nombre.' }) @MaxLength(120)
  nombre?: string;

  @IsOptional() @IsString() @MaxLength(400)
  descripcion?: string;

  @IsOptional() @IsObject()
  config?: Record<string, unknown>;

  @IsOptional() @IsObject()
  secretos?: Record<string, string>;

  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true })
  borrarSecretos?: string[];
}

export class EstadoConexionDto {
  @IsIn(['ACTIVE', 'INACTIVE'], { message: "estado debe ser 'ACTIVE' o 'INACTIVE'." })
  estado!: 'ACTIVE' | 'INACTIVE';
}

export class CompartirConexionDto {
  @IsUUID('4', { message: 'userId debe ser un UUID.' })
  userId!: string;
}
