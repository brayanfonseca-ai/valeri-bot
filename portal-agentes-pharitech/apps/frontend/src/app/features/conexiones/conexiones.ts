import { Component, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Icon } from '../../shared/icon';
import { msgOf } from '../desarrollo/desarrollo';

export type TipoConexion = 'META_WHATSAPP' | 'AGENTCORE' | 'AWS';

/** Conexión tal como la devuelve el servidor: nunca trae secretos, solo si están configurados. */
export interface Conexion {
  id: string; ref: string; nombre: string; tipo: TipoConexion; descripcion: string; estado: 'ACTIVE' | 'INACTIVE';
  config: Record<string, string>;
  secretosConfigurados: Record<string, boolean>;
  owner: { id: string; nombre: string };
  compartidos?: number;
}
interface Compartido { userId: string; ref: string; nombre: string; email: string | null; estado: string; createdAt: string; }
interface Elegible { id: string; ref: string; nombre: string; email: string | null; }

interface Campo {
  key: string; label: string; secreto?: boolean; requerido?: boolean; placeholder?: string; ayuda: string;
  opciones?: { value: string; label: string }[];
  /** Solo se muestra si config[key] está en `in`. */
  mostrarSi?: { key: string; in: string[] };
}

/** Campos y ayudas didácticas por tipo (de dónde sale cada dato). */
export const TIPOS: Record<TipoConexion, { titulo: string; icono: string; resumen: string; campos: Campo[] }> = {
  META_WHATSAPP: {
    titulo: 'Meta · WhatsApp Cloud API', icono: 'phone',
    resumen: 'Un número de WhatsApp Business conectado por la API de Meta. El token se guarda cifrado.',
    campos: [
      { key: 'nombreNumero', label: 'Nombre del número', requerido: true, placeholder: 'Pruebas Pharitech', ayuda: 'Nombre para reconocerlo. En Meta for Developers > tu app > WhatsApp > Configuración de la API aparece el nombre visible del número.' },
      { key: 'phoneNumberId', label: 'Phone Number ID', requerido: true, placeholder: '123456789012345', ayuda: 'Solo dígitos. Meta for Developers > WhatsApp > Configuración de la API > «Identificador de número de teléfono».' },
      { key: 'wabaId', label: 'WABA ID (cuenta de WhatsApp Business)', requerido: true, placeholder: '987654321098765', ayuda: 'Solo dígitos. Misma pantalla: «Identificador de la cuenta de WhatsApp Business».' },
      { key: 'appId', label: 'App ID (opcional)', placeholder: '1234567890', ayuda: 'Meta for Developers > tu app > Configuración > Básica > «Identificador de la app».' },
      { key: 'version', label: 'Versión de Graph API', placeholder: 'v26.0', ayuda: 'Vacío = v26.0 (la que usa Valeri). Formato vNN.N.' },
      { key: 'webhookPath', label: 'Ruta del webhook (opcional)', placeholder: '/webhook/meta/con-0001', ayuda: 'Ruta que recibe los mensajes de Meta. Vacío = /webhook/meta/<referencia de la conexión>. Al usar esta conexión en Desarrollo, la Entrada del flujo queda con esta ruta y no se puede editar.' },
      { key: 'token', label: 'Token de acceso', secreto: true, ayuda: 'Necesario para probar. Usa un token permanente de un usuario del sistema: Meta Business Suite > Configuración del negocio > Usuarios del sistema > Generar token (permisos whatsapp_business_messaging y whatsapp_business_management).' },
      { key: 'verifyToken', label: 'Token de verificación del webhook (opcional)', secreto: true, ayuda: 'El texto que escribes en WhatsApp > Configuración > Webhook > «Token de verificación».' },
      { key: 'appSecret', label: 'App Secret (opcional)', secreto: true, ayuda: 'Meta for Developers > tu app > Configuración > Básica > «Clave secreta de la app». Sirve para validar la firma de los webhooks.' },
    ],
  },
  AGENTCORE: {
    titulo: 'Amazon Bedrock AgentCore', icono: 'spark',
    resumen: 'Un agente de IA (harness) en AgentCore. Usa la credencial AWS del servidor.',
    campos: [
      { key: 'harnessArn', label: 'ARN del agente (harness o runtime)', requerido: true, placeholder: 'arn:aws:bedrock-agentcore:us-east-2:123456789012:runtime/mi_agente-AbC123', ayuda: 'Consola AWS > Amazon Bedrock AgentCore > Harnesses (o Runtimes) > tu agente > copia el ARN. Debe estar en AGENTCORE_ARN_PERMITIDOS si el servidor lo define.' },
      { key: 'qualifier', label: 'Endpoint (qualifier)', placeholder: 'DEFAULT', ayuda: 'Vacío = DEFAULT. En la consola: pestaña Endpoints del agente.' },
      { key: 'region', label: 'Región', placeholder: 'us-east-2', ayuda: 'Vacío = la región del ARN. Aparece arriba a la derecha en la consola de AWS.' },
    ],
  },
  AWS: {
    titulo: 'Cuenta de AWS', icono: 'lock',
    resumen: 'Credenciales de AWS: las del servidor (recomendado) o claves de acceso guardadas cifradas.',
    campos: [
      { key: 'region', label: 'Región', placeholder: 'us-east-2', ayuda: 'Vacío = us-east-2. Arriba a la derecha en la consola de AWS.' },
      {
        key: 'modo', label: 'Credencial', ayuda: '«Servidor» usa el rol o perfil del servidor (sin guardar claves). «Claves» guarda un Access Key cifrado.',
        opciones: [{ value: 'servidor', label: 'La del servidor (recomendado)' }, { value: 'claves', label: 'Claves de acceso (IAM)' }],
      },
      { key: 'accessKeyId', label: 'Access Key ID', secreto: true, mostrarSi: { key: 'modo', in: ['claves'] }, ayuda: 'Consola AWS > IAM > Usuarios > tu usuario > Credenciales de seguridad > Crear clave de acceso. Empieza por AKIA.' },
      { key: 'secretAccessKey', label: 'Secret Access Key', secreto: true, mostrarSi: { key: 'modo', in: ['claves'] }, ayuda: 'Se muestra una sola vez al crear la clave en IAM.' },
    ],
  },
};
export const ORDEN_TIPOS: TipoConexion[] = ['META_WHATSAPP', 'AGENTCORE', 'AWS'];

