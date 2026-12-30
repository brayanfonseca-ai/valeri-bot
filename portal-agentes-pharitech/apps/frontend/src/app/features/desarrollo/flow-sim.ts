/**
 * Simulador de "Probar flujo": lógica pura, sin Angular ni acceso a red.
 * El editor lo usa para mostrar el chat; las pruebas de Node lo recorren sin navegador.
 * Nada se envía a WhatsApp: los servicios, documentos, fechas y códigos son simulados.
 */
import { CatalogoSubflujos, FlowDef, FlowNode, MAX_PROFUNDIDAD_SUBFLUJO, comoFlujo, cumpleFormato, evalCondition, interpolate, refSubflujo } from './flow-model';

/** Subflujo en curso: a qué flujo y a qué nodo Subflujo se vuelve cuando la plantilla llega a su Fin. */
interface MarcoSubflujo { def: FlowDef; retorno: string; plantillaId: string; nombre: string; }

export interface SimMsg { from: 'bot' | 'user' | 'sys'; text: string; }
export type SimWaitKind = 'menu' | 'pregunta' | 'otp' | 'fecha' | 'agente' | 'asesor' | 'fin';
export interface SimWait { kind: SimWaitKind; nodeId: string; }
export type SimResultado = 'ok' | 'sin_datos' | 'error';

/** Memoria que sobrevive a «Reiniciar» (como en el bot real: la verificación y los intentos no se pierden). */
export interface SimMemoria {
  autenticado: boolean;
  intentosOtp: number;
  /** La conversación se cerró por inactividad: al reiniciar (≤ 24 h) se reactiva la misma conversación (variable reactivada = si). */
  reactivable?: boolean;
}
export const nuevaMemoria = (): SimMemoria => ({ autenticado: false, intentosOtp: 0 });

export interface SimOpciones {
  /** Variables iniciales de prueba (p. ej. con_asesor = si). */
  vars?: Record<string, string>;
  /** Resultado de todos los servicios (por defecto «ok»). */
  servicio?: SimResultado;
  /** Resultado por nodo; tiene prioridad sobre `servicio`. */
  resultados?: Record<string, SimResultado>;
  /** ¿Es un número autorizado? Muestra las opciones de menú marcadas como restringidas. */
  autorizado?: boolean;
  /** Fecha que devuelve el calendario simulado. */
  fecha?: string;
  memoria?: SimMemoria;
  /** Plantillas ya cargadas que usan los nodos Subflujo (el simulador no hace llamadas de red). */
  subflujos?: CatalogoSubflujos;
}

/** Mensaje que espera respuesta del agente real de AgentCore. */
export interface AgentePendiente { nodeId: string; arn: string; qualifier: string; texto: string; }
/** ¿Es un ARN de verdad? Los marcadores «<PENDIENTE: …>» o textos vacíos no lo son. */
export const esArnReal = (arn: string) => /^arn:aws:bedrock-agentcore:/.test((arn ?? '').trim());

export const CODIGO_OTP_SIMULADO = '123456';
export const FECHA_SIMULADA = 'lunes 3 de agosto de 2026';
const MAX_PASOS = 200;

export class FlowSim {
  readonly msgs: SimMsg[] = [];
  waiting: SimWait | null = null;
  activeId: string | null = null;
  vars: Record<string, string> = {};
  /** Ids de los nodos por los que ha pasado el recorrido (para medir cobertura). */
  readonly visited = new Set<string>();
  readonly memoria: SimMemoria;
  private readonly preset: Record<string, string>;
  private agenteReal = false;
  private pendiente: AgentePendiente | null = null;
  /** Flujo que se está recorriendo: el principal o la plantilla de un Subflujo. */
  private actual: FlowDef;
  private pila: MarcoSubflujo[] = [];

  /** Subflujos abiertos (0 = flujo principal). */
  get profundidad() { return this.pila.length; }

