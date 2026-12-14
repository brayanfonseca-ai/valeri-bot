import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class ConversationsQueryDto {
  @IsOptional() @IsIn(['all', 'mine', 'unassigned', 'closed', 'attention'])
  view?: 'all' | 'mine' | 'unassigned' | 'closed' | 'attention';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  offset?: number;

  @IsOptional() @IsIn(['CREATED', 'ACTIVE', 'PENDING_TIMEOUT', 'CLOSED', 'ERROR'])
  status?: string;

  @IsOptional() @IsIn(['AUTOMATIC', 'AGENT', 'MANUAL'])
  mode?: string;

  @IsOptional() @IsString() @MaxLength(100)
  q?: string;
}

export class MessagesQueryDto {
  @IsOptional() @IsString() @MaxLength(40)
  before?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000)
  limit?: number;
}

export class DeleteMessageDto {
  @IsOptional() @IsString() @MaxLength(300)
  reason?: string;
}

export class DirectoryQueryDto {
  @IsOptional() @IsString() @MaxLength(100)
  q?: string;

  @IsOptional() @IsIn(['all', 'pending', 'authorized', 'not_authorized'])
  filter?: 'all' | 'pending' | 'authorized' | 'not_authorized';
}

export class AssignDto {
  @IsUUID()
  userId!: string;
}

export class SendMessageDto {
  @IsString() @IsNotEmpty() @MaxLength(4096)
  text!: string;

  @IsOptional() @IsString() @MaxLength(100)
  clientMessageId?: string;
}

export class NoteDto {
  @IsString() @IsNotEmpty() @MaxLength(4096)
  text!: string;
}

export class CreateDirectoryDto {
  @IsString() @IsNotEmpty() @MaxLength(100)
  username!: string;

  @IsOptional() @IsString() @MaxLength(30)
  phoneE164?: string;

  @IsOptional() @IsString() @MaxLength(50)
  nit?: string;

  @IsOptional() @IsString() @MaxLength(200)
  bsuid?: string;

  @IsOptional() @IsString() @MaxLength(200)
  displayName?: string;
}

export class UpdateDirectoryDto {
  @IsOptional() @IsString() @MaxLength(200)
  bsuid?: string;

  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100)
  username?: string;

  @IsOptional() @IsString() @MaxLength(30)
  phoneE164?: string;

  @IsOptional() @IsString() @MaxLength(50)
  nit?: string;

  @IsOptional() @IsString() @MaxLength(200)
  displayName?: string;
}

export class AuthStatusDto {
  @IsIn(['AUTHORIZED', 'NOT_AUTHORIZED'])
  status!: 'AUTHORIZED' | 'NOT_AUTHORIZED';
}
