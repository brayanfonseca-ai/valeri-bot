import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateUserDto {
  @IsString() @IsNotEmpty() @MaxLength(120)
  name!: string;

  @IsEmail({}, { message: 'El correo no es válido.' }) @MaxLength(160)
  email!: string;

  @IsUUID('4')
  companyId!: string;

  @IsUUID('4')
  roleId!: string;

  /** Opcional: si no se envía, el sistema genera una temporal y la devuelve una sola vez. */
  @IsOptional() @IsString() @MaxLength(128)
  password?: string;
}

/** Edición de un usuario del portal. Al menos un campo. */
export class UpdateUserDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120)
  name?: string;

  @IsOptional() @IsEmail({}, { message: 'El correo no es válido.' }) @MaxLength(160)
  email?: string;

  @IsOptional() @IsUUID('4')
  companyId?: string;

  @IsOptional() @IsUUID('4')
  roleId?: string;
}

/** Cambio (o restablecimiento) de contraseña por un administrador. */
export class SetPasswordDto {
  @IsString() @MaxLength(128)
  password!: string;
}

export class UpdateUserStatusDto {
  @IsIn(['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE'])
  status!: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';
}

export class LoginDto {
  @IsEmail({}, { message: 'El correo no es válido.' })
  email!: string;

  @IsString() @MinLength(1) @MaxLength(200)
  password!: string;
}
