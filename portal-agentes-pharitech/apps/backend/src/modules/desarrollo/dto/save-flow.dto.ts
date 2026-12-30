import { IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength, Min } from 'class-validator';

/** Body de PUT /admin/desarrollo/flujos/:agentId. La forma interna de `definicion` se valida en el servicio. */
export class SaveFlowDto {
  @IsString() @IsNotEmpty() @MaxLength(120)
  nombre!: string;

  /** { nodes: [...], connections: [...], view: {...} } */
  @IsObject()
  definicion!: Record<string, unknown>;

  @IsOptional() @IsIn(['BORRADOR', 'LISTO'])
  estado?: 'BORRADOR' | 'LISTO';

  /**
   * Versión del borrador que el editor cargó. Si en el servidor ya hay otra (alguien guardó entre tanto),
   * se responde 409 y no se sobrescribe. Opcional para no romper clientes antiguos.
   */
  @IsOptional() @IsInt() @Min(0)
  baseVersion?: number;
}

/** Body (opcional) de POST /admin/desarrollo/flujos/:agentId/publicar. Sin nota se publica igual que antes. */
export class PublishFlowDto {
  @IsOptional() @IsString() @MaxLength(200)
  nota?: string;
}

/** Body de POST /admin/desarrollo/flujos/:agentId/validar. Sin definicion se valida el borrador guardado. */
export class ValidateFlowDto {
  @IsOptional() @IsObject()
  definicion?: Record<string, unknown>;
}

/** Body de POST /admin/desarrollo/plantillas/importar (esquema nebula.flujo/1). */
export class ImportTemplateDto {
  @IsString() @IsIn(['nebula.flujo/1'])
  esquema!: string;

  @IsString() @IsNotEmpty() @MaxLength(120)
  nombre!: string;

  @IsOptional() @IsString() @MaxLength(500)
  descripcion?: string;

  @IsOptional() @IsString() @MaxLength(60)
  categoria?: string;

  @IsObject()
  definicion!: Record<string, unknown>;
}
