import { BadGatewayException, Injectable, Logger } from '@nestjs/common';

/**
 * Cliente mínimo de WhatsApp Cloud API (Meta) para plantillas: crear, editar, consultar estado,
 * subir la imagen del encabezado y enviar. Las credenciales son POR AGENTE y viven solo en el .env
 * del servidor (nunca salen al navegador):
 *
 *   AGENT_WA_<CODIGO>_TOKEN      token de usuario del sistema (whatsapp_business_management + messaging)
 *   AGENT_WA_<CODIGO>_WABA_ID    cuenta de WhatsApp Business
 *   AGENT_WA_<CODIGO>_NUMBER_ID  número que envía
 *   AGENT_WA_<CODIGO>_APP_ID     (opcional) app de Meta; si falta se consulta con GET /app
 *   AGENT_WA_VERSION             versión de la Graph API (por defecto v21.0)
 *
 * Ejemplo: AGENT_WA_VALERI_TOKEN=... para el agente con código "valeri".
 */
export interface CanalWa { token: string; wabaId: string; numberId: string; appId?: string; version: string }

export interface ComponentesPlantilla {
  bodyText: string;            // con {{1}} si lleva el nombre
  bodyExample?: string;        // ejemplo del {{1}} (Meta lo exige para revisar)
  footerText?: string | null;
  headerHandle?: string | null; // handle de la imagen (subida reanudable)
}

@Injectable()
export class MetaWhatsappClient {
  private readonly log = new Logger('MetaWhatsapp');
  private readonly appIds = new Map<string, string>();

  canal(agentCode: string): CanalWa | null {
    const k = agentCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '_');
    const v = (n: string) => process.env[`AGENT_WA_${k}_${n}`]?.trim() || undefined;
    const token = v('TOKEN'), wabaId = v('WABA_ID'), numberId = v('NUMBER_ID');
    if (!token || !wabaId || !numberId) return null;
    return { token, wabaId, numberId, appId: v('APP_ID'), version: process.env.AGENT_WA_VERSION?.trim() || 'v21.0' };
  }

  private async call<T>(c: CanalWa, path: string, init: RequestInit = {}): Promise<T> {
    const r = await fetch(`https://graph.facebook.com/${c.version}/${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${c.token}`, ...(init.body && !(init.body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(30000),
    });
    const body = (await r.json().catch(() => ({}))) as { error?: { message?: string; error_user_msg?: string; error_user_title?: string; code?: number } } & T;
    if (!r.ok || body.error) {
      const e = body.error;
      const msg = e?.error_user_msg || e?.message || `HTTP ${r.status}`;
      this.log.warn(`Meta ${path.split('?')[0]} -> ${r.status} ${e?.code ?? ''} ${msg}`);
      throw new BadGatewayException(`Meta: ${msg}`);
    }
    return body;
  }

  private components(p: ComponentesPlantilla) {
    const comps: Record<string, unknown>[] = [];
    if (p.headerHandle) comps.push({ type: 'HEADER', format: 'IMAGE', example: { header_handle: [p.headerHandle] } });
    comps.push({ type: 'BODY', text: p.bodyText, ...(p.bodyText.includes('{{1}}') ? { example: { body_text: [[p.bodyExample || 'Juan']] } } : {}) });
    if (p.footerText) comps.push({ type: 'FOOTER', text: p.footerText });
    return comps;
  }

  /** Crea la plantilla en la WABA. Meta la deja PENDING mientras la revisa. */
  createTemplate(c: CanalWa, name: string, language: string, category: string, p: ComponentesPlantilla) {
    return this.call<{ id: string; status: string; category: string }>(c, `${c.wabaId}/message_templates`, {
      method: 'POST',
      body: JSON.stringify({ name, language, category, components: this.components(p) }),
    });
  }

  /** Edita una plantilla existente (Meta permite 1 edición por día a las aprobadas). */
  editTemplate(c: CanalWa, metaId: string, category: string, p: ComponentesPlantilla) {
    return this.call<{ success: boolean }>(c, metaId, { method: 'POST', body: JSON.stringify({ category, components: this.components(p) }) });
  }

  getTemplate(c: CanalWa, metaId: string) {
    return this.call<{ id: string; status: string; rejected_reason?: string; category?: string }>(c, `${metaId}?fields=id,status,rejected_reason,category`);
  }

  private async appId(c: CanalWa) {
    if (c.appId) return c.appId;
    const cached = this.appIds.get(c.token.slice(-12));
    if (cached) return cached;
    const a = await this.call<{ id: string }>(c, 'app');
    this.appIds.set(c.token.slice(-12), a.id);
    return a.id;
  }

  /** Subida reanudable de Meta: devuelve el "handle" que exige el encabezado IMAGE al crear la plantilla. */
  async uploadHeaderHandle(c: CanalWa, file: Buffer, mime: string, fileName: string): Promise<string> {
    const app = await this.appId(c);
    const s = await this.call<{ id: string }>(c, `${app}/uploads?file_name=${encodeURIComponent(fileName)}&file_length=${file.length}&file_type=${encodeURIComponent(mime)}`, { method: 'POST' });
    const r = await fetch(`https://graph.facebook.com/${c.version}/${s.id}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${c.token}`, file_offset: '0' },
      body: new Uint8Array(file),
      signal: AbortSignal.timeout(60000),
    });
    const b = (await r.json().catch(() => ({}))) as { h?: string; error?: { message?: string } };
    if (!r.ok || !b.h) throw new BadGatewayException(`Meta: no se pudo subir la imagen (${b.error?.message ?? r.status}).`);
    return b.h;
  }

  /** Sube la imagen al número para usarla al ENVIAR (media id válido ~30 días). */
  async uploadMedia(c: CanalWa, file: Buffer, mime: string, fileName: string): Promise<string> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mime);
    form.append('file', new Blob([new Uint8Array(file)], { type: mime }), fileName);
    const r = await fetch(`https://graph.facebook.com/${c.version}/${c.numberId}/media`, {
      method: 'POST', headers: { Authorization: `Bearer ${c.token}` }, body: form, signal: AbortSignal.timeout(60000),
    });
    const b = (await r.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
    if (!r.ok || !b.id) throw new BadGatewayException(`Meta: no se pudo subir la imagen para el envío (${b.error?.message ?? r.status}).`);
    return b.id;
  }

  /** Envía la plantilla a un número. `nombre` llena el {{1}} si la plantilla lo usa. */
  sendTemplate(c: CanalWa, to: string, name: string, language: string, opts: { nombre?: string; usaNombre: boolean; mediaId?: string }) {
    const components: Record<string, unknown>[] = [];
    if (opts.mediaId) components.push({ type: 'header', parameters: [{ type: 'image', image: { id: opts.mediaId } }] });
    if (opts.usaNombre) components.push({ type: 'body', parameters: [{ type: 'text', text: (opts.nombre || 'cliente').slice(0, 60) }] });
    return this.call<{ messages?: { id: string }[] }>(c, `${c.numberId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: { name, language: { code: language }, ...(components.length ? { components } : {}) } }),
    });
  }
}
