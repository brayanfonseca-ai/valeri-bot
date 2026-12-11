import { IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class CreateCompanyDto {
  @IsString() @IsNotEmpty() @MaxLength(120)
  name!: string;

  @IsString() @IsNotEmpty() @MaxLength(20)
  @Matches(/^[A-Z0-9_]+$/, { message: 'code debe ser mayusculas, numeros o guion bajo' })
  code!: string;

  @IsOptional() @IsString() @MaxLength(60)
  externalId?: string;

  @IsOptional() @IsString() @MaxLength(60)
  source?: string;
}

export class UpdateCompanyDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120)
  name?: string;

  @IsOptional() @IsIn(['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE'])
  status?: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';
}