  constructor(private readonly def: FlowDef, private readonly opts: SimOpciones = {}) {
    this.actual = def;
    this.memoria = opts.memoria ?? nuevaMemoria();
    this.preset = { ...(opts.vars ?? {}), ...(this.memoria.autenticado ? { autenticado: 'si' } : {}), ...(this.memoria.reactivable ? { reactivada: 'si' } : {}) };
    this.memoria.reactivable = false; // la reactivación se usa una sola vez
  }

  // ---------- entradas del usuario ----------
  start() {
    this.vars = { nombre: 'Cliente de prueba', mensaje: 'hola', ...this.preset };
    this.actual = this.def;
    this.pila = [];
    const wh = this.def.nodes.find((n) => n.type === 'webhook');
    if (!wh) { this.say('sys', 'Falta el Webhook disparador: no hay por dónde empezar.'); this.end(); return this; }
    this.say('sys', 'Conversación de prueba del flujo.');
    if (this.preset['reactivada'] === 'si' && this.def.nodes.some((n) => n.type === 'condicion' && n.data['campo'] === 'reactivada')) {
      this.say('sys', 'Reactivación: el cliente vuelve a escribir dentro de 24 h y se reutiliza la misma conversación.');
    }
    this.say('user', 'hola');
    this.run(wh.id);
    return this;
  }

  /** Nodo en el que espera la conversación (puede ser de la plantilla de un subflujo). */
  nodoEspera(): FlowNode | null { return this.waiting?.nodeId ? this.node(this.waiting.nodeId) ?? null : null; }

  /** Opciones visibles de un menú (las restringidas solo para números autorizados). */
  opcionesVisibles(n: FlowNode) {
    return (n.data.options ?? []).filter((o) => !o.restringida || this.opts.autorizado);
  }

  pickOption(optId: string) {
    const w = this.waiting;
    if (!w || w.kind !== 'menu') return this;
    const n = this.node(w.nodeId);
    const o = (n?.data.options ?? []).find((x) => x.id === optId);
    if (!n || !o) return this;
    this.say('user', o.title);
    this.vars['mensaje'] = o.title;
    this.vars['opcion'] = o.id;
    const v = this.str(n, 'variable').trim();
    if (v) this.vars[v] = o.title;
    this.waiting = null;
    return this.go(n, 'opt:' + optId, 'Esa opción no está conectada a ningún paso.');
  }

  /** Texto libre del cliente: respuesta a una Pregunta, código OTP o mensaje al agente de IA. */
  answer(text: string) {
    const w = this.waiting;
    const t = (text ?? '').trim();
    if (!w || !t || this.pendiente) return this;
    const n = this.node(w.nodeId);
    if (!n) return this;
    if (w.kind === 'pregunta') {
      this.say('user', t);
      this.vars['mensaje'] = t;
      const formato = this.str(n, 'formato');
      this.waiting = null;
      if (formato && !cumpleFormato(formato, t)) return this.go(n, 'invalido', 'El dato no tiene el formato esperado y la salida «Formato inválido» no está conectada.');
      this.vars[this.str(n, 'variable').trim() || 'respuesta'] = t;
      return this.go(n, 'out');
    }
    if (w.kind === 'otp') {
      this.say('user', t);
      const digitos = Number(this.str(n, 'digitos')) || 6;
      if (!new RegExp(`^\\d{${digitos}}$`).test(t)) {
        this.say('bot', `Escribe solo los ${digitos} números del código que te llegó por WhatsApp.`);
        return this;
      }
      this.waiting = null;
      if (t === CODIGO_OTP_SIMULADO) {
        this.memoria.autenticado = true;
        this.memoria.intentosOtp = 0;
        this.vars['autenticado'] = 'si';
        this.say('sys', 'Código correcto: identidad verificada.');
        return this.go(n, 'ok');
      }
      this.memoria.intentosOtp++;
      const max = Number(this.str(n, 'maxIntentos')) || 3;
      const bloqueado = this.memoria.intentosOtp >= max;
      this.say('sys', `Código incorrecto (${this.memoria.intentosOtp} de ${max} intentos)${bloqueado ? ': verificación bloqueada' : ''}.`);
      return this.go(n, bloqueado ? 'bloqueado' : 'incorrecto');
    }
    if (w.kind === 'agente') {
      this.say('user', t);
      if (/^(men[uú]|salir|volver)$/i.test(t)) {
        this.say('bot', this.str(n, 'salida') || 'Listo, salimos de la conversación 👋');
        this.waiting = null;
        return this.go(n, 'out');
      }
      const conAsesor = this.str(n, 'salidaAsesor') === 'si';
      if (conAsesor && /^(asesor|humano|agente humano|necesito un asesor|hablar con (un )?asesor)$/i.test(t)) {
        this.waiting = null;
        return this.go(n, 'asesor', 'La salida «Necesito un asesor» no está conectada.');
      }
      // Modo real: el mensaje lo contesta el agente de AWS (lo consulta quien usa el simulador).
      const arn = this.str(n, 'harnessArn').trim();
      if (this.agenteReal && esArnReal(arn)) {
        this.pendiente = { nodeId: n.id, arn, qualifier: this.str(n, 'qualifier').trim(), texto: t };
        return this;
      }
      this.say('bot', `[simulado] aquí respondería el agente de IA. Escribe «menú» para volver${conAsesor ? ' o «asesor» para hablar con una persona' : ''}.`);
    }
    return this;
  }

