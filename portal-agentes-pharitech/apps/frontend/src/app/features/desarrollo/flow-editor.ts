import { Component, ElementRef, HostListener, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Icon } from '../../shared/icon';
import { msgOf } from './desarrollo';
import {
  CAMPOS_VINCULADOS, CANAL_TIPOS, Capacidad, ConexionDisponible, FlowConn, datosAwsDeConexion, datosDeConexion, datosWebhookDeConexion, nodoParaConexion, refrescarConexiones, FlowDef, FlowNode, FieldDef, HEAD_H, MAX_NODOS, MAX_OPCIONES_MENU, NODE_SPECS, NODE_W, NOTE_COLORS, NodeType, PALETTE_GROUPS,
  CatalogoSubflujos, Issue, PlantillaSubflujo, RefSubflujo, comoFlujo, refSubflujo, subflujosPendientes, extraerCapacidades, fieldVisible, inPortPos, newNode, nodeHeight, nodeTitle, nodeWidth, normalizeFlow, outPortPos, outputsOf, flujoInicial, esSoloAgente, slugCodigo, uid, validate,
} from './flow-model';
import { AgentePendiente, CODIGO_OTP_SIMULADO, FlowSim, SimMemoria, SimResultado, SimWait, esArnReal, nuevaMemoria } from './flow-sim';
import { CasoPrueba, MAX_CASOS, OpcionesCaso, PasoCaso, ResultadoCaso, ejecutarCaso, nuevoCaso, varsDePrueba } from './flow-casos';
import { COMPANIES } from '../../core/catalog';
import { FLUJO_VACIO, FlowDiff, diffFlujos, resumenDiff } from './flow-diff';
import { DESPLAZAMIENTO_PEGAR, Historial, Portapapeles, claveContenido, copiarSeleccion, escribiendoEn, nodosEnRect, pegarPortapapeles } from './flow-historial';

interface ChatMsg { from: 'bot' | 'user' | 'sys'; text: string; }
interface SkillInfo { codigo: string; nombre: string; estado: string; ref: string; origen: string; }
interface PubItem { codigo: string; nombre: string; ref: string; estado?: string; }
interface PubResult { creadas: PubItem[]; actualizadas: PubItem[]; sinCambios: PubItem[]; huerfanas: PubItem[]; version: number; }
interface ValidacionServidor { errores: Issue[]; avisos: Issue[]; erroresPublicacion: string[]; }
interface VersionResumen { id: string; numero: number; tipo: string; nombre: string; nota: string; nodos: number; autor: string; autorNombre: string | null; fecha: string; }
const TIPO_VERSION: Record<string, string | undefined> = {
  MIGRACION: 'Inicial', GUARDADO: 'Guardado', PUBLICADA: 'Publicada', COPIA_PREVIA: 'Copia de seguridad', PLANTILLA: 'Desde plantilla', RESTAURADA: 'Restaurada',
};
/** Transformación del minimapa (mundo → píxeles del panel); se congela al empezar a arrastrar. */
interface MiniMapa { s: number; ox: number; oy: number; minX: number; minY: number; }
const MINI_W = 200;
const MINI_H = 130;
type Drag =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'node'; id: string; wx: number; wy: number; moved: boolean; pre: FlowDef; ids: string[]; ini: Map<string, { x: number; y: number }> }
  | { kind: 'rect'; x0: number; y0: number; base: string[] }
  | { kind: 'mini'; m: MiniMapa }
  | { kind: 'link'; from: string; out: string };

