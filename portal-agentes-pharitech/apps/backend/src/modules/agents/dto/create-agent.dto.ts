import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';

/** Body de PATCH /admin/agents/:id/companies/:companyId. Sin DTO, "false" (texto) se evaluaba como verdadero. */
export class ToggleAgentCompanyDto {
  @IsBoolean()
  enabled!: boolean;
}

const AGENT_TYPES = ['BOT', 'AI_AGENT', 'AUTOMATION', 'MULTI_AGENT'] as const;
const AGENT_MODES = ['AUTONOMOUS', 'ASSISTED', 'HYBRID'] as const;
const STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE'] as const;
export const ENVIRONMENTS = ['DEVELOPMENT', 'QA', 'PRODUCTION'] as const;
export const CHANNELS = ['WHATSAPP', 'TEAMS', 'TELEGRAM', 'WEB', 'API', 'AGENTCORE'] as const;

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

  /** Entorno real del agente; null o '' lo deja «Sin registrar». */
  @IsOptional() @IsIn([...ENVIRONMENTS, ''])
  environment?: (typeof ENVIRONMENTS)[number] | '';

  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsIn(CHANNELS, { each: true })
  channels?: (typeof CHANNELS)[number][];

  /** Empresa propietaria (propiedad). '' la quita. */
  @IsOptional() @ValidateIf((o: UpdateAgentDto) => o.ownerCompanyId !== '') @IsUUID('4')
  ownerCompanyId?: string;
}

export const ADMIN_SCOPES = ['FULL', 'OPERATE', 'READ'] as const;
/** Body de PUT /admin/agents/:id/admin-companies/:companyId. */
export class SetAdminCompanyDto {
  @IsIn(ADMIN_SCOPES, { message: "scope debe ser 'FULL', 'OPERATE' o 'READ'." })
  scope!: (typeof ADMIN_SCOPES)[number];
}