  /** Activa o apaga «Respuesta real del agente (AgentCore)». */
  setAgenteReal(v: boolean) { this.agenteReal = v; }

  /** Mensaje del cliente que espera la respuesta real del agente (o null). */
  get pendienteAgente(): AgentePendiente | null { return this.pendiente; }

  /** Llegó la respuesta real del agente. */
  agenteResponde(texto: string) {
    if (!this.pendiente) return this;
    this.pendiente = null;
    this.say('bot', texto.trim() || '(El agente respondió sin texto.)');
    return this;
  }

  /** La consulta al agente real falló: se informa en el chat y se puede reintentar. */
  agenteFalla(motivo: string) {
    if (!this.pendiente) return this;
    this.pendiente = null;
    this.say('sys', `No se pudo consultar al agente real: ${motivo}`);
    return this;
  }

  /** Pasaron los minutos del código sin que el cliente lo escribiera. */
  expirarOtp() {
    const w = this.waiting;
    if (!w || w.kind !== 'otp') return this;
    const n = this.node(w.nodeId)!;
    this.say('sys', `Pasaron ${this.str(n, 'vencimientoMin') || 5} minutos: el código venció.`);
    this.waiting = null;
    return this.go(n, 'vencido');
  }

  /** El cliente elige una fecha en el calendario (simulada). */
  elegirFecha() {
    const w = this.waiting;
    if (!w || w.kind !== 'fecha') return this;
    const n = this.node(w.nodeId)!;
    const f = this.opts.fecha ?? FECHA_SIMULADA;
    this.say('user', f);
    this.vars[this.str(n, 'variable').trim() || 'fecha'] = f;
    this.waiting = null;
    return this.go(n, 'out');
  }

  /** El asesor humano termina la atención y la conversación vuelve al bot. */
  asesorTermina() {
    const w = this.waiting;
    if (!w || w.kind !== 'asesor') return this;
    const n = this.node(w.nodeId)!;
    this.say('sys', 'El asesor terminó la atención: el bot vuelve a responder.');
    this.waiting = null;
    return this.go(n, 'out');
  }

  /** ¿Se puede simular inactividad ahora? Hay temporizador y la conversación está en una espera normal. */
  puedeInactividad() {
    return !!this.timer() && !!this.waiting && !['asesor', 'fin'].includes(this.waiting.kind);
  }

