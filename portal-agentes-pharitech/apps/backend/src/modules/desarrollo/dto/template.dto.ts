import { IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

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
