import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class ValeriConversationsQueryDto {
  @IsOptional() @IsIn(['all', 'mine', 'unassigned', 'closed', 'attention'])
  view?: 'all' | 'mine' | 'unassigned' | 'closed' | 'attention';

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  offset?: number;

  @IsOptional() @IsIn(['ACTIVE', 'CLOSED'])
  status?: string;

  @IsOptional() @IsIn(['AUTOMATIC', 'AGENT', 'MANUAL'])
  mode?: string;

  @IsOptional() @IsIn(['rrhh', 'vial', 'prueba'])
  agentKind?: 'rrhh' | 'vial' | 'prueba';

  @IsOptional() @IsString() @MaxLength(100)
  q?: string;
}

export class ValeriAssignDto {
  @IsUUID()
  userId!: string;
}

export class ValeriSendMessageDto {
  @IsString() @IsNotEmpty() @MaxLength(4096)
  text!: string;

  @IsOptional() @IsString() @MaxLength(100)
  clientMessageId?: string;
}

export class ValeriNoteDto {
  @IsString() @IsNotEmpty() @MaxLength(4096)
  text!: string;
}