  /** Pasan los minutos del temporizador sin que el cliente escriba. Lo que quedó a medias se descarta. */
  inactividad() {
    const t = this.timer();
    if (!t || !this.puedeInactividad()) return this;
    this.say('sys', `⏱ Pasaron ${this.str(t, 'minutos') || 10} minutos sin que el cliente escriba.`);
    this.waiting = null;
    this.memoria.reactivable = true; // si vuelve a escribir (≤ 24 h) se reactiva la misma conversación
    const auth = this.vars['autenticado'];
    this.vars = { nombre: this.vars['nombre'] ?? 'Cliente de prueba', ...(auth ? { autenticado: auth } : {}) };
    // El temporizador es del flujo principal: si estaba dentro de un subflujo, se sale de él.
    this.actual = this.def;
    this.pila = [];
    this.visited.add(t.id);
    return this.go(t, 'vencio', 'El temporizador vence pero «Al vencer» no está conectado.');
  }

  // ---------- motor ----------
  private timer() { return this.def.nodes.find((n) => n.type === 'temporizador'); }
  private node(id: string) { return this.actual.nodes.find((n) => n.id === id); }
  private str(n: FlowNode, k: string) { return ((n.data as Record<string, unknown>)[k] as string | undefined) ?? ''; }
  private say(from: SimMsg['from'], text: string) { this.msgs.push({ from, text }); }
  private next(id: string, port: string) { return this.actual.connections.find((c) => c.from === id && c.out === port)?.to ?? null; }
  private end() { this.waiting = { kind: 'fin', nodeId: '' }; }
  private go(n: FlowNode, port: string, sinConexion = 'El flujo termina aquí: la salida no está conectada.') {
    const to = this.next(n.id, port);
    if (!to) { this.say('sys', sinConexion); this.end(); return this; }
    this.run(to);
    return this;
  }
  /** Resultado del servicio: el del nodo si se fijó; si su variable ya tiene valor de prueba (p. ej. «ya autenticado») responde bien; si no, el global. */
  private resultado(n: FlowNode): SimResultado {
    const propio = this.opts.resultados?.[n.id];
    if (propio) return propio;
    if (this.preset[this.str(n, 'variableSalida').trim() || 'resultado'] !== undefined) return 'ok';
    return this.opts.servicio ?? 'ok';
  }

