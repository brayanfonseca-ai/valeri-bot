import { Component, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AgentCoversService } from '../../core/agent-covers.service';
import { ApiService } from '../../core/api.service';
import { CHANNEL_ES } from '../config/governance.store';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Icon } from '../../shared/icon';
import { CANAL_TIPOS, FlowDef, NODE_SPECS, flujoSoloAgente, NodeType, inPortPos, nodeHeight, nodeWidth, normalizeFlow, outPortPos } from './flow-model';

/** Icono del canal de una plantilla. */
const CANAL_ICON: Record<string, string | undefined> = { whatsapp: 'phone', telegram: 'chat', teams: 'users', web: 'webhook', agentcore: 'spark' };

interface VistaPrevia { vb: string; rects: { x: number; y: number; w: number; h: number; color: string; nota: boolean }[]; paths: string[]; }
interface BloqueResumen { tipo: string; label: string; color: string; n: number; }
interface PlantillaDetalle extends PlantillaResumen { definicion: FlowDef; }

/** Dibuja el lienzo en miniatura: un rectángulo por nodo y una curva por conexión. */
function vistaPrevia(def: FlowDef): VistaPrevia {
  const d = normalizeFlow(def);
  const ns = d.nodes.filter((n) => NODE_SPECS[n.type]);
  if (!ns.length) return { vb: '0 0 100 60', rects: [], paths: [] };
  const minX = Math.min(...ns.map((n) => n.x)) - 20, minY = Math.min(...ns.map((n) => n.y)) - 20;
  const maxX = Math.max(...ns.map((n) => n.x + nodeWidth(n))) + 20, maxY = Math.max(...ns.map((n) => n.y + nodeHeight(n))) + 20;
  const byId = new Map(ns.map((n) => [n.id, n]));
  const paths: string[] = [];
  for (const c of d.connections) {
    const a = byId.get(c.from), b = byId.get(c.to);
    if (!a || !b) continue;
    const p = outPortPos(a, c.out), q = inPortPos(b);
    const dx = q.x >= p.x ? Math.max(40, (q.x - p.x) / 2) : 80;
    paths.push(`M ${p.x} ${p.y} C ${p.x + dx} ${p.y}, ${q.x - dx} ${q.y}, ${q.x} ${q.y}`);
  }
  return {
    vb: `${minX} ${minY} ${maxX - minX} ${maxY - minY}`,
    rects: ns.map((n) => ({ x: n.x, y: n.y, w: nodeWidth(n), h: nodeHeight(n), color: NODE_SPECS[n.type].color, nota: n.type === 'nota' })),
    paths,
  };
}

export interface FlowSummary {
  agent: { id: string; ref: string; code: string; name: string; description: string | null; type: string; status: string; channels?: string[]; environment?: string | null };
  hasFlow: boolean;
  version: number;
  estado: 'BORRADOR' | 'LISTO' | null;
  nombre: string | null;
  updatedAt: string | null;
  updatedBy?: string | null;
  updatedByName?: string | null;
  /** Última publicación (null = nunca publicado). */
  publicada?: { version: number; at: string | null; by: string | null; byName: string | null } | null;
  /** El borrador se guardó después de la última publicación. */
  cambiosPendientes?: boolean;
}

/** Estado de desarrollo derivado de datos reales (no del estado operativo del agente). */
export type EstadoDev = 'sin_flujo' | 'borrador' | 'listo' | 'publicado' | 'pendiente';
export function estadoDev(it: FlowSummary): EstadoDev {
  if (!it.hasFlow) return 'sin_flujo';
  if (it.publicada) return it.cambiosPendientes ? 'pendiente' : 'publicado';
  return it.estado === 'LISTO' ? 'listo' : 'borrador';
}
const ESTADO_DEV: Record<EstadoDev, { l: string; tone: string }> = {
  sin_flujo: { l: 'Sin flujo', tone: 'tag dim' },
  borrador: { l: 'Borrador', tone: 'tag tone-orange' },
  listo: { l: 'Listo para publicar', tone: 'tag tone-cyan' },
  publicado: { l: 'Publicado', tone: 'tag tone-green' },
  pendiente: { l: 'Cambios sin publicar', tone: 'tag tone-orange' },
};
const PAGE = 12;