interface Formulario {
  id: string | null; tipo: TipoConexion; nombre: string; descripcion: string;
  config: Record<string, string>; secretos: Record<string, string>; borrar: Record<string, boolean>;
  /** Solo al editar: qué secretos ya estaban guardados. */
  configurados: Record<string, boolean>;
}

/**
 * Conexiones (al estilo de las conexiones de datos de Qlik): conexiones reutilizables a Meta WhatsApp, AgentCore y AWS.
 * Ver: DESARROLLO_EMAILS. Crear/editar/compartir: CONEXIONES_ADMIN_EMAILS. Los secretos nunca vuelven del servidor.
 */
@Component({
  selector: 'ph-conexiones',
  imports: [FormsModule, Icon, ConfirmDialog],
  templateUrl: './conexiones.html',
  styleUrl: './conexiones.scss',
})
export class Conexiones implements OnInit {
  private readonly api = inject(ApiService);
  protected readonly tipos = TIPOS;
  protected readonly ordenTipos = ORDEN_TIPOS;

  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly admin = signal(false);
  protected readonly lista = signal<Conexion[]>([]);
  protected readonly filtro = signal('');
  protected readonly visibles = computed(() => {
    const q = this.filtro().trim().toLowerCase();
    return q ? this.lista().filter((c) => `${c.nombre} ${c.ref} ${c.tipo}`.toLowerCase().includes(q)) : this.lista();
  });
  protected readonly awsConexiones = computed(() => this.lista().filter((c) => c.tipo === 'AWS' && c.estado === 'ACTIVE'));

  /** Resultado de «Probar» por conexión. */
  protected readonly pruebas = signal<Record<string, { busy: boolean; ok?: boolean; text?: string }>>({});
  protected readonly aviso = signal<{ ok: boolean; text: string } | null>(null);

  // Asistente (crear/editar)
  protected readonly paso = signal<0 | 1 | 2>(0); // 0 cerrado, 1 elegir tipo, 2 formulario
  protected readonly form = signal<Formulario | null>(null);
  protected readonly guardando = signal(false);
  protected readonly formError = signal<string[]>([]);
  /** Tras guardar: ofrecer «Probar conexión». */
  protected readonly recienGuardada = signal<Conexion | null>(null);

  // Compartir
  protected readonly compartirDe = signal<Conexion | null>(null);
  protected readonly compartidos = signal<Compartido[]>([]);
  protected readonly elegibles = signal<Elegible[]>([]);
  protected readonly elegido = signal('');
  protected readonly compBusy = signal(false);
  protected readonly compMsg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly elegiblesLibres = computed(() => {
    const ya = new Set(this.compartidos().map((c) => c.userId));
    return this.elegibles().filter((e) => !ya.has(e.id));
  });