/** Pantalla 2 del estudio: lienzo de nodos + paleta + configuracion + prueba simulada (solo en el navegador). */
@Component({
  selector: 'ph-flow-editor',
  imports: [FormsModule, Icon, RouterLink, ConfirmDialog, NgTemplateOutlet],
  templateUrl: './flow-editor.html',
  styleUrl: './flow-editor.scss',
})
export class FlowEditor implements OnInit {
  private readonly api = inject(ApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly canvasRef = viewChild<ElementRef<HTMLElement>>('canvas');

  protected readonly specs = NODE_SPECS;
  protected readonly groups = PALETTE_GROUPS;
  protected readonly nodeW = NODE_W;
  protected readonly headH = HEAD_H;
  protected readonly maxOpciones = MAX_OPCIONES_MENU;
  protected readonly types = Object.keys(NODE_SPECS) as NodeType[];

  protected readonly agent = signal<{ id: string; ref: string; code: string; name: string } | null>(null);
  protected readonly nombre = signal('');
  protected readonly def = signal<FlowDef>({ nodes: [], connections: [], view: { x: 30, y: 20, zoom: 0.8 } });
  protected readonly version = signal(0);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly saving = signal(false);
  protected readonly notice = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly dirty = signal(false);
  protected readonly selected = signal<string | null>(null);
  protected readonly selConn = signal<string | null>(null);
  /** Habilidades reales del agente (GET /admin/desarrollo/flujos/:id/habilidades). */
  protected readonly skillList = signal<SkillInfo[]>([]);
  protected readonly skills = computed(() => this.skillList().map((s) => s.codigo));
  private publicacion: FlowDef['publicacion'];
  protected readonly publicada = signal<number>(0);
  /** Diálogos: publicar y guardar como plantilla. */
  protected readonly pubOpen = signal(false);
  protected readonly pubBusy = signal(false);
  protected readonly pubError = signal<string[]>([]);
  protected readonly pubResult = signal<PubResult | null>(null);
  protected readonly tplOpen = signal(false);
  protected readonly tplBusy = signal(false);
  protected readonly tplMsg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly tpl = signal({ nombre: '', descripcion: '', categoria: 'General' });
  protected readonly caps = computed<Capacidad[]>(() => extraerCapacidades(this.def()));
  protected readonly capsView = computed(() => {
    const ex = new Map(this.skillList().map((s) => [s.codigo, s]));
    const pub = new Set((this.publicacion?.habilidades ?? []).map((h) => h.codigo));
    const vigentes = new Set(this.caps().map((c) => c.codigo));
    return {
      nuevas: this.caps().filter((c) => !ex.has(c.codigo)),
      existentes: this.caps().filter((c) => ex.has(c.codigo)).map((c) => ({ ...c, estado: ex.get(c.codigo)!.estado, ref: ex.get(c.codigo)!.ref })),
      huerfanas: [...pub].filter((c) => !vigentes.has(c)),
    };
  });
  protected readonly linkLine = signal<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  protected readonly showIssues = signal(true);

  // ----- Conexiones definidas (módulo Conexiones) -----
  /** Conexiones ACTIVE visibles para el usuario (sin secretos). */
  protected readonly conexiones = signal<ConexionDisponible[]>([]);
  /** Paleta: Meta crea Entrada + Canal, AgentCore crea un Agente IA y AWS fija la credencial de un Agente IA. */
  protected readonly conexionesNodo = computed(() => this.conexiones().filter((c) => nodoParaConexion(c.tipo) || c.tipo === 'AWS'));
  protected readonly conexionesAdmin = signal(false);
  /** Nodos vinculados cuya conexión ya no está disponible (inactiva o no compartida). */
  protected readonly noDisponibles = signal<string[]>([]);
  // ----- Subflujos: plantillas que usan los nodos Subflujo (GET /admin/desarrollo/plantillas/:id) -----
  /** Plantillas cargadas por clave id@versión (null = no existe). Las usan la validación y el simulador. */
  protected readonly subflujos = signal<CatalogoSubflujos>({});
  /** Plantillas que se pueden elegir en un Subflujo (GET /admin/desarrollo/plantillas). */
  protected readonly plantillasLista = signal<{ id: string; nombre: string; version: number; categoria: string }[]>([]);
  private readonly subflujosCargando = new Set<string>();
  protected readonly issues = computed(() => validate(this.def(), this.noDisponibles(), this.subflujos()));
  protected readonly errors = computed(() => this.issues().filter((i) => i.level === 'error'));
  protected readonly warns = computed(() => this.issues().filter((i) => i.level === 'warn'));
  protected readonly selNode = computed(() => this.def().nodes.find((n) => n.id === this.selected()) ?? null);
  protected readonly selSpec = computed(() => { const n = this.selNode(); return n ? NODE_SPECS[n.type] : null; });
  protected readonly paths = computed(() => {
    const d = this.def();
    const byId = new Map(d.nodes.map((n) => [n.id, n]));
    const res: { id: string; d: string; mx: number; my: number }[] = [];
    for (const c of d.connections) {
      const a = byId.get(c.from), b = byId.get(c.to);
      if (!a || !b) continue;
      const p = outPortPos(a, c.out), q = inPortPos(b);
      res.push({ id: c.id, d: curve(p.x, p.y, q.x, q.y), mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2 });
    }
    return res;
  });
  protected readonly worldStyle = computed(() => {
    const v = this.def().view;
    return `transform: translate(${v.x}px, ${v.y}px) scale(${v.zoom})`;
  });

  private drag: Drag | null = null;

  // ----- edición avanzada: deshacer/rehacer, selección múltiple, copiar/pegar, minimapa, atajos (lógica en flow-historial.ts) -----
  private readonly hist = new Historial();
  protected readonly canUndo = signal(false);
  protected readonly canRedo = signal(false);
  /** Contenido y nombre tal como están guardados: sirven para saber si deshacer/rehacer deja el flujo «sin guardar». null = nunca guardado. */
  private savedKey: string | null = null;
  private nombreGuardado = '';
  /** Selección de más de un nodo (con un solo nodo se usa `selected`). */
  protected readonly grupo = signal<string[]>([]);
  protected readonly idsSel = computed(() => {
    const s = this.selected();
    if (s) return [s];
    const g = this.grupo();
    return g.length > 1 ? g : [];
  });
  protected readonly multiSel = computed(() => this.idsSel().length > 1);
  protected esSel(id: string) { return this.idsSel().includes(id); }
  /** Rectángulo de selección (Mayús + arrastrar en el fondo), en coordenadas del flujo. */
  protected readonly rect = signal<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  protected readonly rectStyle = computed(() => {
    const r = this.rect();
    return r ? { left: Math.min(r.x1, r.x2), top: Math.min(r.y1, r.y2), width: Math.abs(r.x2 - r.x1), height: Math.abs(r.y2 - r.y1) } : null;
  });
  private portapapeles: Portapapeles | null = null;
  private pegadas = 0;
  protected readonly ayudaAbierta = signal(false);
  protected readonly atajos: { teclas: string; accion: string }[] = [
    { teclas: 'Ctrl + Z', accion: 'Deshacer' },
    { teclas: 'Ctrl + Y  ·  Ctrl + Mayús + Z', accion: 'Rehacer' },
    { teclas: 'Mayús + clic', accion: 'Añadir o quitar un bloque de la selección' },
    { teclas: 'Mayús + arrastrar en el fondo', accion: 'Seleccionar varios bloques con un rectángulo' },
    { teclas: 'Arrastrar un bloque seleccionado', accion: 'Mover todo el grupo' },
    { teclas: 'Ctrl + C', accion: 'Copiar los bloques seleccionados (con sus conexiones internas)' },
    { teclas: 'Ctrl + V', accion: 'Pegar (se desplaza 40 px)' },
    { teclas: 'Ctrl + D', accion: 'Duplicar la selección' },
    { teclas: 'Supr', accion: 'Borrar lo seleccionado con sus conexiones' },
    { teclas: '?', accion: 'Mostrar u ocultar esta ayuda' },
    { teclas: 'Esc', accion: 'Cerrar la ayuda' },
  ];
  // Minimapa
  /** Tamaño del minimapa: cerca del 18 % del ancho del lienzo, como máximo MINI_W × MINI_H (200 × 130). */
  protected readonly miniW = computed(() => Math.round(Math.min(MINI_W, Math.max(110, this.canvasSize().w * 0.18))));
  protected readonly miniH = computed(() => Math.round(Math.min(MINI_H, this.miniW() * 0.65)));
  protected readonly miniVisible = signal(true);
  private readonly miniRef = viewChild<ElementRef<HTMLElement>>('miniEl');
  private readonly canvasSize = signal({ w: 0, h: 0 });
  private readonly miniCongelado = signal<MiniMapa | null>(null);
  protected readonly mini = computed(() => {
    const d = this.def();
    const v = d.view;
    const { w, h } = this.canvasSize();
    const z = v.zoom || 1;
    const vp = { x: -v.x / z, y: -v.y / z, w: w / z, h: h / z };
    const rs = d.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: nodeWidth(n), h: nodeHeight(n), c: this.nodeColor(n) }));
    let m = this.miniCongelado();
    if (!m) {
      let minX = vp.x, minY = vp.y, maxX = vp.x + vp.w, maxY = vp.y + vp.h;
      for (const r of rs) { minX = Math.min(minX, r.x); minY = Math.min(minY, r.y); maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h); }
      minX -= 40; minY -= 40; maxX += 40; maxY += 40;
      const mw = this.miniW(), mh = this.miniH();
      const s = Math.min(mw / (maxX - minX), mh / (maxY - minY));
      m = { s, ox: (mw - (maxX - minX) * s) / 2, oy: (mh - (maxY - minY) * s) / 2, minX, minY };
    }
    const k = m;
    return {
      m: k,
      nodes: rs.map((r) => ({ id: r.id, c: r.c, x: k.ox + (r.x - k.minX) * k.s, y: k.oy + (r.y - k.minY) * k.s, w: Math.max(3, r.w * k.s), h: Math.max(3, r.h * k.s) })),
      vp: { x: k.ox + (vp.x - k.minX) * k.s, y: k.oy + (vp.y - k.minY) * k.s, w: vp.w * k.s, h: vp.h * k.s },
    };
  });

  constructor() {
    // Subflujos: cada vez que el flujo (o una plantilla ya cargada) usa una plantilla que falta, se pide.
    effect(() => {
      const faltan = subflujosPendientes(this.def(), this.subflujos()).filter((r) => !this.subflujosCargando.has(r.clave));
      if (faltan.length) untracked(() => { void this.cargarSubflujos(faltan); });
    });
    // Tamaño del lienzo para el rectángulo de vista del minimapa.
    effect((onCleanup) => {
      const el = this.canvasRef()?.nativeElement;
      if (!el) return;
      const medir = () => this.canvasSize.set({ w: el.clientWidth, h: el.clientHeight });
      medir();
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(medir) : null;
      ro?.observe(el);
      onCleanup(() => ro?.disconnect());
    });
  }

  // ----- simulacion (lógica en flow-sim.ts) -----
  protected readonly testing = signal(false);
  protected readonly chat = signal<ChatMsg[]>([]);
  protected readonly waiting = signal<SimWait | null>(null);
  protected readonly activeId = signal<string | null>(null);
  protected readonly answer = signal('');
  protected readonly simServicio = signal<SimResultado>('ok');
  protected readonly simAutorizado = signal(false);
  protected readonly simVars = signal('');
  /** Quién prueba: empresa, usuario y rol de prueba (llegan al flujo como variables empresa, usuario y rol). */
  protected readonly simEmpresa = signal('');
  protected readonly simUsuario = signal('');
  protected readonly simRol = signal('');
  protected readonly empresas = computed(() => COMPANIES().map((c) => ({ code: c.code, name: c.name })));
  /** Casos de prueba guardados en el flujo. */
  protected readonly casos = computed(() => (this.def().casos ?? []) as unknown as CasoPrueba[]);
  protected readonly casoNombre = signal('');
  protected readonly casoMsg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly resultados = signal<Record<string, ResultadoCaso>>({});
  /** Acciones del cliente en la prueba en curso (para guardarla como caso). */
  private pasos: PasoCaso[] = [];
  private opcionesInicio: OpcionesCaso | null = null;
  /** En la prueba en curso respondió el agente real: no se puede guardar como caso (no es repetible). */
  private usoAgenteReal = false;
  protected readonly canIdle = signal(false);
  protected readonly otpHint = CODIGO_OTP_SIMULADO;
  /** «Respuesta real del agente (AgentCore)»: consulta el agente en AWS en vez de simularlo. */
  protected readonly agenteReal = signal(false);
  protected readonly pensando = signal(false);
  /** ¿El flujo tiene algún Agente IA con un ARN real (no el marcador PENDIENTE)? */
  protected readonly hayAgenteReal = computed(() => this.def().nodes.some((n) => n.type === 'agente_ia' && esArnReal(String(n.data['harnessArn'] ?? ''))));
  /** sessionId de AgentCore: lo asigna el servidor en la primera respuesta y se conserva durante la conversación. */
  private agentSession: string | null = null;
  private sim: FlowSim | null = null;
  private memoria: SimMemoria = nuevaMemoria();

  ngOnInit() { void this.load(); }

  private async load() {
    const id = this.route.snapshot.paramMap.get('agentId') ?? '';
    try {
      const r = await this.api.get<{ data: { agent: { id: string; ref: string; code: string; name: string }; flow: { nombre: string; definicion: FlowDef; version: number } | null } }>(`/admin/desarrollo/flujos/${id}`);
      this.agent.set(r.data.agent);
      const disponibles = await this.loadConexiones();
      if (r.data.flow?.definicion?.nodes) {
        const d = r.data.flow.definicion;
        // Migración transparente: «Meta WhatsApp» (tipo antiguo) se carga como Canal tipo WhatsApp.
        const base = normalizeFlow({ nodes: d.nodes, connections: d.connections ?? [], view: d.view ?? { x: 30, y: 20, zoom: 0.8 } });
        // Nodos vinculados: se actualizan con los valores actuales de su conexión (si cambió en Conexiones).
        const ref = refrescarConexiones(base, disponibles);
        this.def.set(ref.def);
        this.noDisponibles.set(ref.noDisponibles);
        if (JSON.stringify(ref.def.nodes) !== JSON.stringify(base.nodes)) this.dirty.set(true);
        this.publicacion = d.publicacion;
        this.publicada.set(d.publicacion?.version ?? 0);
        this.nombre.set(r.data.flow.nombre);
        this.version.set(r.data.flow.version);
        this.savedKey = claveContenido(base);
        this.nombreGuardado = r.data.flow.nombre;
      } else {
        // Agentes antiguos sin flujo: nacen igual que los nuevos, solo con el Inicio ya configurado.
        this.def.set(flujoInicial(r.data.agent.code));
        this.nombre.set(`Flujo de ${r.data.agent.name}`);
        this.dirty.set(true);
        this.savedKey = null;
        this.nombreGuardado = '';
      }
      // Cargar o recargar un flujo empieza un historial nuevo y sin selección.
      this.hist.limpiar();
      this.syncHist();
      this.selected.set(null);
      this.grupo.set([]);
      void this.loadSkills(id);
      void this.loadPlantillas();
    } catch (e) {
      this.error.set(msgOf(e, 'No se pudo abrir el agente.'));
    } finally {
      this.loading.set(false);
      // H-034: al abrir, el flujo se encuadra completo (misma acción que el botón «Ajustar»). Se espera a que el lienzo exista.
      setTimeout(() => this.fit(), 60);
    }
  }

  /** Conexiones disponibles y si el usuario administra Conexiones. Si falla, la paleta queda vacía. */
  private async loadConexiones(): Promise<ConexionDisponible[]> {
    const [c, a] = await Promise.all([
      this.api.get<{ data: ConexionDisponible[] }>('/admin/desarrollo/conexiones-disponibles').then((r) => r.data).catch(() => [] as ConexionDisponible[]),
      this.api.get<{ data: { admin: boolean } }>('/admin/conexiones/acceso').then((r) => r.data.admin === true).catch(() => false),
    ]);
    this.conexiones.set(c);
    this.conexionesAdmin.set(a);
    return c;
  }

  // ---------- nodos vinculados a una conexión ----------
  protected conexionDe(n: FlowNode): string { return (n.data['conexionId'] ?? '').toString(); }
  /** ¿El campo viene de la conexión? Entonces es de solo lectura. */
  protected bloqueado(n: FlowNode, key: string): boolean {
    // La credencial AWS solo se fija arrastrando una conexión AWS: nunca se escribe a mano.
    if (key === 'credencialAws') return true;
    return !!this.conexionDe(n) && (CAMPOS_VINCULADOS[n.type] ?? []).includes(key);
  }
  /** Texto de un campo bloqueado (en los select, la etiqueta de la opción). */
  protected valorVisible(n: FlowNode, f: FieldDef): string {
    const v = this.val(n, f.key);
    return f.kind === 'select' ? (f.options ?? []).find((o) => o.value === v)?.label ?? v : v;
  }
  protected conexionIcono(t: string) { return t === 'META_WHATSAPP' ? 'phone' : t === 'AGENTCORE' ? 'spark' : 'lock'; }
  /**
   * Conexión AWS: se fija como credencial del Agente IA seleccionado; si no hay uno seleccionado, del primero que no
   * tenga credencial; si no hay ninguno, crea un Agente IA nuevo.
   */
  private addConexionAws(c: ConexionDisponible, at?: { x: number; y: number }) {
    const agentes = this.def().nodes.filter((n) => n.type === 'agente_ia');
    let destino = agentes.find((n) => n.id === this.selected()) ?? agentes.find((n) => !n.data['awsConexionId']);
    if (!destino) { this.addNode('agente_ia', at); destino = this.def().nodes.find((n) => n.id === this.selected()); }
    if (!destino) return;
    const id = destino.id;
    const d = this.def();
    this.touch({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...datosAwsDeConexion(c) } } : n)) });
    this.selected.set(id);
    this.noDisponibles.set(this.noDisponibles().filter((x) => x !== id));
    this.notice.set({ ok: true, text: `Conexión ${c.ref}: el Agente IA «${nodeTitle(destino)}» consultará AgentCore con esta credencial AWS (no editable).` });
  }
  protected addConexion(c: ConexionDisponible, at?: { x: number; y: number }) {
    if (c.tipo === 'AWS') { this.addConexionAws(c, at); return; }
    const tipo = nodoParaConexion(c.tipo);
    if (!tipo) return;
    this.addNode(tipo, at);
    const id = this.selected();
    let d = this.def();
    d = { ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...datosDeConexion(c), etiqueta: c.nombre.slice(0, 40) } } : n)) };
    if (c.tipo === 'META_WHATSAPP' && id) {
      // La conexión de Meta también define la Entrada (webhook): ruta y token de verificación quedan bloqueados.
      const canal = d.nodes.find((n) => n.id === id)!;
      let entrada = d.nodes.find((n) => n.type === 'webhook');
      if (!entrada) {
        entrada = newNode('webhook', canal.x - NODE_W - 60, canal.y);
        d = { ...d, nodes: [...d.nodes, entrada] };
      }
      const eid = entrada.id;
      d = { ...d, nodes: d.nodes.map((n) => (n.id === eid ? { ...n, data: { ...n.data, ...datosWebhookDeConexion(c), etiqueta: `Webhook ${c.ref}` } } : n)) };
      const out = outputsOf(d.nodes.find((n) => n.id === eid)!)[0]?.id;
      if (out && !d.connections.some((x) => x.from === eid && x.out === out)) {
        d = { ...d, connections: [...d.connections, { id: uid('c'), from: eid, out, to: id }] };
      }
      this.notice.set({ ok: true, text: `Conexión ${c.ref}: la Entrada (webhook) y el Canal quedaron definidos por la conexión y no se pueden editar.` });
    }
    this.def.set(d);
  }
  protected conexionDrag(ev: DragEvent, c: ConexionDisponible) { ev.dataTransfer?.setData('text/plain', 'conexion:' + c.id); }
  /** Solo el administrador: convierte el nodo en uno normal (editable). El token vinculado se vacía. */
  protected desvincular(id: string) {
    if (!this.conexionesAdmin()) return;
    const d = this.def();
    this.touch({
      ...d,
      nodes: d.nodes.map((n) => {
        if (n.id !== id) return n;
        const data = { ...n.data };
        delete data['conexionId']; delete data['conexionRef']; delete data['conexionNombre'];
        if (String(data['tokenVar'] ?? '').startsWith('CONEXION:')) data['tokenVar'] = '';
        if (String(data['verifyTokenVar'] ?? '').startsWith('CONEXION:')) data['verifyTokenVar'] = '';
        delete data['awsConexionId']; delete data['awsConexionRef']; data['credencialAws'] = '';
        return { ...n, data };
      }),
    });
    this.noDisponibles.set(this.noDisponibles().filter((x) => x !== id));
  }

  /** Habilidades del agente (si el usuario puede verlas). Si falla, el campo queda como texto libre. */
  private async loadSkills(id: string) {
    try {
      const r = await this.api.get<{ data: SkillInfo[] }>(`/admin/desarrollo/flujos/${id}/habilidades`);
      this.skillList.set(r.data);
    } catch { this.skillList.set([]); }
  }

  // ---------- subflujos ----------
  /** Trae las plantillas que faltan (vigente o versión fijada). Una que no existe queda como null. */
  private async cargarSubflujos(refs: RefSubflujo[]) {
    for (const r of refs) this.subflujosCargando.add(r.clave);
    const res = await Promise.all(refs.map(async (r): Promise<[string, PlantillaSubflujo | null]> => [r.clave, await this.leerPlantilla(r)]));
    this.subflujos.update((c) => ({ ...c, ...Object.fromEntries(res) }));
    for (const r of refs) this.subflujosCargando.delete(r.clave);
  }
  private async leerPlantilla(r: RefSubflujo): Promise<PlantillaSubflujo | null> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.id)) return null;
    try {
      const t = (await this.api.get<{ data: { id: string; nombre: string; version: number; definicion: unknown } }>(`/admin/desarrollo/plantillas/${r.id}`)).data;
      const numero = Number(r.version);
      if (!r.version || numero === t.version) return { id: t.id, nombre: t.nombre, version: t.version, definicion: comoFlujo(t.definicion) };
      if (!Number.isInteger(numero) || numero < 1) return null;
      const v = (await this.api.get<{ data: { numero: number; nombre: string; definicion: unknown } }>(`/admin/desarrollo/plantillas/${r.id}/versiones/${numero}`)).data;
      return { id: t.id, nombre: v.nombre, version: v.numero, definicion: comoFlujo(v.definicion) };
    } catch { return null; }
  }
  private async loadPlantillas() {
    try {
      const r = await this.api.get<{ data: { id: string; nombre: string; version: number; categoria: string }[] }>('/admin/desarrollo/plantillas');
      this.plantillasLista.set(r.data.map((t) => ({ id: t.id, nombre: t.nombre, version: t.version, categoria: t.categoria })));
    } catch { this.plantillasLista.set([]); }
  }
  /** Elige la plantilla de un Subflujo: queda fijada su versión vigente (un solo paso para deshacer). */
  protected setPlantilla(id: string, plantillaId: string) {
    const t = this.plantillasLista().find((x) => x.id === plantillaId);
    const d = this.def();
    this.touch({
      ...d,
      nodes: d.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, plantillaId, plantillaVersion: t ? String(t.version) : '', plantillaNombre: t?.nombre ?? '' } } : n)),
    });
  }
  /** Plantilla que usa el Subflujo, si ya se cargó. */
  protected plantillaDe(n: FlowNode): PlantillaSubflujo | null { return this.subflujos()[refSubflujo(n).clave] ?? null; }
  /** Versión vigente de la plantilla (si es más nueva que la fijada, se ofrece actualizar). */
  protected versionFijada(n: FlowNode): number { return Number(this.val(n, 'plantillaVersion')); }
  protected versionVigente(n: FlowNode): number | null { return this.plantillasLista().find((x) => x.id === this.val(n, 'plantillaId'))?.version ?? null; }

  // ---------- helpers de plantilla ----------
  protected linkD() { const l = this.linkLine(); return l ? curve(l.x1, l.y1, l.x2, l.y2) : ''; }
  protected nodeH(n: FlowNode) { return nodeHeight(n); }
  protected nodeWd(n: FlowNode) { return nodeWidth(n); }
  protected title(n: FlowNode) { return nodeTitle(n); }
  protected nodeColor(n: FlowNode) { return n.type === 'nota' ? (NOTE_COLORS[this.val(n, 'color')] ?? NOTE_COLORS['gris']) : NODE_SPECS[n.type].color; }
  protected outs(n: FlowNode) { return outputsOf(n); }
  protected val(n: FlowNode, key: string): string { return ((n.data as Record<string, unknown>)[key] as string | undefined) ?? ''; }
  protected options(n: FlowNode) { return n.data.options ?? []; }
  protected summary(n: FlowNode): string {
    const spec = NODE_SPECS[n.type];
    if (n.type === 'menu') return `${this.options(n).length} opción(es)`;
    if (n.type === 'canal') return CANAL_TIPOS.find((c) => c.value === (this.val(n, 'canalTipo') || 'whatsapp'))?.label ?? 'Canal';
    if (n.type === 'webhook') return 'Cuando alguien escribe al agente';
    if (n.type === 'habilidad') return this.val(n, 'codigo') || 'Sin configurar';
    if (n.type === 'condicion') return `${this.val(n, 'campo')} ${this.val(n, 'operador')} ${this.val(n, 'valor')}`.trim();
    if (n.type === 'otp') return `${this.val(n, 'digitos') || 6} dígitos · vence ${this.val(n, 'vencimientoMin')} min · ${this.val(n, 'maxIntentos')} intentos`;
    if (n.type === 'servicio') return this.val(n, 'servicio') ? `${this.val(n, 'servicio')} → ${this.val(n, 'variableSalida')}` : 'Sin configurar';
    if (n.type === 'temporizador') return `${this.val(n, 'minutos')} min sin escribir`;
    if (n.type === 'fecha') return this.val(n, 'variable') ? `Calendario → ${this.val(n, 'variable')}` : 'Sin configurar';
    if (n.type === 'subflujo') {
      if (!this.val(n, 'plantillaId')) return 'Sin plantilla';
      const p = this.plantillaDe(n);
      return `${p?.nombre || this.val(n, 'plantillaNombre') || 'Plantilla'} · ${this.val(n, 'plantillaVersion') ? 'v' + this.val(n, 'plantillaVersion') : 'vigente'}`;
    }
    const f = spec.fields.find((x) => x.kind !== 'secretVar') ?? spec.fields[0];
    return this.val(n, f.key) || 'Sin configurar';
  }
  protected isEmptyReq(n: FlowNode, f: FieldDef) { return !!f.required && !this.val(n, f.key).trim(); }
  protected nodeHasError(id: string) { return this.errors().some((i) => i.nodeId === id); }
  /** Estado del nodo para su insignia: errores y avisos de la validación, con el texto en el título. */
  protected readonly estadoNodos = computed(() => {
    const m = new Map<string, { e: number; w: number; txt: string }>();
    for (const i of this.issues()) {
      if (!i.nodeId) continue;
      const x = m.get(i.nodeId) ?? { e: 0, w: 0, txt: '' };
      if (i.level === 'error') x.e++; else x.w++;
      x.txt += (x.txt ? '\n' : '') + i.text;
      m.set(i.nodeId, x);
    }
    return m;
  });
  protected fecha() { return this.version() ? `v${this.version()}` : 'sin guardar'; }

  // ---------- panel de configuración: Datos, Salidas y Problemas ----------
  // ---------- barra superior: menú «Más ▾» ----------
  protected readonly masAbierto = signal(false);
  private readonly masBtn = viewChild<ElementRef<HTMLButtonElement>>('masBtn');
  private masItems(): HTMLElement[] { return Array.from(document.querySelectorAll<HTMLElement>('#menu-mas [role="menuitem"]')); }
  protected toggleMas() {
    if (this.masAbierto()) { this.cerrarMas(true); return; }
    this.masAbierto.set(true);
    setTimeout(() => this.masItems()[0]?.focus(), 0);
  }
  /** Cierra el menú; con `foco` devuelve el foco al botón «Más» (Esc). */
  protected cerrarMas(foco = false) {
    if (!this.masAbierto()) return;
    this.masAbierto.set(false);
    if (foco) this.masBtn()?.nativeElement.focus();
  }
  /** Flechas, Inicio y Fin recorren las opciones; Tab cierra el menú. */
  protected masTecla(ev: KeyboardEvent) {
    const items = this.masItems();
    const i = items.indexOf(document.activeElement as HTMLElement);
    let j = -1;
    if (ev.key === 'ArrowDown') j = (i + 1) % items.length;
    else if (ev.key === 'ArrowUp') j = (i - 1 + items.length) % items.length;
    else if (ev.key === 'Home') j = 0;
    else if (ev.key === 'End') j = items.length - 1;
    else if (ev.key === 'Tab') { this.cerrarMas(); return; }
    if (j >= 0) { ev.preventDefault(); items[j]?.focus(); }
  }
  @HostListener('document:pointerdown', ['$event'])
  protected fueraDeMas(ev: PointerEvent) {
    if (this.masAbierto() && !(ev.target as HTMLElement | null)?.closest?.('.mas')) this.cerrarMas();
  }

  protected readonly cfgTab = signal<'datos' | 'salidas' | 'problemas'>('datos');
  /** Salidas del nodo seleccionado y a qué paso lleva cada una. */
  protected readonly salidasSel = computed(() => {
    const n = this.selNode();
    if (!n) return [];
    const d = this.def();
    const byId = new Map(d.nodes.map((x) => [x.id, x]));
    return outputsOf(n).map((o) => {
      const c = d.connections.find((x) => x.from === n.id && x.out === o.id);
      const destino = c ? byId.get(c.to) ?? null : null;
      return { id: o.id, label: o.label, destinoId: destino?.id ?? null, destino: destino ? nodeTitle(destino) : null, rota: !!c && !destino };
    });
  });
  /** Errores y avisos de la validación que corresponden al nodo seleccionado. */
  protected readonly problemasSel = computed(() => {
    const id = this.selected();
    return id ? this.issues().filter((i) => i.nodeId === id) : [];
  });
  /** Nodos a los que no llega ninguna conexión (salvo los que no tienen entrada: Inicio, temporizador y nota). */
  protected readonly sinEntrada = computed(() => {
    const d = this.def();
    const conEntrada = new Set(d.connections.map((c) => c.to));
    return new Set(d.nodes.filter((n) => NODE_SPECS[n.type]?.hasInput && !['webhook', 'temporizador', 'nota'].includes(n.type) && !conEntrada.has(n.id)).map((n) => n.id));
  });
  /** Salta al paso al que lleva una salida. */
  protected irANodo(id: string | null) { if (id) { this.focusIssue(id); } }

  // ---------- paleta: grupos plegables (se recuerdan en este navegador) ----------
  private static readonly CLAVE_PALETA = 'nebula.flujo.paleta.cerrados';
  protected readonly palCerrados = signal<Set<string>>(FlowEditor.leerCerrados());
  private static leerCerrados(): Set<string> {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(FlowEditor.CLAVE_PALETA) : null;
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []);
    } catch { return new Set(); }
  }
  /** Con una búsqueda activa todos los grupos se muestran abiertos. */
  protected grupoAbierto(g: string) { return !!this.palBusca().trim() || !this.palCerrados().has(g); }
  protected toggleGrupo(g: string) {
    const s = new Set(this.palCerrados());
    if (s.has(g)) s.delete(g); else s.add(g);
    this.palCerrados.set(s);
    try { localStorage.setItem(FlowEditor.CLAVE_PALETA, JSON.stringify([...s])); } catch { /* sin almacenamiento: solo dura la sesión */ }
  }

  // ---------- edicion ----------
  /** Aplica un cambio de contenido: guarda el estado anterior para deshacer. `clave` agrupa cambios seguidos del mismo campo. */
  private touch(next: FlowDef, clave?: string) {
    this.hist.registrar(this.def(), clave);
    this.def.set(next);
    this.dirty.set(true);
    this.notice.set(null);
    this.syncHist();
  }
  private syncHist() { this.canUndo.set(this.hist.puedeDeshacer); this.canRedo.set(this.hist.puedeRehacer); }
  protected setField(id: string, key: string, v: string) {
    const d = this.def();
    const actual = d.nodes.find((n) => n.id === id);
    if (actual && this.bloqueado(actual, key)) return; // definido por la conexión
    this.touch({
      ...d,
      nodes: d.nodes.map((n) => {
        if (n.id !== id) return n;
        const data = { ...n.data, [key]: v } as FlowNode['data'];
        // Al activar «cada opción es una habilidad», se rellenan los códigos que falten a partir del título.
        if (n.type === 'menu' && key === 'habilidades' && v === 'si') {
          data.options = (data.options ?? []).map((o) => (o.skillCode ? o : { ...o, skillCode: slugCodigo(o.title) }));
        }
        return { ...n, data };
      }),
    }, `campo:${id}:${key}`);
  }
  protected visible(n: FlowNode, f: FieldDef) {
    if (!fieldVisible(f, n.data)) return false;
    // Datos técnicos: ocultos salvo que se pidan o que falte uno obligatorio (para poder corregirlo).
    return !f.avanzado || this.verAvanzado() || this.avanzadoPendiente(n);
  }
  /** «Mostrar detalle técnico» en el panel del nodo. */
  protected readonly verAvanzado = signal(false);
  protected tieneAvanzados(n: FlowNode) { return NODE_SPECS[n.type].fields.some((f) => f.avanzado && fieldVisible(f, n.data)); }
  private avanzadoPendiente(n: FlowNode) { return NODE_SPECS[n.type].fields.some((f) => f.avanzado && fieldVisible(f, n.data) && this.isEmptyReq(n, f)); }
  /** El Inicio es único: si ya está en el lienzo no se ofrece en la paleta. */
  protected readonly hayInicio = computed(() => this.def().nodes.some((n) => n.type === 'webhook'));
  /** Búsqueda en la paleta: por nombre, ayuda o grupo, sin tildes ni mayúsculas. */
  protected readonly palBusca = signal('');
  private static sinTildes(s: string) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  protected readonly palVisibles = computed(() => {
    const q = FlowEditor.sinTildes(this.palBusca().trim());
    const inicio = this.hayInicio();
    const ok = new Set<NodeType>();
    for (const t of this.types) {
      const s = this.specs[t];
      if (s.hidden || (t === 'webhook' && inicio)) continue;
      if (!q || FlowEditor.sinTildes(`${s.label} ${s.help ?? ''} ${s.group}`).includes(q)) ok.add(t);
    }
    return ok;
  });
  protected grupoVisible(g: string) { return this.types.some((t) => this.specs[t].group === g && this.palVisibles().has(t)); }
  /** Enter en la búsqueda: añade el primer bloque que coincide. */
  protected palEnter(ev: Event) {
    ev.preventDefault();
    const t = this.types.find((x) => this.palVisibles().has(x));
    if (t && this.palBusca().trim()) { this.addNode(t); this.palBusca.set(''); }
  }
  /** Lienzo recién creado (solo el Inicio): se muestra la guía de primeros pasos. */
  protected readonly soloInicio = computed(() => this.def().nodes.filter((n) => n.type !== 'nota').length <= 1);
  /** Muestra el campo «Habilidad vinculada» si el menú las gobierna o alguna opción ya trae código. */
  protected vinculaHabilidades(n: FlowNode) { return this.val(n, 'habilidades') === 'si' || this.options(n).some((o) => !!o.skillCode); }
  /** «Nueva» si el código no existe aún en el portal; «Ya existe» si sí. */
  protected skillState(code: string | undefined): 'vacio' | 'nueva' | 'existe' {
    const c = (code ?? '').trim();
    if (!c) return 'vacio';
    return this.skills().includes(c) ? 'existe' : 'nueva';
  }
  protected setOption(id: string, optId: string, title: string) {
    const d = this.def();
    this.touch({
      ...d,
      nodes: d.nodes.map((n) => {
        if (n.id !== id) return n;
        const sigue = n.data['habilidades'] === 'si';
        return {
          ...n,
          data: {
            ...n.data,
            // El código sigue al título mientras la persona no lo haya editado a mano.
            options: this.options(n).map((o) => (o.id === optId ? { ...o, title, ...(sigue && !o.skillManual ? { skillCode: slugCodigo(title) } : {}) } : o)),
          } as FlowNode['data'],
        };
      }),
    }, `opcion:${id}:${optId}`);
  }
  /** Edita a mano el código de la habilidad vinculada de una opción. */
  protected setOptionSkill(id: string, optId: string, code: string) {
    const v = code.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 60);
    this.setOptionExtra(id, optId, { skillCode: v, skillManual: true });
  }
  /** Cambia la descripción o la marca «solo números autorizados» de una opción. */
  protected setOptionExtra(id: string, optId: string, patch: { desc?: string; restringida?: boolean; skillCode?: string; skillManual?: boolean }) {
    const d = this.def();
    this.touch({
      ...d,
      nodes: d.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, options: this.options(n).map((o) => (o.id === optId ? { ...o, ...patch } : o)) } as FlowNode['data'] } : n)),
    });
  }
  protected addOption(id: string) {
    const d = this.def();
    const n = d.nodes.find((x) => x.id === id);
    if (!n || this.options(n).length >= MAX_OPCIONES_MENU) return;
    const ops = this.options(n);
    let k = ops.length + 1;
    while (ops.some((o) => o.id === 'op' + k)) k++;
    const title = `Opción ${ops.length + 1}`;
    const skill = n.data['habilidades'] === 'si' ? { skillCode: slugCodigo(title) } : {};
    this.touch({ ...d, nodes: d.nodes.map((x) => (x.id === id ? { ...x, data: { ...x.data, options: [...ops, { id: 'op' + k, title, ...skill }] } as FlowNode['data'] } : x)) });
  }

  // ---------- Publicar → habilidades reales ----------
  protected openPublish() {
    if (this.errors().length) { this.notice.set({ ok: false, text: 'Corrige los errores del flujo antes de publicar.' }); return; }
    this.pubError.set([]);
    this.pubResult.set(null);
    this.pubDiff.set(null);
    this.pubNota.set('');
    this.pubPaso.set(1);
    this.pubOpen.set(true);
    void this.loadSkills(this.agent()!.id);
    void this.validarServidor();
  }
  protected closePublish() { this.pubOpen.set(false); }
  /** Paso del asistente: 1 Revisión (validación del servidor), 2 Cambios, 3 Confirmar. */
  protected readonly pubPaso = signal<1 | 2 | 3>(1);
  protected readonly pubVal = signal<ValidacionServidor | null>(null);
  protected readonly pubValBusy = signal(false);
  protected readonly pubValError = signal('');
  protected readonly pubDiff = signal<{ diff: FlowDiff; base: number | null } | null>(null);
  protected readonly pubDiffBusy = signal(false);
  protected readonly pubNota = signal('');
  /** Errores que bloquean la publicación según el servidor. */
  protected readonly pubBloqueos = computed(() => {
    const v = this.pubVal();
    return v ? [...v.errores.map((i) => i.text), ...v.erroresPublicacion] : [];
  });
  protected readonly resumenDiff = resumenDiff;
  private defParaServidor() { const d = this.def(); return { nodes: d.nodes, connections: d.connections, view: d.view }; }
  /** Paso 1: el servidor valida el flujo actual con las mismas reglas del editor más las de publicar. */
  protected async validarServidor() {
    const a = this.agent();
    if (!a) return;
    this.pubValBusy.set(true);
    this.pubValError.set('');
    this.pubVal.set(null);
    try {
      const r = await this.api.post<{ data: ValidacionServidor }>(`/admin/desarrollo/flujos/${a.id}/validar`, { definicion: this.defParaServidor() });
      this.pubVal.set({ errores: r.data.errores ?? [], avisos: r.data.avisos ?? [], erroresPublicacion: r.data.erroresPublicacion ?? [] });
    } catch (e) {
      this.pubValError.set(msgOf(e, 'No se pudo validar el flujo en el servidor.'));
    } finally {
      this.pubValBusy.set(false);
    }
  }
  /** Paso 2: diferencias contra la última versión PUBLICADA (o contra un flujo vacío si nunca se publicó). */
  private async cargarDiffPublicada() {
    const a = this.agent();
    if (!a) return;
    this.pubDiffBusy.set(true);
    this.pubDiff.set(null);
    try {
      const vs = (await this.api.get<{ data: VersionResumen[] }>(`/admin/desarrollo/flujos/${a.id}/versiones`)).data;
      const ultima = vs.filter((v) => v.tipo === 'PUBLICADA').sort((x, y) => y.numero - x.numero)[0];
      let base: FlowDef = FLUJO_VACIO;
      if (ultima) base = (await this.api.get<{ data: { definicion: FlowDef } }>(`/admin/desarrollo/flujos/${a.id}/versiones/${ultima.numero}`)).data.definicion;
      this.pubDiff.set({ diff: diffFlujos(base, this.def()), base: ultima?.numero ?? null });
    } catch (e) {
      this.pubError.set([msgOf(e, 'No se pudo cargar la última versión publicada para comparar.')]);
    } finally {
      this.pubDiffBusy.set(false);
    }
  }
  protected irPaso(p: 1 | 2 | 3) {
    if (p > 1 && (this.pubValBusy() || !this.pubVal() || this.pubBloqueos().length)) return;
    this.pubError.set([]);
    this.pubPaso.set(p);
    if (p === 1) void this.validarServidor();
    if (p === 2 && !this.pubDiff()) void this.cargarDiffPublicada();
  }
  protected async confirmPublish() {
    const a = this.agent();
    if (!a) return;
    this.pubBusy.set(true);
    this.pubError.set([]);
    try {
      if (this.dirty() || !this.version()) {
        await this.save();
        if (this.dirty()) { this.pubError.set(['No se pudo guardar el flujo antes de publicar.']); return; }
      }
      const nota = this.pubNota().trim().slice(0, 200);
      const r = await this.api.post<{ data: PubResult }>(`/admin/desarrollo/flujos/${a.id}/publicar`, nota ? { nota } : {});
      this.pubResult.set(r.data);
      this.publicada.set(r.data.version);
      this.publicacion = { version: r.data.version, at: new Date().toISOString(), by: '', habilidades: [...r.data.creadas, ...r.data.actualizadas].map((h) => ({ codigo: h.codigo, origen: 'creada' as const })).concat(r.data.sinCambios.map((h) => ({ codigo: h.codigo, origen: 'creada' as const }))) };
      await this.loadSkills(a.id);
      await this.refreshVersion(a.id);
    } catch (e) {
      const m = (e as { error?: { message?: string | string[] } })?.error?.message;
      this.pubError.set(Array.isArray(m) ? m : [m || 'No se pudo publicar.']);
    } finally {
      this.pubBusy.set(false);
    }
  }
  private async refreshVersion(id: string) {
    try {
      const r = await this.api.get<{ data: { flow: { version: number; definicion: FlowDef } | null } }>(`/admin/desarrollo/flujos/${id}`);
      if (r.data.flow) { this.version.set(r.data.flow.version); this.publicacion = r.data.flow.definicion.publicacion; }
    } catch { /* la versión se actualiza en el próximo guardado */ }
  }

  // ---------- Guardar como plantilla ----------
  protected openTemplate() {
    this.tplMsg.set(null);
    this.tpl.set({ nombre: this.nombre(), descripcion: '', categoria: 'General' });
    this.tplOpen.set(true);
  }
  protected setTpl(k: 'nombre' | 'descripcion' | 'categoria', v: string) { this.tpl.set({ ...this.tpl(), [k]: v }); }
  protected async saveTemplate() {
    const a = this.agent();
    const t = this.tpl();
    if (!a || t.nombre.trim().length < 3) { this.tplMsg.set({ ok: false, text: 'Escribe un nombre de al menos 3 caracteres.' }); return; }
    this.tplBusy.set(true);
    this.tplMsg.set(null);
    try {
      if (this.dirty() || !this.version()) {
        await this.save();
        if (this.dirty()) { this.tplMsg.set({ ok: false, text: 'No se pudo guardar el flujo antes de crear la plantilla.' }); return; }
      }
      await this.api.post(`/admin/desarrollo/plantillas`, { agentId: a.id, nombre: t.nombre.trim(), descripcion: t.descripcion.trim() || undefined, categoria: t.categoria.trim() || undefined });
      this.tplMsg.set({ ok: true, text: 'Plantilla guardada. La encuentras en Desarrollo > Plantillas.' });
    } catch (e) {
      this.tplMsg.set({ ok: false, text: msgOf(e, 'No se pudo guardar la plantilla.') });
    } finally {
      this.tplBusy.set(false);
    }
  }
  protected removeOption(id: string, optId: string) {
    const d = this.def();
    this.touch({
      ...d,
      nodes: d.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, options: this.options(n).filter((o) => o.id !== optId) } as FlowNode['data'] } : n)),
      connections: d.connections.filter((c) => !(c.from === id && c.out === 'opt:' + optId)),
    });
  }
  protected addNode(type: NodeType, at?: { x: number; y: number }) {
    const d = this.def();
    if (d.nodes.length >= MAX_NODOS) { this.notice.set({ ok: false, text: `Máximo ${MAX_NODOS} nodos.` }); return; }
    const el = this.canvasRef()?.nativeElement;
    const v = d.view;
    const cx = at?.x ?? ((el?.clientWidth ?? 600) / 2 - v.x) / v.zoom - NODE_W / 2;
    const cy = at?.y ?? ((el?.clientHeight ?? 400) / 2 - v.y) / v.zoom - 40;
    const off = at ? 0 : (d.nodes.length % 6) * 18;
    const n = newNode(type, cx + off, cy + off);
    this.touch({ ...d, nodes: [...d.nodes, n] });
    this.grupo.set([]);
    this.selected.set(n.id);
    this.selConn.set(null);
  }
  protected deleteNode(id: string) {
    const d = this.def();
    this.touch({ ...d, nodes: d.nodes.filter((n) => n.id !== id), connections: d.connections.filter((c) => c.from !== id && c.to !== id) });
    if (this.selected() === id) this.selected.set(null);
    this.grupo.set(this.grupo().filter((x) => x !== id));
  }
  /** Borra varios nodos con todas sus conexiones, como un solo paso para deshacer. */
  private deleteNodes(ids: string[]) {
    const s = new Set(ids);
    const d = this.def();
    this.touch({ ...d, nodes: d.nodes.filter((n) => !s.has(n.id)), connections: d.connections.filter((c) => !s.has(c.from) && !s.has(c.to)) });
    this.selected.set(null);
    this.grupo.set([]);
  }
  protected deleteConn(id: string) {
    const d = this.def();
    this.touch({ ...d, connections: d.connections.filter((c) => c.id !== id) });
    this.selConn.set(null);
  }
  protected deleteSelection() {
    if (this.selConn()) { this.deleteConn(this.selConn()!); return; }
    const ids = this.idsSel();
    if (ids.length > 1) this.deleteNodes(ids);
    else if (ids.length === 1) this.deleteNode(ids[0]);
  }

  // ---------- deshacer / rehacer ----------
  protected undo() {
    const prev = this.hist.deshacer(this.def());
    if (prev) this.aplicarSnapshot(prev);
  }
  protected redo() {
    const sig = this.hist.rehacer(this.def());
    if (sig) this.aplicarSnapshot(sig);
  }
  /** Restaura el contenido de una instantánea conservando la vista actual, y recalcula si hay cambios sin guardar. */
  private aplicarSnapshot(snap: FlowDef) {
    const next: FlowDef = { ...snap, view: this.def().view };
    this.def.set(next);
    const ids = new Set(next.nodes.map((n) => n.id));
    const g = this.grupo().filter((i) => ids.has(i));
    this.grupo.set(g.length > 1 ? g : []);
    if (this.selected() && !ids.has(this.selected()!)) this.selected.set(null);
    if (this.selConn() && !next.connections.some((c) => c.id === this.selConn())) this.selConn.set(null);
    this.dirty.set(this.savedKey === null || claveContenido(next) !== this.savedKey || this.nombre() !== this.nombreGuardado);
    this.notice.set(null);
    this.syncHist();
  }

  // ---------- selección múltiple ----------
  private seleccionar(ids: string[]) {
    this.selConn.set(null);
    if (ids.length > 1) { this.grupo.set(ids); this.selected.set(null); }
    else { this.grupo.set([]); this.selected.set(ids[0] ?? null); }
  }

  // ---------- copiar, pegar y duplicar ----------
  protected copiarNodos() {
    const ids = this.idsSel();
    if (!ids.length) { this.notice.set({ ok: false, text: 'Selecciona uno o más bloques para copiar.' }); return; }
    const { clip, omitidos } = copiarSeleccion(this.def(), ids);
    if (!clip) { this.notice.set({ ok: false, text: 'El bloque Inicio no se puede copiar ni duplicar: es único en el flujo.' }); return; }
    this.portapapeles = clip;
    this.pegadas = 0;
    this.notice.set({ ok: true, text: `${clip.nodes.length} bloque(s) copiado(s).${omitidos ? ' El Inicio no se copia: es único en el flujo.' : ''} Las claves nunca se copian, solo los nombres de variables.` });
  }
  protected pegarNodos() {
    if (!this.portapapeles) { this.notice.set({ ok: false, text: 'No hay bloques copiados. Selecciona bloques y pulsa Ctrl+C.' }); return; }
    this.pegadas++;
    this.insertarClip(this.portapapeles, DESPLAZAMIENTO_PEGAR * this.pegadas);
  }
  protected duplicarNodos() {
    const ids = this.idsSel();
    if (!ids.length) { this.notice.set({ ok: false, text: 'Selecciona uno o más bloques para duplicar.' }); return; }
    const { clip } = copiarSeleccion(this.def(), ids);
    if (!clip) { this.notice.set({ ok: false, text: 'El bloque Inicio no se puede copiar ni duplicar: es único en el flujo.' }); return; }
    this.insertarClip(clip, DESPLAZAMIENTO_PEGAR, ids.length > clip.nodes.length);
  }
  private insertarClip(clip: Portapapeles, desp: number, inicioOmitido = false) {
    const cur = this.def();
    const cupo = MAX_NODOS - cur.nodes.length;
    if (cupo <= 0) { this.notice.set({ ok: false, text: `Máximo ${MAX_NODOS} nodos.` }); return; }
    const r = pegarPortapapeles(clip, [...cur.nodes.map((n) => n.id), ...cur.connections.map((c) => c.id)], desp, desp, uid, cupo);
    if (!r.nodes.length) { this.notice.set({ ok: false, text: 'El bloque Inicio no se puede duplicar: es único en el flujo.' }); return; }
    this.touch({ ...cur, nodes: [...cur.nodes, ...r.nodes], connections: [...cur.connections, ...r.connections] });
    this.seleccionar(r.nodes.map((n) => n.id));
    const hayInicio = inicioOmitido || clip.nodes.some((n) => n.type === 'webhook');
    const porCupo = r.omitidos - clip.nodes.filter((n) => n.type === 'webhook').length;
    this.notice.set({ ok: true, text: `${r.nodes.length} bloque(s) pegado(s).${hayInicio ? ' El Inicio no se duplica: es único en el flujo.' : ''}${porCupo > 0 ? ` Máximo ${MAX_NODOS} nodos: ${porCupo} no se pegaron.` : ''}` });
  }

  // ---------- atajos de teclado ----------
  @HostListener('window:keydown', ['$event'])
  protected onAtajo(ev: KeyboardEvent) {
    if (this.loading() || !this.agent() || ev.defaultPrevented || ev.isComposing) return;
    const t = ev.target as HTMLElement | null;
    // Nunca mientras se escribe (campos, listas, texto editable o el chat de «Probar flujo»), ni dentro de diálogos.
    if (escribiendoEn(t) || t?.closest?.('dialog, [role="dialog"], [role="alertdialog"]') || this.pubOpen() || this.tplOpen() || this.cmp()) return;
    const k = ev.key.toLowerCase();
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
      if (k === 'z' && !ev.shiftKey) this.undo();
      else if (k === 'y' || (k === 'z' && ev.shiftKey)) this.redo();
      else if (k === 'c') { if (window.getSelection?.()?.toString()) return; this.copiarNodos(); }
      else if (k === 'v') this.pegarNodos();
      else if (k === 'd') this.duplicarNodos();
      else return;
      ev.preventDefault();
    } else if (ev.key === '?') {
      ev.preventDefault();
      this.ayudaAbierta.update((v) => !v);
    } else if (ev.key === 'Delete' && (this.selConn() || this.idsSel().length)) {
      ev.preventDefault();
      this.deleteSelection();
    }
  }
  @HostListener('window:keydown.escape')
  protected escAyuda() { if (this.ayudaAbierta()) this.ayudaAbierta.set(false); }

  // ---------- minimapa ----------
  protected miniDown(ev: PointerEvent) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    ev.preventDefault();
    const m = this.mini().m;
    this.miniCongelado.set(m);
    this.drag = { kind: 'mini', m };
    this.miniMover(ev, m);
  }
  private miniMover(ev: PointerEvent, m: MiniMapa) {
    const el = this.miniRef()?.nativeElement;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const wx = (ev.clientX - r.left - m.ox) / m.s + m.minX;
    const wy = (ev.clientY - r.top - m.oy) / m.s + m.minY;
    const c = this.canvasSize();
    const v = this.def().view;
    this.setView({ ...v, x: c.w / 2 - wx * v.zoom, y: c.h / 2 - wy * v.zoom });
  }
  protected onCanvasKey(ev: KeyboardEvent) {
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); this.deleteSelection(); }
  }
  protected focusIssue(nodeId?: string) {
    if (!nodeId) return;
    this.grupo.set([]);
    this.selected.set(nodeId);
    this.selConn.set(null);
    const n = this.def().nodes.find((x) => x.id === nodeId);
    const el = this.canvasRef()?.nativeElement;
    if (n && el) {
      const v = this.def().view;
      this.setView({ ...v, x: el.clientWidth / 2 - (n.x + Math.min(nodeWidth(n), NODE_W) / 2) * v.zoom, y: el.clientHeight / 2 - (n.y + 40) * v.zoom });
    }
  }
  private setView(view: FlowDef['view']) { this.def.set({ ...this.def(), view }); }
  protected zoomBy(f: number) {
    const el = this.canvasRef()?.nativeElement;
    if (el) this.zoomAt(f, el.clientWidth / 2, el.clientHeight / 2);
  }
  protected fit() {
    const d = this.def();
    const el = this.canvasRef()?.nativeElement;
    if (!el || !d.nodes.length) return;
    const minX = Math.min(...d.nodes.map((n) => n.x)), maxX = Math.max(...d.nodes.map((n) => n.x + nodeWidth(n)));
    const minY = Math.min(...d.nodes.map((n) => n.y)), maxY = Math.max(...d.nodes.map((n) => n.y + nodeHeight(n)));
    const z = Math.max(0.12, Math.min(1.2, Math.min((el.clientWidth - 60) / (maxX - minX), (el.clientHeight - 60) / (maxY - minY))));
    this.setView({ zoom: z, x: (el.clientWidth - (maxX - minX) * z) / 2 - minX * z, y: (el.clientHeight - (maxY - minY) * z) / 2 - minY * z });
  }
  private zoomAt(f: number, px: number, py: number) {
    const v = this.def().view;
    const z = Math.max(0.12, Math.min(1.6, v.zoom * f));
    const k = z / v.zoom;
    this.setView({ zoom: z, x: px - (px - v.x) * k, y: py - (py - v.y) * k });
  }

  // ---------- lienzo: rueda, arrastre, conexiones ----------
  protected onWheel(ev: WheelEvent) {
    ev.preventDefault();
    const r = this.canvasRef()!.nativeElement.getBoundingClientRect();
    this.zoomAt(ev.deltaY < 0 ? 1.1 : 1 / 1.1, ev.clientX - r.left, ev.clientY - r.top);
  }
  private toWorld(cx: number, cy: number) {
    const r = this.canvasRef()!.nativeElement.getBoundingClientRect();
    const v = this.def().view;
    return { x: (cx - r.left - v.x) / v.zoom, y: (cy - r.top - v.y) / v.zoom };
  }
  protected bgDown(ev: PointerEvent) {
    if (ev.button !== 0) return;
    this.canvasRef()?.nativeElement.focus();
    if (ev.shiftKey) {
      // Mayús + arrastrar en el fondo: rectángulo de selección (suma a lo ya seleccionado).
      const w = this.toWorld(ev.clientX, ev.clientY);
      this.drag = { kind: 'rect', x0: w.x, y0: w.y, base: this.idsSel() };
      this.rect.set({ x1: w.x, y1: w.y, x2: w.x, y2: w.y });
      this.selConn.set(null);
      return;
    }
    const v = this.def().view;
    this.drag = { kind: 'pan', sx: ev.clientX, sy: ev.clientY, vx: v.x, vy: v.y };
    this.selected.set(null);
    this.grupo.set([]);
    this.selConn.set(null);
  }
  protected nodeDown(ev: PointerEvent, n: FlowNode) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    this.canvasRef()?.nativeElement.focus({ preventScroll: true });
    const actuales = this.idsSel();
    if (ev.shiftKey) {
      // Mayús + clic: añade o quita el bloque de la selección.
      this.seleccionar(actuales.includes(n.id) ? actuales.filter((i) => i !== n.id) : [...actuales, n.id]);
      return;
    }
    // Un bloque que ya está en un grupo conserva el grupo: arrastrarlo mueve todos.
    if (!(actuales.length > 1 && actuales.includes(n.id))) this.seleccionar([n.id]);
    this.selConn.set(null);
    const w = this.toWorld(ev.clientX, ev.clientY);
    const mover = this.idsSel();
    const cur = this.def();
    this.drag = {
      kind: 'node', id: n.id, wx: w.x, wy: w.y, moved: false, pre: cur, ids: mover,
      ini: new Map(cur.nodes.filter((x) => mover.includes(x.id)).map((x) => [x.id, { x: x.x, y: x.y }] as [string, { x: number; y: number }])),
    };
  }
  protected portDown(ev: PointerEvent, n: FlowNode, out: string) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    ev.preventDefault();
    this.grupo.set([]);
    this.selected.set(n.id);
    this.drag = { kind: 'link', from: n.id, out };
    const p = outPortPos(n, out);
    this.linkLine.set({ x1: p.x, y1: p.y, x2: p.x, y2: p.y });
  }
  protected connClick(ev: Event, id: string) {
    ev.stopPropagation();
    this.selConn.set(id);
    this.selected.set(null);
    this.grupo.set([]);
    this.canvasRef()?.nativeElement.focus();
  }
  @HostListener('window:pointermove', ['$event'])
  protected onMove(ev: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    if (d.kind === 'pan') {
      const v = this.def().view;
      this.setView({ ...v, x: d.vx + ev.clientX - d.sx, y: d.vy + ev.clientY - d.sy });
    } else if (d.kind === 'node') {
      const w = this.toWorld(ev.clientX, ev.clientY);
      const dx = w.x - d.wx, dy = w.y - d.wy;
      if (!d.moved && Math.round(dx) === 0 && Math.round(dy) === 0) return;
      d.moved = true;
      const cur = this.def();
      this.def.set({ ...cur, nodes: cur.nodes.map((n) => { const o = d.ini.get(n.id); return o ? { ...n, x: Math.round(o.x + dx), y: Math.round(o.y + dy) } : n; }) });
    } else if (d.kind === 'rect') {
      const w = this.toWorld(ev.clientX, ev.clientY);
      const r = { x1: d.x0, y1: d.y0, x2: w.x, y2: w.y };
      this.rect.set(r);
      const dentro = nodosEnRect(this.def().nodes, (n) => ({ w: nodeWidth(n), h: nodeHeight(n) }), r);
      this.seleccionar([...new Set([...d.base, ...dentro])]);
    } else if (d.kind === 'mini') {
      this.miniMover(ev, d.m);
    } else {
      const w = this.toWorld(ev.clientX, ev.clientY);
      const l = this.linkLine();
      if (l) this.linkLine.set({ ...l, x2: w.x, y2: w.y });
    }
  }
  @HostListener('window:pointerup', ['$event'])
  protected onUp(ev: PointerEvent) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.kind === 'node' && d.moved) {
      // Arrastrar uno o varios nodos es un solo paso para deshacer.
      if (claveContenido(d.pre) !== claveContenido(this.def())) {
        this.hist.registrar(d.pre);
        this.dirty.set(true);
        this.syncHist();
      }
    }
    if (d.kind === 'pan') this.dirty.set(this.dirty());
    if (d.kind === 'rect') this.rect.set(null);
    if (d.kind === 'mini') this.miniCongelado.set(null);
    if (d.kind === 'link') {
      this.linkLine.set(null);
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-in]') as HTMLElement | null;
      const to = el?.getAttribute('data-in');
      if (to && to !== d.from) this.connect(d.from, d.out, to);
    }
  }
  private connect(from: string, out: string, to: string) {
    const cur = this.def();
    // Una salida lleva a un solo paso: la nueva conexion reemplaza la anterior de ese puerto.
    const c: FlowConn = { id: uid('c'), from, out, to };
    this.touch({ ...cur, connections: [...cur.connections.filter((x) => !(x.from === from && x.out === out)), c] });
  }

  // ---------- paleta con arrastre ----------
  protected paletteDrag(ev: DragEvent, t: NodeType) { ev.dataTransfer?.setData('text/plain', t); }
  protected canvasDragOver(ev: DragEvent) { ev.preventDefault(); }
  protected canvasDrop(ev: DragEvent) {
    ev.preventDefault();
    const raw = ev.dataTransfer?.getData('text/plain') ?? '';
    const w = this.toWorld(ev.clientX, ev.clientY);
    if (raw.startsWith('conexion:')) {
      const c = this.conexiones().find((x) => x.id === raw.slice('conexion:'.length));
      if (c) this.addConexion(c, { x: w.x - NODE_W / 2, y: w.y - 20 });
      return;
    }
    const t = raw as NodeType;
    if (!t || !NODE_SPECS[t]) return;
    this.addNode(t, { x: w.x - NODE_W / 2, y: w.y - 20 });
  }

  // ---------- guardar ----------
  async save() {
    const a = this.agent();
    if (!a) return;
    this.saving.set(true);
    this.notice.set(null);
    try {
      const estado = this.errors().length ? 'BORRADOR' : 'LISTO';
      const d = this.def();
      const r = await this.api.put<{ data: { version: number; estado: string } }>(`/admin/desarrollo/flujos/${a.id}`, {
        nombre: this.nombre().trim() || `Flujo de ${a.name}`,
        definicion: { nodes: d.nodes, connections: d.connections, view: d.view },
        estado,
        // Versión que se cargó: si otra persona guardó entre tanto, el servidor responde 409 y no sobrescribe.
        baseVersion: this.version(),
      });
      this.version.set(r.data.version);
      this.savedKey = claveContenido(d);
      this.nombreGuardado = this.nombre();
      this.dirty.set(false);
      this.conflicto.set(false);
      this.notice.set({ ok: true, text: `Guardado (versión ${r.data.version}). Estado: ${estado === 'LISTO' ? 'Listo' : 'Borrador, hay errores por corregir'}.` });
      if (this.historialAbierto()) void this.cargarHistorial();
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (status === 409) this.conflicto.set(true);
      this.notice.set({ ok: false, text: msgOf(e, 'No se pudo guardar.') });
    } finally {
      this.saving.set(false);
    }
  }
  // ---------- conflicto de edición e historial de versiones ----------
  /** El último guardado chocó con otro (409): se ofrece recargar o guardar una copia. */
  protected readonly conflicto = signal(false);
  protected readonly historialAbierto = signal(false);
  protected readonly historial = signal<VersionResumen[]>([]);
  protected readonly historialCarga = signal(false);
  protected readonly tipoVersion = TIPO_VERSION;

  /** Descarta lo local y trae la versión del servidor (tras confirmar si hay cambios). */
  protected async recargarServidor() {
    if (this.dirty() && !(await this.dlg().ask({ title: 'Recargar el flujo', message: 'Se descartan tus cambios sin guardar y se carga la última versión guardada.', detail: 'Si quieres conservarlos, primero descarga una copia como plantilla.', confirmLabel: 'Recargar y descartar', danger: true }))) return;
    this.dirty.set(false);
    this.conflicto.set(false);
    await this.load();
  }

  protected async toggleHistorial() {
    this.historialAbierto.set(!this.historialAbierto());
    if (this.historialAbierto()) await this.cargarHistorial();
  }

  protected async cargarHistorial() {
    const a = this.agent();
    if (!a) return;
    this.historialCarga.set(true);
    try {
      const r = await this.api.get<{ data: VersionResumen[] }>(`/admin/desarrollo/flujos/${a.id}/versiones`);
      this.historial.set(r.data);
    } catch (e) {
      this.notice.set({ ok: false, text: msgOf(e, 'No se pudo cargar el historial.') });
    } finally {
      this.historialCarga.set(false);
    }
  }

  /** Restaura una versión como borrador (el servidor guarda antes una copia del borrador actual). */
  protected async restaurarVersion(v: VersionResumen) {
    const a = this.agent();
    if (!a) return;
    const ok = await this.dlg().ask({
      title: `Restaurar la versión ${v.numero}`,
      message: `El borrador pasa a ser la versión ${v.numero} (${TIPO_VERSION[v.tipo] ?? v.tipo}, ${v.nodos} nodos).`,
      detail: `Antes se guarda una copia del borrador actual en el historial. La versión publicada y las habilidades no cambian.${this.dirty() ? ' Tus cambios sin guardar se descartan.' : ''}`,
      confirmLabel: 'Restaurar como borrador',
    });
    if (!ok) return;
    try {
      await this.api.post(`/admin/desarrollo/flujos/${a.id}/versiones/${v.numero}/restaurar`, {});
      this.dirty.set(false);
      this.conflicto.set(false);
      await this.load();
      await this.cargarHistorial();
      this.notice.set({ ok: true, text: `Versión ${v.numero} restaurada como borrador. Revísala y guarda o publica cuando esté lista.` });
    } catch (e) {
      this.notice.set({ ok: false, text: msgOf(e, 'No se pudo restaurar la versión.') });
    }
  }

  /** «Comparar con la actual»: diferencias entre una versión del historial y el flujo que está en el editor. */
  protected readonly cmp = signal<{ numero: number; tipo: string; diff: FlowDiff } | null>(null);
  protected readonly cmpCarga = signal<number | null>(null);
  protected async compararVersion(v: VersionResumen) {
    const a = this.agent();
    if (!a) return;
    this.cmpCarga.set(v.numero);
    try {
      const r = await this.api.get<{ data: { definicion: FlowDef } }>(`/admin/desarrollo/flujos/${a.id}/versiones/${v.numero}`);
      this.cmp.set({ numero: v.numero, tipo: TIPO_VERSION[v.tipo] ?? v.tipo, diff: diffFlujos(r.data.definicion, this.def()) });
    } catch (e) {
      this.notice.set({ ok: false, text: msgOf(e, 'No se pudo cargar la versión para comparar.') });
    } finally {
      this.cmpCarga.set(null);
    }
  }

  protected fechaCorta(d: string) {
    return new Date(d).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' });
  }

  /** Enlace de salida: con cambios sin guardar se cancela la navegación y se pregunta con el diálogo del portal. */
  protected back(ev: Event) {
    if (!this.dirty()) return;
    ev.preventDefault();
    void this.goBack();
  }
  private readonly dlg = viewChild.required(ConfirmDialog);
  /** Lo usa el canDeactivate de la ruta: cualquier salida (menú lateral, atrás) con cambios sin guardar pregunta. */
  async puedeSalir(): Promise<boolean> {
    if (!this.dirty()) return true;
    const ok = await this.salirSinGuardar();
    if (ok) this.dirty.set(false);
    return ok;
  }
  private salirSinGuardar() {
    return this.dlg().ask({
      title: 'Cambios sin guardar', message: 'Hay cambios sin guardar en el flujo.',
      detail: 'Si sales ahora se pierden. Guarda primero para conservarlos.', confirmLabel: 'Salir sin guardar', danger: true,
    });
  }
  @HostListener('window:beforeunload', ['$event'])
  protected beforeUnload(ev: BeforeUnloadEvent) { if (this.dirty()) ev.preventDefault(); }
  protected async goBack() {
    if (this.dirty() && !(await this.salirSinGuardar())) return;
    this.dirty.set(false);
    void this.router.navigate(['/desarrollo']);
  }

  // ---------- Probar flujo (simulado, no envia nada) ----------
  /** Agente que solo es de AgentCore: «Probar» es un chat directo con el agente, no un flujo de WhatsApp. */
  protected readonly soloAgente = computed(() => esSoloAgente(this.def()));
  protected readonly directo = signal(false);

  private startDirecto() {
    this.sim = null;
    this.testing.set(true);
    this.directo.set(true);
    this.answer.set('');
    this.agentSession = null;
    this.pensando.set(false);
    this.waiting.set(null);
    const nodo = this.def().nodes.find((n) => n.type === 'agente_ia');
    const falta = !nodo || !(this.conexionDe(nodo) || esArnReal(String(nodo.data['harnessArn'] ?? '')));
    this.chat.set([{ from: 'sys', text: falta
      ? 'Falta el agente: abre el bloque «Agente de AgentCore» y escribe su ARN, o arrastra una conexión de AgentCore.'
      : 'Conversación directa con el agente de AgentCore. Escribe tu mensaje.' }]);
  }

  private async enviarDirecto(text: string) {
    const nodo = this.def().nodes.find((n) => n.type === 'agente_ia');
    const conexionId = nodo ? this.conexionDe(nodo) : '';
    const arn = String(nodo?.data['harnessArn'] ?? '');
    if (!nodo || !(conexionId || esArnReal(arn))) { this.chat.update((c) => [...c, { from: 'sys', text: 'Falta el ARN del agente en el bloque «Agente de AgentCore».' }]); return; }
    const awsConexionId = String(nodo.data['awsConexionId'] ?? '');
    const qualifier = String(nodo.data['qualifier'] ?? '');
    this.chat.update((c) => [...c, { from: 'user', text }]);
    this.pensando.set(true);
    try {
      const r = await this.api.post<{ data: { text: string; sessionId: string } }>('/admin/desarrollo/agentcore/probar', {
        ...(conexionId ? { conexionId } : { arn, ...(qualifier ? { qualifier } : {}) }), ...(awsConexionId ? { awsConexionId } : {}),
        ...(this.agentSession ? { sessionId: this.agentSession } : {}), message: text.slice(0, 4000),
      });
      this.agentSession = r.data.sessionId;
      this.chat.update((c) => [...c, { from: 'bot', text: r.data.text }]);
    } catch (e) {
      this.chat.update((c) => [...c, { from: 'sys', text: msgOf(e, 'No hubo respuesta del agente.') }]);
    } finally {
      this.pensando.set(false);
    }
  }

  protected startTest() {
    if (this.soloAgente()) { this.startDirecto(); return; }
    this.directo.set(false);
    const contexto = this.contextoPrueba();
    const vars = varsDePrueba(this.simVars(), contexto);
    this.testing.set(true);
    this.answer.set('');
    this.agentSession = null;
    this.pensando.set(false);
    this.pasos = [];
    this.usoAgenteReal = false;
    this.casoMsg.set(null);
    // Se anota antes de crear el simulador: el constructor consume la marca de reactivación.
    this.opcionesInicio = {
      servicio: this.simServicio(), autorizado: this.simAutorizado(), vars: this.simVars(),
      ...(contexto ? { contexto } : {}), verificado: this.memoria.autenticado, reactivada: !!this.memoria.reactivable, intentosOtp: this.memoria.intentosOtp,
    };
    this.sim = new FlowSim(this.def(), { vars, servicio: this.simServicio(), autorizado: this.simAutorizado(), memoria: this.memoria, subflujos: this.subflujos() });
    this.sim.setAgenteReal(this.agenteReal());
    this.sim.start();
    this.sync();
  }
  // ---------- Detalle técnico (ventana emergente) ----------
  protected readonly tecOpen = signal(false);
  protected readonly copiado = signal('');
  /** Datos técnicos que se derivan del agente y del flujo actual: conexión a Meta y otros canales, agentes de IA, variables y API. */
  protected readonly tecnico = computed(() => {
    const a = this.agent();
    const nodes = this.def().nodes;
    const origin = typeof location !== 'undefined' ? location.origin : '';
    const entrada = nodes.find((n) => n.type === 'webhook');
    const rutaEntrada = String(entrada?.data['path'] ?? '');
    const code = a?.code ?? '';
    // Valeri y Paula ya tienen su webhook activo en el servidor; los demás usan la ruta de la Entrada (aún no publicada).
    const webhookActivo = code === 'valeri' ? '/webhook' : code === 'paula' ? '/paula/webhook' : '';
    const canales = nodes.filter((n) => n.type === 'meta' || n.type === 'canal').map((n) => {
      const tipo = n.type === 'meta' ? 'whatsapp' : String(n.data['canalTipo'] || 'whatsapp');
      const label = CANAL_TIPOS.find((c) => c.value === tipo)?.label ?? tipo;
      const datos: { k: string; v: string }[] = [];
      const add = (k: string, key: string) => { const v = String(n.data[key] ?? '').trim(); if (v) datos.push({ k, v }); };
      if (tipo === 'whatsapp') { add('Nombre del número', 'nombreNumero'); add('Phone Number ID', 'phoneNumberId'); add('WABA ID', 'wabaId'); add('Variable del token de acceso', 'tokenVar'); }
      if (tipo === 'telegram') { add('Bot', 'botNombre'); add('Variable del token', 'telegramTokenVar'); }
      if (tipo === 'teams') { add('App ID', 'appId'); add('Variable del secreto', 'teamsSecretVar'); }
      if (tipo === 'web') { add('Ruta', 'ruta'); add('Variable de la clave', 'claveVar'); }
      return { id: n.id, nombre: nodeTitle(n), tipo, label, datos, conexion: this.vinculo(n) };
    });
    const agentes = nodes.filter((n) => n.type === 'agente_ia').map((n) => ({
      id: n.id, nombre: nodeTitle(n), conexion: this.vinculo(n),
      arn: String(n.data['harnessArn'] ?? ''), qualifier: String(n.data['qualifier'] ?? '') || 'DEFAULT',
      real: esArnReal(String(n.data['harnessArn'] ?? '')),
    }));
    const secretos = new Set<string>();
    for (const n of nodes) for (const f of NODE_SPECS[n.type]?.fields ?? []) {
      if (f.kind === 'secretVar') { const v = String(n.data[f.key] ?? '').trim(); if (v) secretos.add(v); }
    }
    const habilidades = extraerCapacidades(this.def()).map((c) => ({ codigo: c.codigo, nombre: c.nombre, existe: this.skills().includes(c.codigo) }));
    // Canal WhatsApp vinculado a una conexión: webhook genérico del portal (activo), en lugar de la ruta de la Entrada.
    const canalConexion = webhookActivo ? '' : (nodes
      .filter((n) => n.type === 'meta' || n.type === 'canal')
      .map((n) => /^CONEXION:([A-Za-z0-9_-]+)$/.exec(String(n.data['tokenVar'] ?? '').trim())?.[1] ?? '')
      .find(Boolean) ?? '');
    const webhookCanal = canalConexion ? `/api/v1/canal/whatsapp/${canalConexion}/webhook` : '';
    return {
      agente: a, version: this.version(), publicada: this.publicada(), origin,
      callback: webhookActivo ? origin + webhookActivo : webhookCanal ? origin + webhookCanal : rutaEntrada ? origin + rutaEntrada : '',
      callbackActivo: !!webhookActivo || !!webhookCanal,
      canalConexion,
      verifyVar: String(entrada?.data['verifyTokenVar'] ?? '') || 'META_VERIFY_TOKEN',
      canales, agentes, secretos: [...secretos], habilidades,
      api: a ? [
        { m: 'GET', p: `/api/v1/admin/desarrollo/flujos/${a.id}`, d: 'Leer este flujo' },
        { m: 'POST', p: `/api/v1/admin/desarrollo/flujos/${a.id}/publicar`, d: 'Publicar (crea las habilidades)' },
        { m: 'POST', p: '/api/v1/admin/conversations/search', d: `Conversaciones del agente · body {"agentId":"${a.ref}"}` },
        { m: 'POST', p: '/api/v1/admin/desarrollo/agentcore/probar', d: 'Probar un agente de AgentCore' },
      ] : [],
    };
  });
  /** «CON-0001 · Nombre» si el nodo está vinculado a una conexión; '' si no. */
  protected vinculo(n: FlowNode): string {
    const partes: string[] = [];
    if (this.conexionDe(n)) partes.push(`${n.data['conexionRef'] ?? ''} · ${n.data['conexionNombre'] ?? ''}`.trim());
    if (n.data['awsConexionId']) partes.push(String(n.data['credencialAws'] || n.data['awsConexionRef'] || ''));
    return partes.join(' + ');
  }
  /** ¿El nodo tiene algún vínculo (conexión propia o credencial AWS)? */
  protected vinculado(n: FlowNode): boolean { return !!this.conexionDe(n) || !!n.data['awsConexionId']; }
  protected async copiar(texto: string) {
    try { await navigator.clipboard.writeText(texto); this.copiado.set(texto); setTimeout(() => this.copiado.set(''), 1500); }
    catch { this.copiado.set(''); }
  }

  /** Token de verificación de la conexión del canal (solo administradores de Conexiones; el backend lo audita). */
  protected readonly tokenMeta = signal<{ ref: string; valor: string; error: string; cargando: boolean }>({ ref: '', valor: '', error: '', cargando: false });
  protected async verTokenMeta(ref: string) {
    this.tokenMeta.set({ ref, valor: '', error: '', cargando: true });
    try {
      const r = await this.api.get<{ data: { verifyToken: string } }>(`/admin/conexiones/webhook/${encodeURIComponent(ref)}`);
      this.tokenMeta.set({ ref, valor: r.data.verifyToken, error: r.data.verifyToken ? '' : 'La conexión no tiene token de verificación guardado. Agréguelo en Conexiones.', cargando: false });
    } catch {
      this.tokenMeta.set({ ref, valor: '', error: 'No se pudo leer el token. Solo los administradores de Conexiones pueden verlo.', cargando: false });
    }
  }

  protected closeTest() { this.directo.set(false); this.testing.set(false); this.chatFull.set(false); this.activeId.set(null); this.waiting.set(null); this.sim = null; this.pensando.set(false); this.agentSession = null; }
  /** Chat de prueba a pantalla completa (estilo ChatGPT). Esc vuelve a la ventana pequeña. */
  protected readonly chatFull = signal(false);
  protected toggleChatFull() { this.chatFull.update((v) => !v); }
  @HostListener('window:keydown.escape')
  protected escChat() { if (this.chatFull()) this.chatFull.set(false); }
  protected setAgenteReal(v: boolean) { this.agenteReal.set(v); this.sim?.setAgenteReal(v); }

  /** Envía el mensaje al agente real y muestra su respuesta (o un error legible). */
  private async consultarAgente(p: AgentePendiente) {
    const s = this.sim;
    this.pensando.set(true);
    try {
      // Nodo vinculado: el servidor usa el ARN/qualifier de la conexión (y valida el acceso).
      const nodo = this.def().nodes.find((n) => n.id === p.nodeId);
      const conexionId = nodo ? this.conexionDe(nodo) : '';
      const awsConexionId = String(nodo?.data['awsConexionId'] ?? '');
      const r = await this.api.post<{ data: { text: string; sessionId: string; latencyMs: number } }>('/admin/desarrollo/agentcore/probar', {
        ...(conexionId ? { conexionId } : { arn: p.arn, ...(p.qualifier ? { qualifier: p.qualifier } : {}) }), ...(awsConexionId ? { awsConexionId } : {}), ...(this.agentSession ? { sessionId: this.agentSession } : {}), message: p.texto.slice(0, 4000),
      });
      if (this.sim !== s) return; // se cerró o reinició la prueba mientras se esperaba
      this.agentSession = r.data.sessionId;
      s?.agenteResponde(r.data.text);
    } catch (e) {
      if (this.sim !== s) return;
      s?.agenteFalla(msgOf(e, 'No hubo respuesta del servidor.'));
    } finally {
      if (this.sim === s) { this.pensando.set(false); this.sync(); }
    }
  }
  /** Olvida la verificación y los intentos de código (como un número nuevo). */
  protected olvidarMemoria() { this.memoria = nuevaMemoria(); this.startTest(); }
  protected memoriaTxt() {
    const t = [this.memoria.autenticado ? 'Número ya verificado (recordado)' : '', this.memoria.reactivable ? 'Conversación cerrada por inactividad: al reiniciar se reactiva (≤ 24 h)' : ''];
    return t.filter(Boolean).join(' · ');
  }
  private sync() {
    const s = this.sim;
    if (!s) return;
    this.chat.set(s.msgs.map((m) => ({ ...m })));
    this.waiting.set(s.waiting ? { ...s.waiting } : null);
    if (s.waiting?.kind !== 'agente') this.agentSession = null; // al salir del agente, la próxima vez es una conversación nueva
    this.activeId.set(s.activeId);
    this.canIdle.set(s.puedeInactividad());
  }
  protected waitNode() {
    const w = this.waiting();
    if (!w) return null;
    // Dentro de un subflujo el nodo que espera es de la plantilla, no del lienzo.
    const s = this.sim?.nodoEspera();
    return (s && s.id === w.nodeId ? s : null) ?? this.def().nodes.find((n) => n.id === w.nodeId) ?? null;
  }
  protected visibleOptions(n: FlowNode) { return this.sim ? this.sim.opcionesVisibles(n) : this.options(n); }
  protected pickOption(optId: string) { if (this.sim) this.pasos.push({ t: 'opcion', id: optId }); this.sim?.pickOption(optId); this.sync(); }
  protected sendAnswer() {
    const text = this.answer().trim();
    if (!text || this.pensando()) return;
    this.answer.set('');
    if (this.directo()) { void this.enviarDirecto(text); return; }
    if (this.sim) this.pasos.push({ t: 'texto', v: text });
    this.sim?.answer(text);
    const p = this.sim?.pendienteAgente ?? null;
    this.sync();
    if (p) { this.usoAgenteReal = true; void this.consultarAgente(p); }
  }
  protected quickAnswer(text: string) { this.answer.set(text); this.sendAnswer(); }
  protected expirarOtp() { if (this.sim) this.pasos.push({ t: 'otp_vencido' }); this.sim?.expirarOtp(); this.sync(); }
  protected elegirFecha() { if (this.sim) this.pasos.push({ t: 'fecha' }); this.sim?.elegirFecha(); this.sync(); }
  protected asesorTermina() { if (this.sim) this.pasos.push({ t: 'asesor_fin' }); this.sim?.asesorTermina(); this.sync(); }
  protected inactividad() { if (this.sim) this.pasos.push({ t: 'inactividad' }); this.sim?.inactividad(); this.sync(); }

  // ---------- Casos de prueba guardados ----------
  private contextoPrueba() {
    const empresa = this.simEmpresa();
    const usuario = this.simUsuario().trim().slice(0, 80);
    const rol = this.simRol().trim().slice(0, 60);
    if (!empresa && !usuario && !rol) return undefined;
    return { ...(empresa ? { empresa, empresaNombre: this.empresas().find((e) => e.code === empresa)?.name ?? empresa } : {}), ...(usuario ? { usuario } : {}), ...(rol ? { rol } : {}) };
  }
  protected puedeGuardarCaso() { return !!this.sim && !this.directo() && this.pasos.length > 0 && !this.usoAgenteReal; }
  protected motivoNoGuardar() {
    if (this.usoAgenteReal) return 'Esta prueba usó la respuesta real del agente: no es repetible. Apaga «Respuesta real» para grabar casos.';
    if (!this.pasos.length) return 'Conversa con el flujo (elige opciones o escribe) y luego guarda la prueba como caso.';
    return '';
  }
  /** Guarda la prueba en curso como caso (queda en el flujo; hace falta Guardar para que persista). */
  protected guardarCaso() {
    const s = this.sim;
    if (!s || !this.opcionesInicio || !this.puedeGuardarCaso()) return;
    if (this.casos().length >= MAX_CASOS) { this.casoMsg.set({ ok: false, text: `Máximo ${MAX_CASOS} casos por flujo: borra alguno.` }); return; }
    const nombre = this.casoNombre().trim() || `Caso ${this.casos().length + 1}`;
    const caso = nuevoCaso(nombre, this.opcionesInicio, this.pasos, s.msgs);
    this.touch({ ...this.def(), casos: [...this.casos(), caso] as unknown as Array<Record<string, unknown>> });
    this.casoNombre.set('');
    this.resultados.update((r) => ({ ...r, [caso.id]: { ok: true, obtenido: caso.esperado, diferencia: null, pasoFallido: null } }));
    this.casoMsg.set({ ok: true, text: `Caso «${caso.nombre}» guardado en el flujo. Pulsa Guardar para conservarlo.` });
  }
  protected ejecutarUno(c: CasoPrueba) {
    this.resultados.update((r) => ({ ...r, [c.id]: ejecutarCaso(this.def(), c, this.subflujos()) }));
  }
  protected ejecutarTodos() {
    const r: Record<string, ResultadoCaso> = {};
    for (const c of this.casos()) r[c.id] = ejecutarCaso(this.def(), c, this.subflujos());
    this.resultados.set(r);
    const mal = Object.values(r).filter((x) => !x.ok).length;
    this.casoMsg.set(mal ? { ok: false, text: `${mal} de ${this.casos().length} casos ya no responden igual.` } : { ok: true, text: `Los ${this.casos().length} casos responden igual.` });
  }
  protected async borrarCaso(c: CasoPrueba) {
    if (!(await this.dlg().ask({ title: 'Borrar caso de prueba', message: `Se borra el caso «${c.nombre}» del flujo.`, confirmLabel: 'Borrar', danger: true }))) return;
    this.touch({ ...this.def(), casos: this.casos().filter((x) => x.id !== c.id) as unknown as Array<Record<string, unknown>> });
    this.resultados.update((r) => { const n = { ...r }; delete n[c.id]; return n; });
  }
  /** Actualiza lo esperado con lo que responde hoy el flujo (cuando el cambio fue intencional). */
  protected aceptarCaso(c: CasoPrueba) {
    const r = ejecutarCaso(this.def(), c, this.subflujos());
    if (r.pasoFallido) return;
    this.touch({ ...this.def(), casos: this.casos().map((x) => (x.id === c.id ? { ...x, esperado: r.obtenido } : x)) as unknown as Array<Record<string, unknown>> });
    this.resultados.update((m) => ({ ...m, [c.id]: { ...r, ok: true, diferencia: null } }));
  }
  protected contextoTxt(c: CasoPrueba) {
    const x = c.opciones.contexto;
    const partes = [x?.empresaNombre, x?.usuario, x?.rol ? `rol ${x.rol}` : '', c.opciones.autorizado ? 'número autorizado' : '',
      c.opciones.servicio !== 'ok' ? (c.opciones.servicio === 'error' ? 'servicios con error' : 'servicios sin datos') : ''];
    return partes.filter(Boolean).join(' · ') || 'Sin contexto';
  }
}

function curve(x1: number, y1: number, x2: number, y2: number) {
  // Hacia adelante: la curva se suaviza con la distancia. Hacia atrás (vuelve a un paso anterior): arco corto
  // para no dibujar un bucle gigante.
  const dx = x2 >= x1 ? Math.min(260, Math.max(50, (x2 - x1) / 2)) : 90;
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}
export { curve };
