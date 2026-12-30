/**
 * Casos de prueba guardados del flujo: se graban mientras alguien usa «Probar flujo» y se vuelven a
 * ejecutar después de cada cambio para ver si el agente sigue respondiendo igual.
 * Lógica pura (sin Angular ni red): el editor la usa y las pruebas de Node la recorren.
 * Se guardan dentro de la definición del flujo (`casos`) y viajan con sus versiones.
 */
import { CatalogoSubflujos, FlowDef } from './flow-model';
import { FlowSim, SimMsg, SimResultado } from './flow-sim';

/** Acción del cliente durante la prueba, en el orden en que ocurrió. */
export type PasoCaso =
  | { t: 'opcion'; id: string }
  | { t: 'texto'; v: string }
  | { t: 'fecha' }
  | { t: 'otp_vencido' }
  | { t: 'asesor_fin' }
  | { t: 'inactividad' };

/** Quién prueba: empresa, usuario y rol de prueba. Llegan al flujo como variables. */
export interface ContextoPrueba { empresa?: string; empresaNombre?: string; usuario?: string; rol?: string; }

export interface OpcionesCaso {
  servicio: SimResultado;
  autorizado: boolean;
  /** Variables de prueba tal como se escriben en el editor: «a=b, c=d». */
  vars: string;
  contexto?: ContextoPrueba;
  /** El número ya estaba verificado al empezar. */
  verificado?: boolean;
  /** La conversación venía de cerrarse por inactividad (se reactiva al empezar). */
  reactivada?: boolean;
  /** Intentos de código fallidos que ya llevaba el número. */
  intentosOtp?: number;
}

export interface CasoPrueba {
  id: string;
  nombre: string;
  creado: string;
  opciones: OpcionesCaso;
  pasos: PasoCaso[];
  /** Conversación esperada: «bot: …», «user: …», «sys: …». */
  esperado: string[];
}

export interface ResultadoCaso {
  ok: boolean;
  obtenido: string[];
  /** Primer mensaje distinto (índice base 0) o null si coinciden. */
  diferencia: { indice: number; esperado: string; obtenido: string } | null;
  /** Paso que no se pudo aplicar porque el flujo ya no lo ofrece (p. ej. se borró una opción). */
  pasoFallido: string | null;
}

export const MAX_CASOS = 30;
export const MAX_PASOS_CASO = 60;

/** Variables de la prueba: las escritas a mano más las del contexto (empresa, usuario, rol). */
export function varsDePrueba(texto: string, ctx?: ContextoPrueba): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const par of (texto ?? '').split(',')) {
    const [k, ...v] = par.split('=');
    if (k?.trim() && v.length) vars[k.trim()] = v.join('=').trim();
  }
  if (ctx?.empresa) { vars['empresa'] = ctx.empresa; vars['empresa_nombre'] = ctx.empresaNombre || ctx.empresa; }
  if (ctx?.usuario) { vars['usuario'] = ctx.usuario; vars['nombre'] = ctx.usuario; }
  if (ctx?.rol) vars['rol'] = ctx.rol;
  return vars;
}

export const transcripcion = (msgs: SimMsg[]) => msgs.map((m) => `${m.from}: ${m.text}`);

/** Simulador listo para empezar con las opciones del caso (memoria limpia, sin agente real). */
export function simuladorDe(def: FlowDef, o: OpcionesCaso, subflujos?: CatalogoSubflujos): FlowSim {
  return new FlowSim(def, {
    subflujos,
    vars: varsDePrueba(o.vars, o.contexto),
    servicio: o.servicio,
    autorizado: o.autorizado,
    memoria: { autenticado: !!o.verificado, intentosOtp: o.intentosOtp ?? 0, reactivable: !!o.reactivada },
  });
}

const describir = (p: PasoCaso) =>
  p.t === 'opcion' ? `elegir la opción «${p.id}»` : p.t === 'texto' ? `escribir «${p.v}»` :
  p.t === 'fecha' ? 'elegir la fecha' : p.t === 'otp_vencido' ? 'dejar vencer el código' :
  p.t === 'asesor_fin' ? 'terminar la atención del asesor' : 'dejar pasar la inactividad';

/** Aplica un paso. Devuelve false si el flujo no estaba esperando esa acción. */
export function aplicarPaso(sim: FlowSim, p: PasoCaso): boolean {
  const w = sim.waiting;
  if (p.t === 'inactividad') { if (!sim.puedeInactividad()) return false; sim.inactividad(); return true; }
  if (!w) return false;
  switch (p.t) {
    case 'opcion': if (w.kind !== 'menu') return false; break;
    case 'texto': if (!['pregunta', 'otp', 'agente'].includes(w.kind)) return false; break;
    case 'fecha': if (w.kind !== 'fecha') return false; break;
    case 'otp_vencido': if (w.kind !== 'otp') return false; break;
    case 'asesor_fin': if (w.kind !== 'asesor') return false; break;
  }
  const antes = sim.msgs.length;
  if (p.t === 'opcion') sim.pickOption(p.id);
  else if (p.t === 'texto') sim.answer(p.v);
  else if (p.t === 'fecha') sim.elegirFecha();
  else if (p.t === 'otp_vencido') sim.expirarOtp();
  else sim.asesorTermina();
  return sim.msgs.length > antes || sim.waiting !== w;
}

/** Ejecuta el caso contra el flujo actual y compara la conversación con la esperada. */
export function ejecutarCaso(def: FlowDef, caso: CasoPrueba, subflujos?: CatalogoSubflujos): ResultadoCaso {
  const sim = simuladorDe(def, caso.opciones, subflujos);
  sim.setAgenteReal(false);
  sim.start();
  let pasoFallido: string | null = null;
  for (const p of caso.pasos.slice(0, MAX_PASOS_CASO)) {
    if (!aplicarPaso(sim, p)) { pasoFallido = describir(p); break; }
  }
  const obtenido = transcripcion(sim.msgs);
  let diferencia: ResultadoCaso['diferencia'] = null;
  const n = Math.max(obtenido.length, caso.esperado.length);
  for (let i = 0; i < n; i++) {
    if (obtenido[i] !== caso.esperado[i]) {
      diferencia = { indice: i, esperado: caso.esperado[i] ?? '(nada)', obtenido: obtenido[i] ?? '(nada)' };
      break;
    }
  }
  return { ok: !diferencia && !pasoFallido, obtenido, diferencia, pasoFallido };
}

/** Crea el caso a partir de lo que se acaba de probar. */
export function nuevoCaso(nombre: string, opciones: OpcionesCaso, pasos: PasoCaso[], msgs: SimMsg[], ahora = new Date()): CasoPrueba {
  return {
    id: 'caso-' + ahora.getTime().toString(36) + Math.random().toString(36).slice(2, 6),
    nombre: nombre.trim().slice(0, 80) || 'Caso sin nombre',
    creado: ahora.toISOString(),
    opciones: JSON.parse(JSON.stringify(opciones)) as OpcionesCaso,
    pasos: pasos.slice(0, MAX_PASOS_CASO).map((p) => ({ ...p })),
    esperado: transcripcion(msgs),
  };
}
