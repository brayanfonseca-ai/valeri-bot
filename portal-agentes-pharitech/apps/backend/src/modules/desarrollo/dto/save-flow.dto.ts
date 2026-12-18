import { IsIn, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

/** Body de PUT /admin/desarrollo/flujos/:agentId. La forma interna de `definicion` se valida en el servicio. */
export class SaveFlowDto {
  @IsString() @IsNotEmpty() @MaxLength(120)
  nombre!: string;

  /** { nodes: [...], connections: [...], view: {...} } */
  @IsObject()
  definicion!: Record<string, unknown>;

  @IsOptional() @IsIn(['BORRADOR', 'LISTO'])
  estado?: 'BORRADOR' | 'LISTO';
}
