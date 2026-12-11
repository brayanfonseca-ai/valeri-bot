import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/** Body de PATCH /admin/agents/:id/companies/:companyId. Sin DTO, "false" (texto) se evaluaba como verdadero. */
export class ToggleAgentCompanyDto {
  @IsBoolean()
  enabled!: boolean;
}

const AGENT_TYPES = ['BOT', 'AI_AGENT', 'AUTOMATION', 'MULTI_AGENT'] as const;
const AGENT_MODES = ['AUTONOMOUS', 'ASSISTED', 'HYBRID'] as const;
const STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE'] as const;

export class CreateAgentDto {
  @IsString() @IsNotEmpty() @MaxLength(80)
  name!: string;

  @IsString() @IsNotEmpty() @MaxLength(40)
  @Matches(/^[a-z0-9_]+$/, { message: 'code debe ser minusculas, numeros o guion bajo' })
  code!: string;

  @IsOptional() @IsString() @MaxLength(300)
  description?: string;

  @IsIn(AGENT_TYPES)
  type!: (typeof AGENT_TYPES)[number];

  @IsIn(AGENT_MODES)
  mode!: (typeof AGENT_MODES)[number];
}

export class UpdateAgentDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80)
  name?: string;

  @IsOptional() @IsString() @MaxLength(300)
  description?: string;

  @IsOptional() @IsIn(AGENT_TYPES)
  type?: (typeof AGENT_TYPES)[number];

  @IsOptional() @IsIn(AGENT_MODES)
  mode?: (typeof AGENT_MODES)[number];

  @IsOptional() @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}
