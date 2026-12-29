import { IsInt, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';

/** Body de POST /admin/desarrollo/plantillas: guarda el flujo de un agente como plantilla. */
export class CreateTemplateDto {
  @IsUUID('4')
  agentId!: string;

  @IsString() @MinLength(3) @MaxLength(120)
  nombre!: string;

  @IsOptional() @IsString() @MaxLength(400)
  descripcion?: string;

  @IsOptional() @IsString() @MaxLength(60)
  categoria?: string;
}

/**
 * Body de PATCH /admin/desarrollo/plantillas/:id: cambia los datos de la ficha y, si viene `agentId`, reemplaza
 * el contenido con el flujo guardado de ese agente. Cada cambio crea una versión nueva (el historial es inmutable).
 */
export class UpdateTemplateDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(120)
  nombre?: string;

  @IsOptional() @IsString() @MaxLength(400)
  descripcion?: string;

  @IsOptional() @IsString() @MaxLength(60)
  categoria?: string;

  @IsOptional() @IsUUID('4')
  agentId?: string;

  /** Qué cambió (queda en el historial). */
  @IsOptional() @IsString() @MaxLength(300)
  nota?: string;

  /** Versión que el usuario estaba viendo: si ya hay otra, 409 y no se sobrescribe. */
  @IsOptional() @IsInt() @Min(1)
  baseVersion?: number;
}

/**
 * Body de PUT /admin/desarrollo/plantillas/sistema: usado solo por el script de siembra (seed-plantillas-flujo.ts)
 * para crear o actualizar plantillas del sistema por nombre. Mismo control de acceso.
 */
export class UpsertSystemTemplateDto {
  @IsString() @MinLength(3) @MaxLength(120)
  nombre!: string;

  @IsOptional() @IsString() @MaxLength(400)
  descripcion?: string;

  @IsOptional() @IsString() @MaxLength(60)
  categoria?: string;

  @IsOptional() @IsString() @MaxLength(30)
  canalTipo?: string;

  @IsObject()
  definicion!: Record<string, unknown>;
}
