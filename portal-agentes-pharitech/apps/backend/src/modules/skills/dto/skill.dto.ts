import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class CreateSkillDto {
  @IsUUID('4')
  agentId!: string;

  @IsString() @IsNotEmpty() @MaxLength(80)
  name!: string;

  @IsString() @IsNotEmpty() @MaxLength(60)
  @Matches(/^[a-z0-9_]+$/, { message: 'code debe ser minusculas, numeros o guion bajo' })
  code!: string;

  @IsString() @IsNotEmpty() @MaxLength(40)
  type!: string;

  @IsIn(['LOW', 'MEDIUM', 'HIGH'])
  riskLevel!: 'LOW' | 'MEDIUM' | 'HIGH';

  @IsOptional() @IsString() @MaxLength(200)
  toolRef?: string;
}

export class UpdateSkillStatusDto {
  @IsIn(['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE'])
  status!: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';
}

export class ToggleSkillCompanyDto {
  @IsUUID('4')
  companyId!: string;

  // Sin decorador, forbidNonWhitelisted rechazaba "enabled" y el endpoint respondia siempre 400.
  @IsBoolean()
  enabled!: boolean;
}
