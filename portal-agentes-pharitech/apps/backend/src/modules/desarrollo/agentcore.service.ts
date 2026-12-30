import { BadGatewayException, BadRequestException, Injectable, Logger } from '@nestjs/common';
import { BedrockAgentCoreClient, InvokeAgentRuntimeCommand, InvokeHarnessCommand } from '@aws-sdk/client-bedrock-agentcore';
import { createHash, randomUUID } from 'node:crypto';
import { AuditService } from '../../infrastructure/audit.service';
import { ProbarAgentcoreDto, esArnRuntime } from './dto/agentcore.dto';

export const AGENTCORE_TIMEOUT_MS = 90_000;
const MAX_TEXTO = 20_000;

/** Prefijos de ARN permitidos (AGENTCORE_ARN_PERMITIDOS, separados por comas). Vacía = prueba deshabilitada. Se lee en cada petición. */
export function arnsPermitidos(): string[] {
  return (process.env.AGENTCORE_ARN_PERMITIDOS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** ARN abreviado para la auditoría: conserva región, cuenta y los primeros 8 caracteres del nombre. */
export function arnAbreviado(arn: string): string {
  const tipo = esArnRuntime(arn) ? 'runtime/' : 'harness/';
  const [pref, nombre = ''] = arn.split(tipo);
  return `${pref}${tipo}${nombre.slice(0, 8)}${nombre.length > 8 ? '…' : ''}`;
}

/**
 * Texto de la respuesta de un runtime de AgentCore. El contrato lo define cada agente, así que se aceptan
 * los formatos comunes: SSE («data: …» por línea), JSON con result/response/output/text/message/content, o texto plano.
 */
export function textoDeRuntime(cuerpo: string, contentType = ''): string {
  const deValor = (v: unknown, prof = 0): string => {
    if (prof > 6 || v === null || v === undefined) return '';
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return v.map((x) => deValor(x, prof + 1)).join('');
    if (typeof v === 'object') {
      const o = v as Record<string, unknown>;
      for (const k of ['text', 'result', 'response', 'output', 'message', 'content', 'answer', 'completion', 'data', 'delta']) {
        if (k in o) { const t = deValor(o[k], prof + 1); if (t) return t; }
      }
    }
    return '';
  };
  const parse = (s: string) => { try { return deValor(JSON.parse(s)); } catch { return s; } };
  const t = cuerpo.trim();
  if (contentType.includes('event-stream') || /^data:/m.test(t)) {
    return t.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => parse(l.slice(5).trim())).join('');
  }
  return parse(t);
}

export interface OpcionesInvocacion {
  region?: string;
  credentials?: { accessKeyId: string; secretAccessKey: string };
  /** Ref de la conexión (CON-0001) cuando el ARN sale del módulo Conexiones. */
  origenConexion?: string;
}

/** Mensaje corto y sin datos sensibles a partir de un error del SDK. */
export function mensajeSeguro(e: unknown): string {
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

  private client(opciones?: OpcionesInvocacion): BedrockAgentCoreClient {
    const region = (opciones?.region ?? '').trim() || (process.env.AGENTCORE_REGION ?? '').trim() || 'us-east-2';
    // Con claves de una conexión AWS: cliente propio, nunca en caché compartida.
    if (opciones?.credentials) return new BedrockAgentCoreClient({ region, credentials: opciones.credentials });
    if (!this.cliente || this.cliente.region !== region) this.cliente = { region, c: new BedrockAgentCoreClient({ region }) };
    return this.cliente.c;
  }

  /**
   * Invocación pura (sin auditoría ni validación de ARN permitidos): harness (InvokeHarness) o runtime
   * (InvokeAgentRuntime con {"prompt"}). Devuelve el texto de la respuesta; los errores del SDK se propagan.
   */
  async invocar(
    arn: string, message: string, ses: { sessionId: string; userId: string; qualifier?: string }, opciones?: OpcionesInvocacion,
  ): Promise<string> {
    const { sessionId, userId, qualifier } = ses;
    if (esArnRuntime(arn)) {
      // Runtime de AgentCore: InvokeAgentRuntime con un JSON {"prompt": …} (contrato estándar de BedrockAgentCoreApp).
      const salida = await this.client(opciones).send(
        new InvokeAgentRuntimeCommand({
          agentRuntimeArn: arn,
          ...(qualifier ? { qualifier } : {}),
          runtimeSessionId: sessionId,
          runtimeUserId: userId,
          contentType: 'application/json',
          accept: 'application/json, text/event-stream',
          payload: new TextEncoder().encode(JSON.stringify({ prompt: message, sessionId })),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any),
        { abortSignal: AbortSignal.timeout(AGENTCORE_TIMEOUT_MS) },
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cuerpo = (salida as any).response ? await (salida as any).response.transformToString() : '';
      const texto = textoDeRuntime(String(cuerpo).slice(0, MAX_TEXTO * 4), String(salida.contentType ?? ''));
      return texto.trim().slice(0, MAX_TEXTO);
    }
    const salida = await this.client(opciones).send(
      new InvokeHarnessCommand({
        harnessArn: arn,
        ...(qualifier ? { qualifier } : {}),
        runtimeSessionId: sessionId,
        runtimeUserId: userId,
        messages: [{ role: 'user', content: [{ text: message }] }],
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
    return texto.trim().slice(0, MAX_TEXTO);
  }

  /**
   * `opciones.origenConexion`: el ARN viene de una conexión creada por un administrador (módulo Conexiones).
   * En ese caso AGENTCORE_ARN_PERMITIDOS solo restringe si está definido; sin conexión, vacío = prueba deshabilitada.
   */
  async probar(dto: ProbarAgentcoreDto & { arn: string }, usuarioId: string, actorRef: string, opciones?: OpcionesInvocacion) {
    const permitidos = arnsPermitidos();
    if (!opciones?.origenConexion && !permitidos.length) throw new BadRequestException('La prueba de AgentCore no está configurada.');
    if (permitidos.length && !permitidos.some((p) => dto.arn.startsWith(p))) throw new BadRequestException('Ese ARN no está permitido para la prueba.');

    const actor = (actorRef || 'desconocido').slice(0, 16);
    const sessionId = dto.sessionId ?? `jan-${randomUUID()}-${randomUUID()}`;
    const userId = 'jan-' + createHash('sha256').update(String(usuarioId)).digest('hex').slice(0, 32);
    const inicio = Date.now();
    const registrar = (resultado: string) =>
      this.audit
        .record({
          actorRef: actor, eventType: 'DESARROLLO_AGENTCORE_PROBAR', resourceRef: 'agentcore',
          // Nunca el texto del mensaje ni la respuesta: solo longitud, ARN abreviado, latencia y resultado.
          after: {
            longitud: dto.message.length, arn: arnAbreviado(dto.arn), latenciaMs: Date.now() - inicio, resultado,
            ...(opciones?.origenConexion ? { conexion: opciones.origenConexion } : {}),
          },
        })
        .catch((e) => this.log.warn(`No se pudo auditar la prueba de AgentCore: ${mensajeSeguro(e)}`));

    try {
      const texto = await this.invocar(dto.arn, dto.message, { sessionId, userId, qualifier: dto.qualifier }, opciones);
      await registrar('ok');
      return { text: texto, sessionId, latencyMs: Date.now() - inicio };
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
