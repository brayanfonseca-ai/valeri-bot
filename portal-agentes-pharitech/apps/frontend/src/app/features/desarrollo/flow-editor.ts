import { Component, ElementRef, HostListener, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { Icon } from '../../shared/icon';
import { msgOf } from './desarrollo';
import {
  FlowConn, FlowDef, FlowNode, FieldDef, HEAD_H, MAX_NODOS, MAX_OPCIONES_MENU, NODE_SPECS, NODE_W, NOTE_COLORS, NodeType, PALETTE_GROUPS,
  inPortPos, newNode, nodeHeight, nodeTitle, nodeWidth, outPortPos, outputsOf, sampleFlow, uid, validate,
} from './flow-model';
import { CODIGO_OTP_SIMULADO, FlowSim, SimMemoria, SimResultado, SimWait, nuevaMemoria } from './flow-sim';

interface ChatMsg { from: 'bot' | 'user' | 'sys'; text: string; }
type Drag =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'node'; id: string; ox: number; oy: number; moved: boolean }
  | { kind: 'link'; from: string; out: string };

/** Pantalla 2 del estudio: lienzo de nodos + paleta + configuracion + prueba simulada (solo en el navegador). */
@Component({
  selector: 'ph-flow-editor',
  imports: [FormsModule, Icon],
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
  protected readonly skills = signal<string[]>([]);
  protected readonly linkLine = signal<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  protected readonly showIssues = signal(true);

  protected readonly issues = computed(() => validate(this.def()));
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

  // ----- simulacion (lógica en flow-sim.ts) -----
  protected readonly testing = signal(false);
  protected readonly chat = signal<ChatMsg[]>([]);
  protected readonly waiting = signal<SimWait | null>(null);
  protected readonly activeId = signal<string | null>(null);
  protected readonly answer = signal('');
  protected readonly simServicio = signal<SimResultado>('ok');
  protected readonly simAutorizado = signal(false);
  protected readonly simVars = signal('');
  protected readonly canIdle = signal(false);
  protected readonly otpHint = CODIGO_OTP_SIMULADO;
  private sim: FlowSim | null = null;
  private memoria: SimMemoria = nuevaMemoria();

  ngOnInit() { void this.load(); }

  private async load() {
    const id = this.route.snapshot.paramMap.get('agentId') ?? '';
    try {
      const r = await this.api.get<{ data: { agent: { id: string; ref: string; code: string; name: string }; flow: { nombre: string; definicion: FlowDef; version: number } | null } }>(`/admin/desarrollo/flujos/${id}`);
      this.agent.set(r.data.agent);
      if (r.data.flow?.definicion?.nodes) {
        const d = r.data.flow.definicion;
        this.def.set({ nodes: d.nodes, connections: d.connections ?? [], view: d.view ?? { x: 30, y: 20, zoom: 0.8 } });
        this.nombre.set(r.data.flow.nombre);
        this.version.set(r.data.flow.version);
      } else {
        this.def.set(sampleFlow(r.data.agent.code, r.data.agent.name));
        this.nombre.set(`Flujo de ${r.data.agent.name}`);
        this.dirty.set(true);
      }
      void this.loadSkills(id);
    } catch (e) {
      this.error.set(msgOf(e, 'No se pudo abrir el agente.'));
    } finally {
      this.loading.set(false);
    }
  }

  /** Habilidades del agente (si el usuario puede verlas). Si falla, el campo queda como texto libre. */
  private async loadSkills(id: string) {
    try {
      const r = await this.api.get<{ data: { skills?: Array<{ code?: string; skill?: { code?: string } }> } }>(`/admin/agents/${id}`);
      const codes = (r.data.skills ?? []).map((s) => s.code ?? s.skill?.code ?? '').filter(Boolean);
      this.skills.set([...new Set(codes)]);
    } catch { this.skills.set([]); }
  }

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
    if (n.type === 'condicion') return `${this.val(n, 'campo')} ${this.val(n, 'operador')} ${this.val(n, 'valor')}`.trim();
    if (n.type === 'otp') return `${this.val(n, 'digitos') || 6} dígitos · vence ${this.val(n, 'vencimientoMin')} min · ${this.val(n, 'maxIntentos')} intentos`;
    if (n.type === 'servicio') return this.val(n, 'servicio') ? `${this.val(n, 'servicio')} → ${this.val(n, 'variableSalida')}` : 'Sin configurar';
    if (n.type === 'temporizador') return `${this.val(n, 'minutos')} min sin escribir`;
    if (n.type === 'fecha') return this.val(n, 'variable') ? `Calendario → ${this.val(n, 'variable')}` : 'Sin configurar';
    const f = spec.fields.find((x) => x.kind !== 'secretVar') ?? spec.fields[0];
    return this.val(n, f.key) || 'Sin configurar';
  }
  protected isEmptyReq(n: FlowNode, f: FieldDef) { return !!f.required && !this.val(n, f.key).trim(); }
  protected nodeHasError(id: string) { return this.errors().some((i) => i.nodeId === id); }
  protected fecha() { return this.version() ? `v${this.version()}` : 'sin guardar'; }

  // ---------- edicion ----------
  private touch(next: FlowDef) { this.def.set(next); this.dirty.set(true); this.notice.set(null); }
  protected setField(id: string, key: string, v: string) {
    const d = this.def();
    this.touch({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, [key]: v } as FlowNode['data'] } : n)) });
  }
  protected setOption(id: string, optId: string, title: string) {
    const d = this.def();
    this.touch({
      ...d,
      nodes: d.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, options: this.options(n).map((o) => (o.id === optId ? { ...o, title } : o)) } as FlowNode['data'] } : n)),
    });
  }
  /** Cambia la descripción o la marca «solo números autorizados» de una opción. */
  protected setOptionExtra(id: string, optId: string, patch: { desc?: string; restringida?: boolean }) {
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
    this.touch({ ...d, nodes: d.nodes.map((x) => (x.id === id ? { ...x, data: { ...x.data, options: [...ops, { id: 'op' + k, title: `Opción ${ops.length + 1}` }] } as FlowNode['data'] } : x)) });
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
    this.selected.set(n.id);
    this.selConn.set(null);
  }
  protected deleteNode(id: string) {
    const d = this.def();
    this.touch({ ...d, nodes: d.nodes.filter((n) => n.id !== id), connections: d.connections.filter((c) => c.from !== id && c.to !== id) });
    if (this.selected() === id) this.selected.set(null);
  }
  protected deleteConn(id: string) {
    const d = this.def();
    this.touch({ ...d, connections: d.connections.filter((c) => c.id !== id) });
    this.selConn.set(null);
  }
  protected deleteSelection() {
    if (this.selConn()) this.deleteConn(this.selConn()!);
    else if (this.selected()) this.deleteNode(this.selected()!);
  }
  protected onCanvasKey(ev: KeyboardEvent) {
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); this.deleteSelection(); }
  }
  protected focusIssue(nodeId?: string) {
    if (!nodeId) return;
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
    const v = this.def().view;
    this.drag = { kind: 'pan', sx: ev.clientX, sy: ev.clientY, vx: v.x, vy: v.y };
    this.selected.set(null);
    this.selConn.set(null);
    this.canvasRef()?.nativeElement.focus();
  }
  protected nodeDown(ev: PointerEvent, n: FlowNode) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    this.selected.set(n.id);
    this.selConn.set(null);
    const w = this.toWorld(ev.clientX, ev.clientY);
    this.drag = { kind: 'node', id: n.id, ox: w.x - n.x, oy: w.y - n.y, moved: false };
  }
  protected portDown(ev: PointerEvent, n: FlowNode, out: string) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    ev.preventDefault();
    this.selected.set(n.id);
    this.drag = { kind: 'link', from: n.id, out };
    const p = outPortPos(n, out);
    this.linkLine.set({ x1: p.x, y1: p.y, x2: p.x, y2: p.y });
  }
  protected connClick(ev: Event, id: string) {
    ev.stopPropagation();
    this.selConn.set(id);
    this.selected.set(null);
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
      d.moved = true;
      const cur = this.def();
      this.def.set({ ...cur, nodes: cur.nodes.map((n) => (n.id === d.id ? { ...n, x: Math.round(w.x - d.ox), y: Math.round(w.y - d.oy) } : n)) });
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
    if (d.kind === 'node' && d.moved) this.dirty.set(true);
    if (d.kind === 'pan') this.dirty.set(this.dirty());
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
    const t = ev.dataTransfer?.getData('text/plain') as NodeType;
    if (!t || !NODE_SPECS[t]) return;
    const w = this.toWorld(ev.clientX, ev.clientY);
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
      });
      this.version.set(r.data.version);
      this.dirty.set(false);
      this.notice.set({ ok: true, text: `Guardado (versión ${r.data.version}). Estado: ${estado === 'LISTO' ? 'Listo' : 'Borrador, hay errores por corregir'}.` });
    } catch (e) {
      this.notice.set({ ok: false, text: msgOf(e, 'No se pudo guardar.') });
    } finally {
      this.saving.set(false);
    }
  }
  protected back(ev: Event) {
    if (this.dirty() && !confirm('Hay cambios sin guardar. ¿Salir de todas formas?')) { ev.preventDefault(); return; }
  }
  @HostListener('window:beforeunload', ['$event'])
  protected beforeUnload(ev: BeforeUnloadEvent) { if (this.dirty()) ev.preventDefault(); }
  protected goBack() {
    if (this.dirty() && !confirm('Hay cambios sin guardar. ¿Salir de todas formas?')) return;
    void this.router.navigate(['/desarrollo']);
  }

  // ---------- Probar flujo (simulado, no envia nada) ----------
  protected startTest() {
    const vars: Record<string, string> = {};
    for (const par of this.simVars().split(',')) {
      const [k, ...v] = par.split('=');
      if (k?.trim() && v.length) vars[k.trim()] = v.join('=').trim();
    }
    this.testing.set(true);
    this.answer.set('');
    this.sim = new FlowSim(this.def(), { vars, servicio: this.simServicio(), autorizado: this.simAutorizado(), memoria: this.memoria });
    this.sim.start();
    this.sync();
  }
  protected closeTest() { this.testing.set(false); this.activeId.set(null); this.waiting.set(null); this.sim = null; }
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
    this.activeId.set(s.activeId);
    this.canIdle.set(s.puedeInactividad());
  }
  protected waitNode() { const w = this.waiting(); return w ? this.def().nodes.find((n) => n.id === w.nodeId) ?? null : null; }
  protected visibleOptions(n: FlowNode) { return this.sim ? this.sim.opcionesVisibles(n) : this.options(n); }
  protected pickOption(optId: string) { this.sim?.pickOption(optId); this.sync(); }
  protected sendAnswer() {
    const text = this.answer().trim();
    if (!text) return;
    this.answer.set('');
    this.sim?.answer(text);
    this.sync();
  }
  protected quickAnswer(text: string) { this.answer.set(text); this.sendAnswer(); }
  protected expirarOtp() { this.sim?.expirarOtp(); this.sync(); }
  protected elegirFecha() { this.sim?.elegirFecha(); this.sync(); }
  protected asesorTermina() { this.sim?.asesorTermina(); this.sync(); }
  protected inactividad() { this.sim?.inactividad(); this.sync(); }
}

function curve(x1: number, y1: number, x2: number, y2: number) {
  // Hacia adelante: la curva se suaviza con la distancia. Hacia atrás (vuelve a un paso anterior): arco corto
  // para no dibujar un bucle gigante.
  const dx = x2 >= x1 ? Math.min(260, Math.max(50, (x2 - x1) / 2)) : 90;
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}
export { curve };