export interface PlantillaResumen {
  id: string; nombre: string; descripcion: string; categoria: string; canalTipo: string; sistema: boolean;
  nodos: number; propia: boolean; createdAt: string;
  /** Versión actual y si el usuario puede cambiarla (servidor: dueña o Superadministrador para las del sistema). */
  version?: number; editable?: boolean; updatedAt?: string;
}
/** Fila del historial de una plantilla (GET plantillas/:id/versiones). */
export interface VersionPlantilla { id: string; numero: number; tipo: string; nombre: string; nota: string; nodos: number; autor: string; autorNombre: string | null; fecha: string; }
const TIPO_VERSION_PLANTILLA: Record<string, string> = { MIGRACION: 'Inicial', CREADA: 'Creada', ACTUALIZADA: 'Actualizada', RESTAURADA: 'Restaurada' };

const TIPOS = [
  { value: 'AI_AGENT', label: 'Agente IA' },
  { value: 'BOT', label: 'Bot' },
  { value: 'AUTOMATION', label: 'Automatización' },
  { value: 'MULTI_AGENT', label: 'Multiagente' },
];
const TIPO_LABEL: Record<string, string> = Object.fromEntries(TIPOS.map((t) => [t.value, t.label]));
const CANAL_LABEL: Record<string, string | undefined> = Object.fromEntries(CANAL_TIPOS.map((c) => [c.value, c.label]));

/** Pantalla 1 del estudio: pestañas Agentes y Plantillas; alta de agentes (en blanco o desde plantilla). */
@Component({
  selector: 'ph-desarrollo',
  imports: [FormsModule, Icon, ConfirmDialog, DatePipe],
  templateUrl: './desarrollo.html',
  styleUrl: './desarrollo.scss',
})
export class Desarrollo implements OnInit {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly dlg = viewChild.required(ConfirmDialog);