  ngOnInit() { void this.cargar(); }

  private async cargar() {
    this.loading.set(true);
    try {
      const [a, l] = await Promise.all([
        this.api.get<{ data: { allowed: boolean; admin: boolean } }>('/admin/conexiones/acceso'),
        this.api.get<{ data: Conexion[] }>('/admin/conexiones'),
      ]);
      this.admin.set(a.data.admin === true);
      this.lista.set(l.data);
      this.error.set('');
    } catch (e) {
      this.error.set(msgOf(e, 'No se pudieron cargar las conexiones.'));
    } finally {
      this.loading.set(false);
    }
  }

  // ---------- presentación ----------
  protected datos(c: Conexion): { k: string; v: string }[] {
    return TIPOS[c.tipo].campos.filter((f) => !f.secreto && c.config[f.key]).map((f) => ({ k: f.label, v: f.key === 'modo' ? (f.opciones?.find((o) => o.value === c.config[f.key])?.label ?? c.config[f.key]) : c.config[f.key] }))
      .concat(c.config['awsConnectionId'] ? [{ k: 'Credencial AWS', v: this.lista().find((x) => x.id === c.config['awsConnectionId'])?.ref ?? 'conexión AWS' }] : []);
  }
  /**
   * URL de devolución de llamada que se pega en Meta. Si la conexión tiene «Ruta del webhook» (bots propios como
   * Valeri «/webhook» o Paula «/paula/webhook»), se usa esa; si no, el canal genérico del portal.
   */
  protected webhookUrl(c: Conexion): string {
    const origin = typeof location !== 'undefined' ? location.origin : '';
    const propia = String(c.config['webhookPath'] ?? '').trim();
    return propia ? `${origin}${propia}` : `${origin}/api/v1/canal/whatsapp/${c.ref}/webhook`;
  }

  /** Vuelve la cuenta de WhatsApp al destino que tenía antes de «Recibir mensajes aquí». */
  protected async restaurarWebhook(c: Conexion) {
    if (!window.confirm(`¿Deshacer el último «Recibir mensajes aquí» de ${c.ref}? La cuenta de WhatsApp volverá a enviar los mensajes a donde los enviaba antes.`)) return;
    this.pruebas.update((p) => ({ ...p, [c.id]: { busy: true } }));
    try {
      const r = await this.api.post<{ data: { destino: string; despues: string } }>(`/admin/conexiones/${c.id}/restaurar-webhook`, {});
      this.pruebas.update((p) => ({ ...p, [c.id]: { busy: false, ok: true, text: `Deshecho: los mensajes vuelven a ${r.data.destino}. ${r.data.despues}` } }));
    } catch (e) {
      this.pruebas.update((p) => ({ ...p, [c.id]: { busy: false, ok: false, text: msgOf(e, 'No se pudo deshacer el cambio en Meta.') } }));
    }
  }
  protected readonly copiado = signal('');
  protected async copiar(texto: string) {
    try { await navigator.clipboard.writeText(texto); this.copiado.set(texto); setTimeout(() => this.copiado.set(''), 1500); }
    catch { this.copiado.set(''); }
  }
  protected secretos(c: Conexion): { k: string; ok: boolean }[] {
    const campos = TIPOS[c.tipo].campos.filter((f) => f.secreto);
    if (c.tipo === 'AWS' && c.config['modo'] !== 'claves') return [];
    return campos.map((f) => ({ k: f.label, ok: !!c.secretosConfigurados[f.key] }));
  }
  protected campoVisible(f: Campo, form: Formulario) {
    return !f.mostrarSi || f.mostrarSi.in.includes(form.config[f.mostrarSi.key] || (f.key === 'modo' ? 'servidor' : ''));
  }

