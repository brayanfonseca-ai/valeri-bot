import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString,
  Length, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';

export const MAX_EVENTS_PER_CALL = 200;
/** Tope por campo input/output de una traza (bytes del JSON serializado). */
export const MAX_TRACE_JSON_BYTES = 50 * 1024;

export const EVENT_TYPES = ['conversation', 'message', 'trace'] as const;
export const TRACE_KINDS = ['tool_call', 'tool_result', 'model', 'error', 'other'] as const;

/** Campos comunes a los tres tipos de evento. */
export class IngestEventBaseDto {
  /** Clave de idempotencia: el mismo eventId se procesa una sola vez. */
  @IsString() @Length(8, 100)
  eventId!: string;

  @IsIn(EVENT_TYPES as unknown as string[])
  type!: (typeof EVENT_TYPES)[number];

  @IsString() @IsNotEmpty() @MaxLength(200)
  externalSessionId!: string;
}

export class ConversationEventDto extends IngestEventBaseDto {
  /** Identificador de la persona (telefono, correo, id). Se guarda completo y solo se expone enmascarado. */
  @IsOptional() @IsString() @MaxLength(200)
  user?: string;

  @IsOptional() @IsString() @MaxLength(60)
  channel?: string;

  @IsOptional() @IsIn(['ACTIVE', 'CLOSED'])
  status?: 'ACTIVE' | 'CLOSED';

  @IsOptional() @IsString() @MaxLength(60)
  mode?: string;

  @IsOptional() @IsDateString()
  startedAt?: string;

  @IsOptional() @IsDateString()
  lastActivityAt?: string;

  @IsOptional() @IsDateString()
  closedAt?: string;

  @IsOptional() @IsString() @MaxLength(200)
  closeReason?: string;
}

export class MessageEventDto extends IngestEventBaseDto {
  @IsIn(['user', 'bot'])
  from!: 'user' | 'bot';

  @IsOptional() @IsString() @MaxLength(40)
  messageType?: string;

  @IsString() @MaxLength(20000)
  text!: string;

  @IsDateString()
  at!: string;
}

export class TraceEventDto extends IngestEventBaseDto {
  @IsIn(TRACE_KINDS as unknown as string[])
  kind!: (typeof TRACE_KINDS)[number];

  @IsOptional() @IsString() @MaxLength(200)
  tool?: string;

  /** JSON libre. Si pasa de ~50 KB se trunca y la traza queda marcada `truncated`. */
  @IsOptional()
  input?: unknown;

  @IsOptional()
  output?: unknown;

  @IsOptional() @IsInt() @Min(0) @Max(2_147_483_647)
  latencyMs?: number;

  @IsOptional() @IsString() @MaxLength(5000)
  error?: string;

  @IsOptional() @IsInt() @Min(0) @Max(2_147_483_647)
  tokensIn?: number;

  @IsOptional() @IsInt() @Min(0) @Max(2_147_483_647)
  tokensOut?: number;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 6 }) @Min(0) @Max(999_999)
  costUsd?: number;

  @IsDateString()
  at!: string;
}

export type IngestEvent = ConversationEventDto | MessageEventDto | TraceEventDto;

export class IngestEventsDto {
  /** Codigo (`agente_prueba_2`), referencia (`AGT-0004`) o UUID del agente. */
  @IsString() @IsNotEmpty() @MaxLength(80)
  agentId!: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_EVENTS_PER_CALL)
  @ValidateNested({ each: true })
  @Type(() => IngestEventBaseDto, {
    keepDiscriminatorProperty: true,
    discriminator: {
      property: 'type',
      subTypes: [
        { value: ConversationEventDto, name: 'conversation' },
        { value: MessageEventDto, name: 'message' },
        { value: TraceEventDto, name: 'trace' },
      ],
    },
  })
  events!: IngestEvent[];
}

export class TraceQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500)
  limit?: number;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  offset?: number;
}
