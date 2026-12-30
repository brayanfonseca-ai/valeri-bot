import { IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
// IsNotEmpty cubre el mínimo de 1 carácter del mensaje; MinLength se usa para sessionId.

/**
 * ARN de Bedrock AgentCore: harness (arn:…:harness/<nombre>) o runtime (arn:…:runtime/<nombre>).
 * Se conserva el nombre ARN_HARNESS porque lo usan Conexiones y Desarrollo.
 */
export const ARN_HARNESS = /^arn:aws:bedrock-agentcore:[a-z0-9-]{4,30}:\d{12}:(harness|runtime)\/[A-Za-z0-9_-]{1,100}$/;
export const esArnRuntime = (arn: string) => /:runtime\//.test(arn);

/** Body de POST /admin/desarrollo/agentcore/probar. */
export class ProbarAgentcoreDto {
  /** Obligatorio salvo que venga `conexionId` (entonces se usan el ARN y el qualifier de la conexión). */
  @ValidateIf((o: ProbarAgentcoreDto) => !o.conexionId || o.arn !== undefined)
  @IsString() @MaxLength(300) @Matches(ARN_HARNESS, { message: 'El ARN no tiene la forma de AgentCore (arn:aws:bedrock-agentcore:región:cuenta:harness/nombre o …:runtime/nombre).' })
  arn?: string;

  /** Conexión AGENTCORE del módulo Conexiones: el servidor valida el acceso y usa SUS valores (ignora arn/qualifier). */
  @IsOptional() @IsUUID('4', { message: 'conexionId debe ser un UUID.' })
  conexionId?: string;

  /** Conexión AWS fijada en el Agente IA: el servidor valida el acceso y usa sus credenciales y región. */
  @IsOptional() @IsUUID('4', { message: 'awsConexionId debe ser un UUID.' })
  awsConexionId?: string;

  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9_-]{1,48}$/, { message: 'El qualifier solo admite letras, números, _ y -.' })
  qualifier?: string;

  /** El runtimeSessionId de AgentCore exige al menos 33 caracteres. */
  @IsOptional() @IsString() @MinLength(33, { message: 'sessionId debe tener entre 33 y 100 caracteres.' }) @MaxLength(100, { message: 'sessionId debe tener entre 33 y 100 caracteres.' })
  @Matches(/^[A-Za-z0-9_-]+$/, { message: 'sessionId solo admite letras, números, _ y -.' })
  sessionId?: string;

  @IsString() @IsNotEmpty({ message: 'Escribe un mensaje.' }) @MaxLength(4000, { message: 'El mensaje admite hasta 4000 caracteres.' })
  message!: string;
}
