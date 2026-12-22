import { BadGatewayException, BadRequestException, Injectable, Logger } from '@nestjs/common';
import { BedrockAgentCoreClient, InvokeHarnessCommand } from '@aws-sdk/client-bedrock-agentcore';
import { createHash, randomUUID } from 'node:crypto';
import { AuditService } from '../../infrastructure/audit.service';
import { ProbarAgentcoreDto } from './dto/agentcore.dto';

export const AGENTCORE_TIMEOUT_MS = 90_000;
const MAX_TEXTO = 20_000;

/** Prefijos de ARN permitidos (AGENTCORE_ARN_PERMITIDOS, separados por comas). Vacía = prueba deshabilitada. Se lee en cada petición. */
export function arnsPermitidos(): string[] {
  return (process.env.AGENTCORE_ARN_PERMITIDOS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** ARN abreviado para la auditoría: conserva región, cuenta y los primeros 8 caracteres del nombre. */
export function arnAbreviado(arn: string): string {
  const [pref, nombre = ''] = arn.split('harness/');
  return `${pref}harness/${nombre.slice(0, 8)}${nombre.length > 8 ? '…' : ''}`;
}

/** Mensaje corto y sin datos sensibles a partir de un error del SDK. */
function mensajeSeguro(e: unknown): string {
  const m = String((e as { message?: string })?.message ?? '').replace(/\s+/g, ' ').trim();
  return m.replace(/(AKIA|ASIA)[0-9A-Z]{16}/g, '[clave]').slice(0, 200) || 'Sin detalle.';
}

/**
 * Prueba real contra un harness de AgentCore desde el editor. Mismo InvokeHarnessCommand que Valeri:
 * solo harnessArn, qualifier (si viene), runtimeSessionId, runtimeUserId (seudónimo) y messages.
 */
@Injectable()
export class AgentcoreService {
  private readonly log = new Logger(AgentcoreService.name);
  private cliente?: { region: string; c: BedrockAgentCoreClient };

  constructor(private readonly audit: AuditService) {}

  private client(): BedrockAgentCoreClient {
    const region = (process.env.AGENTCORE_REGION ?? '').trim() || 'us-east-2';
    if (!this.cliente || this.cliente.region !== region) this.cliente = { region, c: new BedrockAgentCoreClient({ region }) };
    return this.cliente.c;
  }

  async probar(dto: ProbarAgentcoreDto, usuarioId: string, actorRef: string) {
    const permitidos = arnsPermitidos();
    if (!permitidos.length) throw new BadRequestException('La prueba de AgentCore no está configurada.');
    if (!permitidos.some((p) => dto.arn.startsWith(p))) throw new BadRequestException('Ese ARN no está permitido para la prueba.');

    const actor = (actorRef || 'desconocido').slice(0, 16);
    const sessionId = dto.sessionId ?? `jan-${randomUUID()}-${randomUUID()}`;
    const userId = 'jan-' + createHash('sha256').update(String(usuarioId)).digest('hex').slice(0, 32);
    const inicio = Date.now();
    const registrar = (resultado: string) =>
      this.audit
        .record({
          actorRef: actor, eventType: 'DESARROLLO_AGENTCORE_PROBAR', resourceRef: 'agentcore',
          // Nunca el texto del mensaje ni la respuesta: solo longitud, ARN abreviado, latencia y resultado.
          after: { longitud: dto.message.length, arn: arnAbreviado(dto.arn), latenciaMs: Date.now() - inicio, resultado },
        })
        .catch((e) => this.log.warn(`No se pudo auditar la prueba de AgentCore: ${mensajeSeguro(e)}`));

    try {
      const salida = await this.client().send(
        new InvokeHarnessCommand({
          harnessArn: dto.arn,
          ...(dto.qualifier ? { qualifier: dto.qualifier } : {}),
          runtimeSessionId: sessionId,
          runtimeUserId: userId,
          messages: [{ role: 'user', content: [{ text: dto.message }] }],
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any),
        { abortSignal: AbortSignal.timeout(AGENTCORE_TIMEOUT_MS) },
      );
      let texto = '';
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for await (const ev of ((salida as any).stream ?? []) as AsyncIterable<any>) {
        const delta = ev.contentBlockDelta;
        if (typeof delta?.delta?.text === 'string' && texto.length < MAX_TEXTO) texto += delta.delta.text;
        for (const clave of ['internalServerException', 'validationException', 'runtimeClientError', 'throttlingException', 'accessDeniedException']) {
          if (ev[clave]) throw Object.assign(new Error(String(ev[clave]?.message ?? clave)), { name: clave });
        }
      }
      await registrar('ok');
      return { text: texto.trim().slice(0, MAX_TEXTO), sessionId, latencyMs: Date.now() - inicio };
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      const err = e as { name?: string };
      const nombre = err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'Timeout' : String(err?.name || 'Error').slice(0, 60);
      await registrar(`error:${nombre}`);
      const msg = nombre === 'Timeout' ? `AgentCore no respondió en ${AGENTCORE_TIMEOUT_MS / 1000} s.` : mensajeSeguro(e);
      throw new BadGatewayException({ statusCode: 502, error: nombre, message: `${nombre}: ${msg}` });
    }
  }
}