  private run(startId: string) {
    let id: string | null = startId;
    for (let guard = 0; id && guard < MAX_PASOS; guard++) {
      const n = this.node(id);
      if (!n) { this.say('sys', 'La conexión apunta a un nodo que no existe.'); this.end(); return; }
      // Dentro de un subflujo, en el lienzo se resalta el nodo Subflujo del flujo principal.
      this.activeId = this.pila.length ? this.pila[0].retorno : n.id;
      if (!this.pila.length) this.visited.add(n.id);
      const t = (k: string) => interpolate(this.str(n, k), this.vars);
      switch (n.type) {
        case 'webhook': case 'meta': case 'canal': id = this.next(n.id, 'out'); break;
        case 'mensaje': this.say('bot', t('texto')); id = this.next(n.id, 'out'); break;
        case 'menu': this.say('bot', t('titulo')); this.waiting = { kind: 'menu', nodeId: n.id }; return;
        case 'pregunta': this.say('bot', t('texto')); this.waiting = { kind: 'pregunta', nodeId: n.id }; return;
        case 'fecha': this.say('bot', t('texto')); this.waiting = { kind: 'fecha', nodeId: n.id }; return;
        case 'otp': this.say('bot', t('texto')); this.waiting = { kind: 'otp', nodeId: n.id }; return;
        case 'condicion': {
          const ok = evalCondition(n.data, this.vars);
          this.say('sys', `Condición «${this.str(n, 'campo')} ${this.str(n, 'operador')} ${this.str(n, 'valor')}»: ${ok ? 'Sí' : 'No'}`);
          id = this.next(n.id, ok ? 'si' : 'no');
          break;
        }
        case 'habilidad': this.say('bot', `[simulado] aquí se ejecutaría la habilidad «${this.str(n, 'codigo') || 'sin código'}» y respondería con su resultado.`); id = this.next(n.id, 'out'); break;
        case 'servicio': {
          const r = this.resultado(n);
          const v = this.str(n, 'variableSalida').trim() || 'resultado';
          const nombre = this.str(n, 'servicio') || 'servicio';
          if (r === 'ok') {
            const valor = this.preset[v] ?? (this.str(n, 'ejemplo') || 'ejemplo');
            this.vars[v] = valor;
            this.say('sys', `🔌 [simulado] ${nombre} → ${v} = «${valor}»`);
          } else {
            this.vars[v] = '';
            this.say('sys', `🔌 [simulado] ${nombre} → ${r === 'sin_datos' ? 'sin datos' : 'error del servicio'}`);
          }
          id = this.next(n.id, r);
          break;
        }
        case 'documento': this.say('bot', `📎 ${t('archivo')} (PDF simulado)${this.str(n, 'texto') ? '\n' + t('texto') : ''}`); id = this.next(n.id, 'out'); break;
        case 'agente_ia':
          this.say('bot', t('saludo') || '[simulado] aquí responde el agente de IA (AgentCore). Escribe «menú» para volver.');
          this.waiting = { kind: 'agente', nodeId: n.id };
          return;
        case 'escalar':
          this.say('bot', t('texto'));
          this.say('sys', 'Conversación transferida a un asesor: el bot guarda silencio y no cierra por inactividad.');
          this.waiting = { kind: 'asesor', nodeId: n.id };
          return;
        case 'temporizador': id = this.next(n.id, 'vencio'); break;
        case 'nota': id = null; break;
        case 'subflujo': {
          const r = refSubflujo(n);
          const p = this.opts.subflujos?.[r.clave] ?? null;
          if (this.pila.some((m) => m.plantillaId === r.id)) { this.say('sys', `Subflujo recursivo: la plantilla «${p?.nombre ?? r.id}» se incluye a sí misma.`); this.end(); return; }
          if (this.pila.length >= MAX_PROFUNDIDAD_SUBFLUJO) { this.say('sys', `Hay más de ${MAX_PROFUNDIDAD_SUBFLUJO} subflujos anidados: se detiene la prueba.`); this.end(); return; }
          if (!r.id || !p) { this.say('sys', `La plantilla del subflujo «${r.id || 'sin elegir'}» no existe o no está cargada.`); this.end(); return; }
          const sub = comoFlujo(p.definicion);
          const ini = sub.nodes.find((x) => x.type === 'webhook');
          if (!ini) { this.say('sys', `La plantilla «${p.nombre}» no tiene Inicio: el subflujo no sabe por dónde empezar.`); this.end(); return; }
          this.pila.push({ def: this.actual, retorno: n.id, plantillaId: r.id, nombre: p.nombre });
          this.actual = sub;
          this.say('sys', `↪ Entra al subflujo «${p.nombre}» (versión ${p.version}).`);
          id = this.next(ini.id, 'out');
          break;
        }
        case 'fin': {
          const m = this.pila.pop();
          if (m) {
            // Fin de la plantilla: no se despide; vuelve al flujo que la llamó por «Al terminar».
            this.actual = m.def;
            this.say('sys', `↩ Termina el subflujo «${m.nombre}»: sigue el flujo por «Al terminar».`);
            id = this.next(m.retorno, 'out');
            break;
          }
          this.say('bot', t('texto')); this.end(); return;
        }
        default: id = null;
      }
      if (!id) { this.say('sys', 'El flujo termina aquí: la salida no está conectada.'); this.end(); return; }
    }
    if (id) { this.say('sys', 'Se cortó la simulación: demasiados pasos seguidos sin esperar al cliente (¿ciclo?).'); this.end(); }
  }
}