  // ---------- Probar ----------
  protected async probar(c: Conexion) {
    this.pruebas.update((p) => ({ ...p, [c.id]: { busy: true } }));
    try {
      const r = await this.api.post<{ data: Record<string, unknown> & { latencyMs: number } }>(`/admin/conexiones/${c.id}/probar`, {});
      const d = r.data;
      const wh = (d['webhook'] ?? null) as { ok?: boolean; aviso?: string } | null;
      const text = c.tipo === 'META_WHATSAPP'
        ? `Número ${d['numero'] ?? '—'} · ${d['nombreVerificado'] ?? 'sin nombre verificado'}${d['calidad'] ? ' · calidad ' + d['calidad'] : ''}${wh?.aviso ? ` — Webhook: ${wh.aviso}` : ''}`
        : c.tipo === 'AWS' ? `Cuenta ${d['account']} · ${d['arn']}`
        : `Respondió «${String(d['texto'] ?? '').slice(0, 120)}» en ${d['latencyMs']} ms`;
      // El número puede estar bien y aun así Meta no entregar los mensajes: eso se muestra como problema.
      const ok = c.tipo === 'META_WHATSAPP' && wh ? wh.ok !== false : true;
      this.pruebas.update((p) => ({ ...p, [c.id]: { busy: false, ok, text } }));
    } catch (e) {
      this.pruebas.update((p) => ({ ...p, [c.id]: { busy: false, ok: false, text: msgOf(e, 'La prueba falló.') } }));
    }
  }

  /** Hace que Meta envíe los mensajes de la cuenta de WhatsApp a esta conexión (pide confirmación). */
  protected async apuntarWebhook(c: Conexion) {
    const waba = String((c.config as Record<string, unknown> | undefined)?.['wabaId'] ?? '');
    const ok = window.confirm(
      `¿Enviar los mensajes de WhatsApp de la cuenta ${waba} a ${this.webhookUrl(c)}?\n\n`
      + 'TODOS los números de esa cuenta dejarán de llegar a donde llegan hoy (por ejemplo, a Paula o a Valeri) '
      + 'y llegarán al agente que use esta conexión. Pulse «Probar» antes para ver qué números tiene la cuenta.',
    );
    if (!ok) return;
    this.pruebas.update((p) => ({ ...p, [c.id]: { busy: true } }));
    try {
      const r = await this.api.post<{ data: { url: string; despues: string; ok: boolean } }>(`/admin/conexiones/${c.id}/apuntar-webhook`, {});
      this.pruebas.update((p) => ({ ...p, [c.id]: { busy: false, ok: r.data.ok, text: `Listo: Meta enviará los mensajes a ${r.data.url}. ${r.data.despues}` } }));
    } catch (e) {
      this.pruebas.update((p) => ({ ...p, [c.id]: { busy: false, ok: false, text: msgOf(e, 'No se pudo cambiar el webhook en Meta.') } }));
    }
  }

  // ---------- Asistente ----------
  protected nueva() { this.recienGuardada.set(null); this.formError.set([]); this.form.set(null); this.paso.set(1); }
  protected elegirTipo(t: TipoConexion) {
    this.form.set({ id: null, tipo: t, nombre: '', descripcion: '', config: t === 'AWS' ? { modo: 'servidor' } : {}, secretos: {}, borrar: {}, configurados: {} });
    this.paso.set(2);
  }
  protected editar(c: Conexion) {
    this.recienGuardada.set(null);
    this.formError.set([]);
    this.form.set({ id: c.id, tipo: c.tipo, nombre: c.nombre, descripcion: c.descripcion, config: { ...c.config }, secretos: {}, borrar: {}, configurados: { ...c.secretosConfigurados } });
    this.paso.set(2);
  }
  protected cerrar() { this.paso.set(0); this.form.set(null); this.recienGuardada.set(null); }
  protected setF(k: 'nombre' | 'descripcion', v: string) { const f = this.form(); if (f) this.form.set({ ...f, [k]: v }); }
  protected setC(k: string, v: string) { const f = this.form(); if (f) this.form.set({ ...f, config: { ...f.config, [k]: v } }); }
  protected setS(k: string, v: string) { const f = this.form(); if (f) this.form.set({ ...f, secretos: { ...f.secretos, [k]: v } }); }
  protected setB(k: string, v: boolean) { const f = this.form(); if (f) this.form.set({ ...f, borrar: { ...f.borrar, [k]: v } }); }