  protected readonly tipos = TIPOS;
  protected readonly tipoLabel = TIPO_LABEL;
  protected readonly canalLabel = CANAL_LABEL;
  protected readonly tab = signal<'agentes' | 'plantillas'>('agentes');
  protected readonly items = signal<FlowSummary[]>([]);
  protected readonly plantillas = signal<PlantillaResumen[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly showForm = signal(false);
  protected readonly busy = signal(false);
  protected readonly formMsg = signal('');
  protected readonly f = signal({ name: '', code: '', description: '', type: 'AI_AGENT' });
  /** «En blanco» o «Desde plantilla» al crear un agente. */
  protected readonly origen = signal<'blanco' | 'plantilla'>('blanco');
  /** Cómo conversa el agente: por WhatsApp (flujo con canal) o solo como agente de AgentCore (chat directo). */
  protected readonly modo = signal<'whatsapp' | 'agentcore'>('whatsapp');
  protected readonly plantillaId = signal('');
  /** «Usar para un agente» desde la pestaña Plantillas. */
  protected readonly usar = signal<PlantillaResumen | null>(null);
  protected readonly usarAgente = signal('');
  protected readonly tplMsg = signal<{ ok: boolean; text: string } | null>(null);
  private codeTouched = false;

  // ---- Plantillas preestablecidas (sección principal) ----
  protected readonly canalIcon = CANAL_ICON;
  /** Plantilla abierta en el panel de detalle (con su definición, para la miniatura y los bloques). */
  protected readonly detalle = signal<PlantillaDetalle | null>(null);
  protected readonly detalleCarga = signal(false);
  protected readonly detalleMsg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly vista = signal<VistaPrevia | null>(null);
  protected readonly bloques = signal<BloqueResumen[]>([]);
  /** Paso del panel: detalle → elegir agente → confirmar reemplazo. */
  protected readonly paso = signal<'detalle' | 'agentes' | 'confirmar'>('detalle');
  protected readonly busca = signal('');
  protected readonly elegido = signal<FlowSummary | null>(null);
  protected readonly agentesFiltrados = computed(() => {
    const q = this.busca().trim().toLowerCase();
    return this.items().filter((i) => !q || `${i.agent.name} ${i.agent.code} ${i.agent.ref}`.toLowerCase().includes(q));
  });

  // ---- Pantalla principal: indicadores, búsqueda, filtros, orden y paginación ----
  private readonly covers = inject(AgentCoversService);
  protected readonly estadoDev = estadoDev;
  protected readonly estadoInfo = ESTADO_DEV;
  protected readonly canalEs = CHANNEL_ES;
  protected readonly ayuda = signal(false);
  protected readonly q = signal('');
  protected readonly fEstado = signal<'' | EstadoDev>('');
  protected readonly fCanal = signal('');
  protected readonly orden = signal<'nombre' | 'reciente' | 'estado'>('nombre');
  protected readonly page = signal(0);
  protected readonly kpis = computed(() => {
    const l = this.items();
    const e = l.map(estadoDev);
    return {
      total: l.length,
      borrador: e.filter((x) => x === 'borrador').length,
      listos: e.filter((x) => x === 'listo').length,
      publicados: l.filter((i) => !!i.publicada).length,
      pendientes: e.filter((x) => x === 'pendiente').length,
      plantillas: this.plantillas().length,
    };
  });
  protected readonly canales = computed(() => [...new Set(this.items().flatMap((i) => i.agent.channels ?? []))].sort());
  protected readonly filtrados = computed(() => {
    const q = this.q().trim().toLowerCase();
    const fe = this.fEstado();
    const fc = this.fCanal();
    const orden = this.orden();
    const rank: Record<EstadoDev, number> = { pendiente: 0, listo: 1, borrador: 2, publicado: 3, sin_flujo: 4 };
    const l = this.items().filter((i) => {
      if (fe && estadoDev(i) !== fe) return false;
      if (fc === '_none' ? (i.agent.channels ?? []).length > 0 : fc && !(i.agent.channels ?? []).includes(fc)) return false;
      return !q || `${i.agent.name} ${i.agent.code} ${i.agent.ref} ${i.agent.description ?? ''}`.toLowerCase().includes(q);
    });
    // Orden estable: criterio elegido y, en empate, el nombre y el ref.
    const byName = (a: FlowSummary, b: FlowSummary) => a.agent.name.localeCompare(b.agent.name, 'es') || a.agent.ref.localeCompare(b.agent.ref);
    return [...l].sort((a, b) => {
      if (orden === 'reciente') return (new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime()) || byName(a, b);
      if (orden === 'estado') return (rank[estadoDev(a)] - rank[estadoDev(b)]) || byName(a, b);
      return byName(a, b);
    });
  });
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.filtrados().length / PAGE)));
  protected readonly pageRows = computed(() => {
    const p = Math.min(this.page(), this.pages() - 1);
    return this.filtrados().slice(p * PAGE, p * PAGE + PAGE);
  });
  protected cover(id: string) { return this.covers.url(id); }
  protected coverFit(id: string) { return this.covers.covers()[id]?.fit ?? 'cover'; }
  protected coverPos(id: string) { return this.covers.covers()[id]?.position ?? 'center'; }
  protected canalesDe(it: FlowSummary) {
    const c = it.agent.channels ?? [];
    return c.length ? c.map((x) => CHANNEL_ES[x] ?? x).join(', ') : 'Sin registrar';
  }
  protected limpiarFiltros() { this.q.set(''); this.fEstado.set(''); this.fCanal.set(''); this.page.set(0); }

  ngOnInit() {
    void this.load();
    void this.covers.load();
  }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      const [r, p] = await Promise.all([
        this.api.get<{ data: FlowSummary[] }>('/admin/desarrollo/flujos'),
        this.api.get<{ data: PlantillaResumen[] }>('/admin/desarrollo/plantillas'),
      ]);
      this.items.set(r.data);
      this.plantillas.set(p.data);
    } catch (e) {
      this.error.set(msgOf(e, 'No se pudo cargar la lista de agentes.'));
    } finally {
      this.loading.set(false);
    }
  }

  protected setTab(t: 'agentes' | 'plantillas') { this.tab.set(t); this.tplMsg.set(null); }

  protected set(k: 'name' | 'code' | 'description' | 'type', v: string) {
    const next = { ...this.f(), [k]: v };
    if (k === 'code') this.codeTouched = true;
    if (k === 'name' && !this.codeTouched) next.code = slugCode(v);
    this.f.set(next);
  }

  protected plantillaSel() { return this.plantillas().find((p) => p.id === this.plantillaId()) ?? null; }

  protected toggleForm() {
    this.showForm.set(!this.showForm());
    this.formMsg.set('');
    this.wizPaso.set(1);
  }

  // ---- Asistente «Nuevo agente»: 1 cómo empezar → 2 datos → 3 revisar y crear ----
  protected readonly wizPasos = [{ n: 1, label: 'Cómo empezar' }, { n: 2, label: 'Datos del agente' }, { n: 3, label: 'Revisar y crear' }] as const;
  protected readonly wizPaso = signal<1 | 2 | 3>(1);
  protected readonly inicio = computed<'whatsapp' | 'agentcore' | 'plantilla'>(() => (this.origen() === 'plantilla' ? 'plantilla' : this.modo()));
  protected setInicio(v: 'whatsapp' | 'agentcore' | 'plantilla') {
    if (v === 'plantilla') { this.origen.set('plantilla'); return; }
    this.origen.set('blanco');
    this.modo.set(v);
  }
  protected inicioTxt() {
    const i = this.inicio();
    if (i === 'plantilla') return `Plantilla «${this.plantillaSel()?.nombre ?? ''}»`;
    return i === 'agentcore' ? 'Solo un agente de AgentCore (chat directo)' : 'Desde cero, por WhatsApp (solo el Inicio)';
  }
  /** Aviso del código: formato o ya usado por otro agente (el servidor también lo valida). */
  protected readonly codigoAviso = computed(() => {
    const c = this.f().code;
    if (!c) return '';
    if (!/^[a-z0-9_]{2,40}$/.test(c)) return 'El código usa de 2 a 40 caracteres: minúsculas, números o _.';
    const otro = this.items().find((i) => i.agent.code === c);
    return otro ? `Ya existe un agente con el código «${c}» (${otro.agent.name}). Cambia el nombre o el código.` : '';
  });
  protected wizAtras() { this.formMsg.set(''); this.wizPaso.update((p) => (p > 1 ? ((p - 1) as 1 | 2) : p)); }
  protected wizSiguiente() {
    this.formMsg.set('');
    const p = this.wizPaso();
    if (p === 1) {
      if (this.inicio() === 'plantilla' && !this.plantillaId()) { this.formMsg.set('Elige una plantilla o cambia la forma de empezar.'); return; }
      this.wizPaso.set(2);
      return;
    }
    if (p === 2) {
      const v = this.f();
      if (!v.name.trim()) { this.formMsg.set('Escribe el nombre del agente.'); return; }
      const aviso = this.codigoAviso();
      if (!v.code || aviso) { this.formMsg.set(aviso || 'Escribe el código interno.'); return; }
      this.wizPaso.set(3);
      return;
    }
    void this.create();
  }

  async create() {
    const v = this.f();
    if (!v.name.trim() || !/^[a-z0-9_]{2,40}$/.test(v.code)) {
      this.formMsg.set('Escribe un nombre y un código de 2 a 40 caracteres (minúsculas, números o _).');
      return;
    }
    if (this.origen() === 'plantilla' && !this.plantillaId()) {
      this.formMsg.set('Elige una plantilla o cambia a «En blanco».');
      return;
    }
    this.busy.set(true);
    this.formMsg.set('');
    try {
      // Mismo endpoint y DTO del Catálogo (CreateAgentDto): no se duplica la lógica de alta.
      const r = await this.api.post<{ data: { id: string } }>('/admin/agents', {
        name: v.name.trim(), code: v.code, description: v.description.trim() || undefined, type: v.type, mode: 'ASSISTED',
      });
      if (this.origen() === 'plantilla') {
        await this.api.post(`/admin/desarrollo/flujos/${r.data.id}/desde-plantilla/${this.plantillaId()}`, {});
      } else if (this.modo() === 'agentcore') {
        // Solo agente de AgentCore: Inicio → Agente IA, sin Canal ni menús. «Probar» abre un chat directo con el agente.
        const d = flujoSoloAgente(v.code);
        await this.api.put(`/admin/desarrollo/flujos/${r.data.id}`, { nombre: `Flujo de ${v.name.trim()}`, definicion: { nodes: d.nodes, connections: d.connections, view: d.view }, estado: 'BORRADOR' });
      }
      this.modo.set('whatsapp');
      this.f.set({ name: '', code: '', description: '', type: 'AI_AGENT' });
      this.codeTouched = false;
      this.showForm.set(false);
      this.origen.set('blanco');
      this.plantillaId.set('');
      void this.router.navigate(['/desarrollo', r.data.id]);
    } catch (e) {
      this.formMsg.set(msgOf(e, 'No se pudo crear el agente.'));
    } finally {
      this.busy.set(false);
    }
  }

  protected open(it: FlowSummary) {
    void this.router.navigate(['/desarrollo', it.agent.id]);
  }

  async abrirDetalle(p: PlantillaResumen) {
    this.detalle.set({ ...p, definicion: { nodes: [], connections: [], view: { x: 0, y: 0, zoom: 1 } } });
    this.detalleCarga.set(true);
    this.detalleMsg.set(null);
    this.paso.set('detalle');
    this.busca.set('');
    this.elegido.set(null);
    this.vista.set(null);
    this.bloques.set([]);
    try {
      const r = await this.api.get<{ data: PlantillaDetalle }>(`/admin/desarrollo/plantillas/${p.id}`);
      const def = normalizeFlow(r.data.definicion);
      this.detalle.set({ ...r.data, propia: p.propia, definicion: def });
      this.vista.set(vistaPrevia(def));
      const cuenta = new Map<NodeType, number>();
      for (const n of def.nodes) if (NODE_SPECS[n.type] && n.type !== 'nota') cuenta.set(n.type, (cuenta.get(n.type) ?? 0) + 1);
      this.bloques.set([...cuenta].map(([t, n]) => ({ tipo: t, label: NODE_SPECS[t].label, color: NODE_SPECS[t].color, n })).sort((a, b) => b.n - a.n));
    } catch (e) {
      this.detalleMsg.set({ ok: false, text: msgOf(e, 'No se pudo cargar el detalle de la plantilla.') });
    } finally {
      this.detalleCarga.set(false);
    }
  }

  protected cerrarDetalle() { this.detalle.set(null); this.detalleMsg.set(null); this.elegido.set(null); this.fichaTab.set('resumen'); this.verVersion.set(null); }

  // ---- Ficha de plantilla (Fase 2): Resumen · Versiones · Editar ----
  protected readonly tipoVersion = TIPO_VERSION_PLANTILLA;
  protected readonly fichaTab = signal<'resumen' | 'versiones' | 'editar'>('resumen');
  protected readonly versionesP = signal<VersionPlantilla[]>([]);
  protected readonly versionesCarga = signal(false);
  /** Versión anterior abierta para mirar (miniatura y bloques). */
  protected readonly verVersion = signal<{ numero: number; vista: VistaPrevia; nodos: number; nombre: string } | null>(null);
  protected readonly ed = signal({ nombre: '', descripcion: '', categoria: '', agentId: '', nota: '' });
  protected readonly agentesConFlujo = computed(() => this.items().filter((i) => i.hasFlow));
  protected setEd(k: 'nombre' | 'descripcion' | 'categoria' | 'agentId' | 'nota', v: string) { this.ed.set({ ...this.ed(), [k]: v }); }

  protected async setFichaTab(t: 'resumen' | 'versiones' | 'editar') {
    this.fichaTab.set(t);
    this.detalleMsg.set(null);
    const d = this.detalle();
    if (!d) return;
    if (t === 'versiones') await this.cargarVersiones(d.id);
    if (t === 'editar') this.ed.set({ nombre: d.nombre, descripcion: d.descripcion, categoria: d.categoria, agentId: '', nota: '' });
  }

  private async cargarVersiones(id: string) {
    this.versionesCarga.set(true);
    this.verVersion.set(null);
    try {
      const r = await this.api.get<{ data: VersionPlantilla[] }>(`/admin/desarrollo/plantillas/${id}/versiones`);
      this.versionesP.set(r.data);
    } catch (e) {
      this.detalleMsg.set({ ok: false, text: msgOf(e, 'No se pudo cargar el historial de la plantilla.') });
    } finally {
      this.versionesCarga.set(false);
    }
  }

  protected async mirarVersion(v: VersionPlantilla) {
    const d = this.detalle();
    if (!d) return;
    try {
      const r = await this.api.get<{ data: { numero: number; nombre: string; definicion: FlowDef } }>(`/admin/desarrollo/plantillas/${d.id}/versiones/${v.numero}`);
      const def = normalizeFlow(r.data.definicion);
      this.verVersion.set({ numero: v.numero, vista: vistaPrevia(def), nodos: def.nodes.length, nombre: r.data.nombre });
    } catch (e) {
      this.detalleMsg.set({ ok: false, text: msgOf(e, 'No se pudo abrir esa versión.') });
    }
  }

  /** Recarga la ficha y la lista tras un cambio (la versión nueva viene del servidor). */
  private async refrescarFicha(id: string, msg: string) {
    await this.load();
    const p = this.plantillas().find((x) => x.id === id);
    if (p) await this.abrirDetalle(p);
    this.detalleMsg.set({ ok: true, text: msg });
  }

  protected async restaurarVersion(v: VersionPlantilla) {
    const d = this.detalle();
    if (!d) return;
    const ok = await this.dlg().ask({
      title: `Restaurar la versión ${v.numero}`,
      message: `La plantilla «${d.nombre}» vuelve al contenido y los datos de la versión ${v.numero}.`,
      detail: `Se crea la versión ${(d.version ?? 1) + 1}; ninguna versión se borra. Los agentes que ya usaron la plantilla no cambian.`,
      confirmLabel: 'Restaurar',
    });
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.api.post(`/admin/desarrollo/plantillas/${d.id}/versiones/${v.numero}/restaurar`, {});
      await this.refrescarFicha(d.id, `Restaurada: la versión ${v.numero} es ahora la versión ${(d.version ?? 1) + 1}.`);
    } catch (e) {
      this.detalleMsg.set({ ok: false, text: msgOf(e, 'No se pudo restaurar la versión.') });
    } finally {
      this.busy.set(false);
    }
  }

  protected async guardarFicha() {
    const d = this.detalle();
    if (!d) return;
    const e = this.ed();
    if (e.nombre.trim().length < 3) { this.detalleMsg.set({ ok: false, text: 'El nombre necesita al menos 3 caracteres.' }); return; }
    if (e.agentId) {
      const ag = this.items().find((i) => i.agent.id === e.agentId);
      const ok = await this.dlg().ask({
        title: 'Reemplazar el contenido de la plantilla',
        message: `El contenido de «${d.nombre}» se reemplaza por el flujo guardado de ${ag?.agent.name ?? 'ese agente'}.`,
        detail: 'Se crea una versión nueva y la anterior queda en el historial (se puede restaurar). Las conexiones del agente no se copian.',
        confirmLabel: 'Reemplazar',
      });
      if (!ok) return;
    }
    this.busy.set(true);
    this.detalleMsg.set(null);
    try {
      await this.api.patch(`/admin/desarrollo/plantillas/${d.id}`, {
        nombre: e.nombre.trim(), descripcion: e.descripcion.trim(), categoria: e.categoria.trim() || undefined,
        ...(e.agentId ? { agentId: e.agentId } : {}), ...(e.nota.trim() ? { nota: e.nota.trim() } : {}), baseVersion: d.version ?? 1,
      });
      this.fichaTab.set('resumen');
      await this.refrescarFicha(d.id, `Guardado: la plantilla va en la versión ${(d.version ?? 1) + 1}.`);
    } catch (err) {
      this.detalleMsg.set({ ok: false, text: msgOf(err, 'No se pudo guardar la plantilla.') });
    } finally {
      this.busy.set(false);
    }
  }

  protected irAAgentes() { this.paso.set('agentes'); this.busca.set(''); this.detalleMsg.set(null); }

  /** Elige un agente: si ya tiene flujo pide confirmar el reemplazo; si no, aplica de una vez. */
  protected elegirAgente(it: FlowSummary) {
    this.elegido.set(it);
    this.detalleMsg.set(null);
    if (it.hasFlow) this.paso.set('confirmar');
    else void this.aplicarDetalle();
  }

  async aplicarDetalle() {
    const p = this.detalle(), a = this.elegido();
    if (!p || !a) return;
    this.busy.set(true);
    this.detalleMsg.set(null);
    try {
      await this.api.post(`/admin/desarrollo/flujos/${a.agent.id}/desde-plantilla/${p.id}`, {});
      this.cerrarDetalle();
      void this.router.navigate(['/desarrollo', a.agent.id]);
    } catch (e) {
      this.detalleMsg.set({ ok: false, text: msgOf(e, `No se pudo aplicar la plantilla a «${a.agent.name}».`) });
      this.paso.set('agentes');
    } finally {
      this.busy.set(false);
    }
  }

  /** «Crear agente nuevo con esta plantilla»: abre el formulario de Nuevo agente con la plantilla ya elegida. */
  protected crearConPlantilla() {
    const p = this.detalle();
    if (!p) return;
    this.cerrarDetalle();
    this.tab.set('agentes');
    this.origen.set('plantilla');
    this.plantillaId.set(p.id);
    this.showForm.set(true);
    this.wizPaso.set(2);
    this.formMsg.set('');
    setTimeout(() => document.getElementById('form-nuevo-agente')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  protected abrirUsar(p: PlantillaResumen) { this.usar.set(p); this.usarAgente.set(''); this.tplMsg.set(null); }

  async confirmarUsar() {
    const p = this.usar();
    const agente = this.items().find((i) => i.agent.id === this.usarAgente());
    if (!p || !agente) { this.tplMsg.set({ ok: false, text: 'Elige un agente.' }); return; }
    if (agente.hasFlow && !(await this.dlg().ask({
      title: 'Reemplazar el flujo',
      message: `Esto reemplaza el flujo actual (versión ${agente.version}) del agente ${agente.agent.name}.`,
      detail: 'Las habilidades ya publicadas no se tocan.',
      confirmLabel: 'Reemplazar flujo',
      danger: true,
    }))) return;
    this.busy.set(true);
    try {
      await this.api.post(`/admin/desarrollo/flujos/${agente.agent.id}/desde-plantilla/${p.id}`, {});
      this.usar.set(null);
      void this.router.navigate(['/desarrollo', agente.agent.id]);
    } catch (e) {
      this.tplMsg.set({ ok: false, text: msgOf(e, 'No se pudo aplicar la plantilla.') });
    } finally {
      this.busy.set(false);
    }
  }

  /** Archiva (no borra): deja de listarse y se conserva en la base para trazabilidad. */
  async eliminar(p: PlantillaResumen) {
    const ok = await this.dlg().ask({
      title: 'Archivar plantilla',
      message: `¿Archivar la plantilla «${p.nombre}»?`,
      detail: 'Deja de aparecer en la biblioteca. No se borra y los agentes que ya la usaron no se afectan.',
      confirmLabel: 'Archivar',
      danger: true,
    });
    if (!ok) return;
    try {
      await this.api.delete(`/admin/desarrollo/plantillas/${p.id}`);
      this.plantillas.set(this.plantillas().filter((x) => x.id !== p.id));
      this.tplMsg.set({ ok: true, text: 'Plantilla archivada.' });
    } catch (e) {
      this.tplMsg.set({ ok: false, text: msgOf(e, 'No se pudo archivar la plantilla.') });
    }
  }

  // ---- Biblioteca de plantillas: búsqueda, categorías, duplicar, exportar, importar ----
  protected readonly tq = signal('');
  protected readonly tCat = signal('');
  protected readonly categorias = computed(() => [...new Set(this.plantillas().map((p) => p.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')));
  protected readonly plantillasFiltradas = computed(() => {
    const q = this.tq().trim().toLowerCase();
    const c = this.tCat();
    return this.plantillas().filter((p) => (!c || p.categoria === c) && (!q || `${p.nombre} ${p.descripcion} ${p.categoria}`.toLowerCase().includes(q)));
  });

  async duplicar(p: PlantillaResumen) {
    try {
      const r = await this.api.post<{ data: PlantillaResumen }>(`/admin/desarrollo/plantillas/${p.id}/duplicar`, {});
      this.plantillas.set([...this.plantillas(), r.data]);
      this.tplMsg.set({ ok: true, text: `Plantilla duplicada como «${r.data.nombre}».` });
    } catch (e) {
      this.tplMsg.set({ ok: false, text: msgOf(e, 'No se pudo duplicar la plantilla.') });
    }
  }

  /** Descarga un .json portable (nebula.flujo/1) sin ids de agentes ni de conexiones. */
  async exportar(p: PlantillaResumen) {
    try {
      const r = await this.api.get<{ data: unknown }>(`/admin/desarrollo/plantillas/${p.id}/exportar`);
      const blob = new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugCode(p.nombre) || 'plantilla'}.nebula.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      this.tplMsg.set({ ok: false, text: msgOf(e, 'No se pudo exportar la plantilla.') });
    }
  }

  /** Importa un .json nebula.flujo/1. El servidor valida forma, tamaño y que no traiga secretos. */
  async importar(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 600 * 1024) { this.tplMsg.set({ ok: false, text: 'El archivo es demasiado grande (máximo 512 KB de flujo).' }); return; }
    try {
      const data = JSON.parse(await file.text()) as { esquema?: string; nombre?: string; descripcion?: string; categoria?: string; definicion?: unknown };
      if (data.esquema !== 'nebula.flujo/1' || !data.definicion || typeof data.definicion !== 'object') {
        this.tplMsg.set({ ok: false, text: 'El archivo no es una plantilla de Nébula (esquema nebula.flujo/1).' });
        return;
      }
      const r = await this.api.post<{ data: PlantillaResumen }>('/admin/desarrollo/plantillas/importar', {
        esquema: data.esquema, nombre: (data.nombre || file.name.replace(/\.json$/i, '')).slice(0, 120),
        descripcion: data.descripcion?.slice(0, 500), categoria: data.categoria?.slice(0, 60), definicion: data.definicion,
      });
      this.plantillas.set([...this.plantillas(), r.data]);
      this.tplMsg.set({ ok: true, text: `Plantilla «${r.data.nombre}» importada.` });
    } catch (e) {
      this.tplMsg.set({ ok: false, text: e instanceof SyntaxError ? 'El archivo no es un JSON válido.' : msgOf(e, 'No se pudo importar la plantilla.') });
    }
  }

  protected fecha(d: string | null) {
    return d ? new Date(d).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' }) : '';
  }
}

export function msgOf(e: unknown, fallback: string): string {
  const m = (e as { error?: { message?: string | string[] } })?.error?.message;
  return Array.isArray(m) ? m.join(' ') : m || fallback;
}

function slugCode(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}
