import { ArrayUnique, IsArray, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class CreateRoleDto {
  @IsString() @IsNotEmpty() @MaxLength(80)
  name!: string;

  @IsString() @IsNotEmpty() @MaxLength(40)
  @Matches(/^[A-Z0-9_]+$/, { message: 'code debe ser mayusculas, numeros o guion bajo' })
  code!: string;

  @IsIn(['PORTAL', 'BOT', 'SERVICE'])
  roleType!: 'PORTAL' | 'BOT' | 'SERVICE';
}

export class UpdateRoleDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80)
  name?: string;

  @IsOptional() @IsIn(['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE'])
  status?: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';
}

export class SetRolePermissionsDto {
  @IsArray() @ArrayUnique() @IsUUID('4', { each: true })
  permissionIds!: string[];
}
