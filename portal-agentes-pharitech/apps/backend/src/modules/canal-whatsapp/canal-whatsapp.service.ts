import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { ConexionesService } from '../conexiones/conexiones.service';
import { AgentcoreService, arnAbreviado, arnsPermitidos, mensajeSeguro } from '../desarrollo/agentcore.service';
import {
  Deduplicador, LimitadorVentana, MensajeEntrante, dividirTexto, elegirRuta, esReinicio, extraerMensajes, maskPhone,
  sessionIdWa, userIdWa,
} from './canal-whatsapp.core';

const META_TIMEOUT_MS = 20_000;
const TXT_SOLO_TEXTO = 'Por ahora solo puedo atender mensajes de texto. Escríbeme tu consulta.';
const TXT_LIMITE = 'Estás enviando demasiados mensajes. Espera un minuto e inténtalo de nuevo.';
const TXT_REINICIO = 'Listo, reinicié la conversación. ¿En qué te puedo ayudar?';
const TXT_ERROR = 'No pude procesar tu mensaje en este momento. Inténtalo de nuevo en unos minutos.';

export type ConexionCanal = NonNullable<Awaited<ReturnType<ConexionesService['paraCanalWhatsapp']>>>;

@Injectable()
export class CanalWhatsappService {
  private readonly log = new Logger(CanalWhatsappService.name);
  private readonly dedupe = new Deduplicador();
  private readonly limite = new LimitadorVentana();
  /** Reinicios de sesión por agente+teléfono (en memoria). */
  private readonly epocas = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly conexiones: ConexionesService,
    private readonly agentcore: AgentcoreService,
  ) {}

  conexion(ref: string) {
    return this.conexiones.paraCanalWhatsapp(ref);
  }

  /**
   * Reenvía un evento de Meta a la ruta propia de un bot (por el proxy público, que ya enruta /webhook a Valeri y
   * /paula/webhook a Paula). Mismo cuerpo crudo y misma firma: el bot lo valida como si viniera de Meta.
   */
  async reenviarABot(ruta: string, rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>) {
    const base = (process.env.PUBLIC_BASE_URL || process.env.PORTAL_PUBLIC_URL || 'https://18-188-106-193.sslip.io').replace(/\/+$/, '');
    const firma = headers['x-hub-signature-256'];
    try {
      const r = await fetch(`${base}${ruta}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(firma ? { 'X-Hub-Signature-256': String(firma) } : {}) },
        body: rawBody ?? Buffer.from('{}'),
        signal: AbortSignal.timeout(META_TIMEOUT_MS),
      });
      if (!r.ok) this.log.error(`Reenvío a ${ruta}: el bot respondió ${r.status}.`);
    } catch (e) {
      this.log.error(`Reenvío a ${ruta} falló: ${mensajeSeguro(e)}`);
    }
  }

  /** Procesa un evento ya autenticado, sin lanzar nunca (se llama después de responder 200 a Meta). */
  async procesar(con: ConexionCanal, body: unknown): Promise<void> {
    try {
      for (const m of extraerMensajes(body)) {
        if (this.dedupe.repetido(`${con.ref}:${m.id}`)) continue;
        await this.mensaje(con, m).catch((e) => this.log.error(`${con.ref}: fallo procesando mensaje: ${mensajeSeguro(e)}`));
      }
    } catch (e) {
      this.log.error(`${con.ref}: evento inválido: ${mensajeSeguro(e)}`);
    }
  }

  private async mensaje(con: ConexionCanal, m: MensajeEntrante) {
    const inicio = Date.now();
    const tel = maskPhone(m.from);
    if (!con.token) { this.log.warn(`${con.ref}: la conexión no tiene token de acceso; no se puede responder.`); return; }

    const lim = this.limite.intentar(`${con.ref}:${m.from}`);
    if (lim === 'ignorar') return;
    if (lim === 'aviso') { await this.enviar(con, m.from, TXT_LIMITE); this.log.warn(`${con.ref} ${tel}: límite de mensajes superado.`); return; }
    if (m.tipo !== 'text') { await this.enviar(con, m.from, TXT_SOLO_TEXTO); return; }

    const ruta = await this.ruta(con);
    if (!ruta) { this.log.warn(`${con.ref} ${tel}: ningún agente activo tiene este canal en su flujo guardado.`); return; }

    const clave = `${ruta.agentId}:${m.from}`;
    if (esReinicio(m.texto)) {
      this.epocas.set(clave, (this.epocas.get(clave) ?? 0) + 1);
      await this.enviar(con, m.from, TXT_REINICIO);
      await this.auditar(con, ruta.agentRef, tel, m.texto.length, TXT_REINICIO.length, inicio, 'reinicio');
      return;
    }

    let respuesta = '';
    let resultado = 'ok';
    try {
      const r = await this.conexiones.paraAgenteIaCanal(ruta.agenteIa);
      if (!r.arn) throw new Error('El Agente IA no tiene ARN configurado.');
      const permitidos = arnsPermitidos();
      if (!r.deConexion && !permitidos.length) throw new Error('La invocación de AgentCore no está configurada (AGENTCORE_ARN_PERMITIDOS).');
      if (permitidos.length && !permitidos.some((p) => r.arn.startsWith(p))) throw new Error('El ARN del agente no está permitido.');
      respuesta = await this.agentcore.invocar(
        r.arn, m.texto,
        { sessionId: sessionIdWa(ruta.agentId, m.from, this.epocas.get(clave) ?? 0), userId: userIdWa(m.from), qualifier: r.qualifier },
        r.opciones,
      );
      this.log.log(`${con.ref} ${tel}: ${arnAbreviado(r.arn)} entrada=${m.texto.length} salida=${respuesta.length} ${Date.now() - inicio} ms`);
    } catch (e) {
      const n = String((e as { name?: string })?.name || 'Error').slice(0, 60);
      resultado = `error:${n}`;
      this.log.error(`${con.ref} ${tel} → ${ruta.agentRef ?? ruta.agentId}: error del agente (${n}): ${mensajeSeguro(e)}`);
    }
    const texto = respuesta.trim() || TXT_ERROR;
    if (!respuesta.trim() && resultado === 'ok') resultado = 'error:RespuestaVacia';
    await this.enviar(con, m.from, texto);
    await this.auditar(con, ruta.agentRef, tel, m.texto.length, texto.length, inicio, resultado);
  }

  private async ruta(con: ConexionCanal) {
    const flujos = await this.prisma.agentFlow.findMany({
      where: { agent: { status: 'ACTIVE', archivedAt: null } },
      select: { agentId: true, definicion: true, agent: { select: { ref: true, status: true } } },
    });
    return elegirRuta(
      flujos.map((f) => ({ agentId: f.agentId, agentRef: f.agent.ref, status: f.agent.status, definicion: f.definicion })),
      con.ref, con.phoneNumberId,
    );
  }

  private async enviar(con: ConexionCanal, para: string, texto: string): Promise<void> {
    const url = `https://graph.facebook.com/${encodeURIComponent(con.version)}/${encodeURIComponent(con.phoneNumberId)}/messages`;
    for (const trozo of dividirTexto(texto)) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${con.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ messaging_product: 'whatsapp', to: para, type: 'text', text: { body: trozo, preview_url: false } }),
          signal: AbortSignal.timeout(META_TIMEOUT_MS),
        });
        if (!res.ok) { this.log.error(`${con.ref} ${maskPhone(para)}: Meta respondió ${res.status} al enviar.`); return; }
      } catch (e) {
        const n = (e as { name?: string })?.name;
        this.log.error(`${con.ref} ${maskPhone(para)}: no se pudo enviar (${n === 'TimeoutError' || n === 'AbortError' ? 'timeout' : 'red'}).`);
        return;
      }
    }
  }

  private auditar(con: ConexionCanal, agentRef: string | undefined, tel: string, entrada: number, salida: number, inicio: number, resultado: string) {
    return this.audit
      .record({
        actorRef: 'whatsapp', eventType: 'CANAL_WHATSAPP_MENSAJE', resourceRef: agentRef ?? con.ref,
        after: { conexion: con.ref, telefono: tel, longitudEntrada: entrada, longitudSalida: salida, latenciaMs: Date.now() - inicio, resultado },
      })
      .catch((e) => this.log.warn(`No se pudo auditar el mensaje de WhatsApp: ${mensajeSeguro(e)}`));
  }
}