  protected async guardar() {
    const f = this.form();
    if (!f) return;
    this.guardando.set(true);
    this.formError.set([]);
    const campos = TIPOS[f.tipo].campos;
    const config: Record<string, string> = {};
    for (const c of campos) if (!c.secreto && (f.config[c.key] ?? '').trim()) config[c.key] = f.config[c.key].trim();
    if (f.tipo === 'AGENTCORE' && f.config['awsConnectionId']) config['awsConnectionId'] = f.config['awsConnectionId'];
    // Secretos vacíos = no cambiar (no se envían).
    const secretos: Record<string, string> = {};
    for (const c of campos) if (c.secreto && this.campoVisible(c, f) && (f.secretos[c.key] ?? '').trim()) secretos[c.key] = f.secretos[c.key].trim();
    try {
      let r: { data: Conexion };
      if (f.id) {
        const borrarSecretos = Object.keys(f.borrar).filter((k) => f.borrar[k]);
        r = await this.api.patch<{ data: Conexion }>(`/admin/conexiones/${f.id}`, { nombre: f.nombre.trim(), descripcion: f.descripcion.trim(), config, ...(Object.keys(secretos).length ? { secretos } : {}), ...(borrarSecretos.length ? { borrarSecretos } : {}) });
      } else {
        r = await this.api.post<{ data: Conexion }>('/admin/conexiones', { nombre: f.nombre.trim(), tipo: f.tipo, descripcion: f.descripcion.trim() || undefined, config, ...(Object.keys(secretos).length ? { secretos } : {}) });
      }
      // Se olvidan los secretos escritos: no quedan en memoria del navegador.
      this.form.set({ ...f, secretos: {}, borrar: {} });
      this.recienGuardada.set(r.data);
      await this.cargar();
    } catch (e) {
      const m = (e as { error?: { message?: string | string[] } })?.error?.message;
      this.formError.set(Array.isArray(m) ? m : [m || msgOf(e, 'No se pudo guardar.')]);
    } finally {
      this.guardando.set(false);
    }
  }

  private readonly dlg = viewChild.required(ConfirmDialog);
  /** Confirmación con el diálogo propio del portal (reemplaza a window.confirm). */
  private pregunta(message: string) {
    return this.dlg().ask({ title: 'Confirmar', message, confirmLabel: 'Confirmar', danger: true });
  }

  protected async cambiarEstado(c: Conexion) {
    const estado = c.estado === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    if (estado === 'INACTIVE' && !await this.pregunta(`¿Desactivar ${c.ref} «${c.nombre}»? Los flujos que la usan mostrarán «Conexión no disponible» hasta que se active de nuevo.`)) return;
    try {
      await this.api.patch(`/admin/conexiones/${c.id}/estado`, { estado });
      this.aviso.set({ ok: true, text: `${c.ref} ${estado === 'ACTIVE' ? 'activada' : 'desactivada'}.` });
      await this.cargar();
    } catch (e) {
      this.aviso.set({ ok: false, text: msgOf(e, 'No se pudo cambiar el estado.') });
    }
  }

  // ---------- Compartir ----------
  protected async abrirCompartir(c: Conexion) {
    this.compartirDe.set(c);
    this.compMsg.set(null);
    this.elegido.set('');
    await this.cargarCompartidos(c);
  }
  private async cargarCompartidos(c: Conexion) {
    try {
      const [s, e] = await Promise.all([
        this.api.get<{ data: Compartido[] }>(`/admin/conexiones/${c.id}/compartidos`),
        this.api.get<{ data: Elegible[] }>('/admin/conexiones/usuarios-elegibles'),
      ]);
      this.compartidos.set(s.data);
      this.elegibles.set(e.data);
    } catch (e) {
      this.compMsg.set({ ok: false, text: msgOf(e, 'No se pudo cargar con quién está compartida.') });
    }
  }
  protected async compartir() {
    const c = this.compartirDe();
    const uid = this.elegido();
    if (!c || !uid) return;
    this.compBusy.set(true);
    try {
      await this.api.post(`/admin/conexiones/${c.id}/compartidos`, { userId: uid });
      this.elegido.set('');
      this.compMsg.set({ ok: true, text: 'Compartida.' });
      await this.cargarCompartidos(c);
      await this.cargar();
    } catch (e) {
      this.compMsg.set({ ok: false, text: msgOf(e, 'No se pudo compartir.') });
    } finally {
      this.compBusy.set(false);
    }
  }
  protected async retirar(s: Compartido) {
    const c = this.compartirDe();
    if (!c || !await this.pregunta(`¿Quitar el acceso de ${s.nombre} a ${c.ref}?`)) return;
    this.compBusy.set(true);
    try {
      await this.api.delete(`/admin/conexiones/${c.id}/compartidos/${s.userId}`);
      this.compMsg.set({ ok: true, text: 'Acceso retirado.' });
      await this.cargarCompartidos(c);
      await this.cargar();
    } catch (e) {
      this.compMsg.set({ ok: false, text: msgOf(e, 'No se pudo retirar el acceso.') });
    } finally {
      this.compBusy.set(false);
    }
  }
}
