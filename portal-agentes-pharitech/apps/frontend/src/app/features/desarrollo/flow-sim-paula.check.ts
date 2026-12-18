/**
 * Prueba rápida del flujo de Paula SIN navegador ni Angular:
 *   npx tsx apps/frontend/src/app/features/desarrollo/flow-sim-paula.check.ts [ruta-al-json]
 * Recorre database/flujos/paula-flujo-completo.json con escenarios dirigidos y con recorridos aleatorios con
 * semilla fija, y comprueba que ningún camino se queda atascado ni queda un nodo huérfano o sin visitar.
 * Sale con código 1 si algo falla.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FlowDef, NODE_W, nodeHeight, validate } from './flow-model';
import { FlowSim, SimOpciones, nuevaMemoria } from './flow-sim';

const ruta = process.argv[2] ?? resolve(__dirname, '../../../../../../database/flujos/paula-flujo-completo.json');
const def: FlowDef = JSON.parse(readFileSync(ruta, 'utf8')).definicion;

let fallos = 0;
let aciertos = 0;
const ok = (cond: boolean, msg: string) => { if (cond) aciertos++; else { fallos++; console.log('  ✗ FALLA:', msg); } };
const visitados = new Set<string>();
const bot = (s: FlowSim) => s.msgs.filter((m) => m.from === 'bot').map((m) => m.text);
const hay = (s: FlowSim, t: string) => s.msgs.some((m) => m.text.includes(t));
const fin = (s: FlowSim) => s.waiting?.kind === 'fin';
const en = (s: FlowSim, id: string) => s.waiting?.nodeId === id;
const nuevo = (o: SimOpciones = {}) => { const s = new FlowSim(def, { memoria: nuevaMemoria(), ...o }); s.start(); return s; };
const marca = (s: FlowSim) => s.visited.forEach((v) => visitados.add(v));
/** Número autorizado que ya aceptó la política: queda en el menú principal. */
const conMenu = (o: SimOpciones = {}) => {
  const s = nuevo({ ...o, vars: { politica: 'si', ...(o.vars ?? {}) } });
  s.pickOption('continuar');
  return s;
};

// ───────── 1. Estructura ─────────
console.log('1) Estructura');
const pasos = def.nodes.filter((n) => n.type !== 'nota');
const ids = new Set(def.nodes.map((n) => n.id));
ok(ids.size === def.nodes.length, 'ids de nodo únicos');
ok(def.nodes.length <= 200, `≤ 200 nodos (hay ${def.nodes.length})`);
ok(Buffer.byteLength(JSON.stringify(def)) <= 512 * 1024, '≤ 512 KB');
ok(def.connections.every((c) => ids.has(c.from) && ids.has(c.to)), 'todas las conexiones apuntan a nodos existentes');
const raices = new Set(def.nodes.filter((n) => n.type === 'webhook' || n.type === 'temporizador').map((n) => n.id));
const huerfanos = pasos.filter((n) => !raices.has(n.id) && !def.connections.some((c) => c.to === n.id));
ok(huerfanos.length === 0, `sin nodos huérfanos (sin entrada): ${huerfanos.map((n) => n.id).join(', ') || 'ninguno'}`);
const v = validate(def);
ok(v.length === 0, `validate() sin errores ni avisos (${v.map((i) => i.text).join(' | ') || 'limpio'})`);
const seen = new Set<string>(raices);
for (let grew = true; grew;) { grew = false; for (const c of def.connections) if (seen.has(c.from) && !seen.has(c.to)) { seen.add(c.to); grew = true; } }
ok(pasos.every((n) => seen.has(n.id)), 'todos los nodos son alcanzables desde el Webhook o el temporizador');
ok(!/EAA[A-Za-z0-9]{40,}|eyJ[\w-]{10,}\.|AKIA[0-9A-Z]{16}/.test(JSON.stringify(def)), 'sin tokens con forma de credencial');
const meta = def.nodes.find((n) => n.type === 'meta')!;
ok(/PENDIENTE/.test(meta.data['phoneNumberId']) && /PENDIENTE/.test(meta.data['wabaId']), 'Phone Number ID y WABA ID son marcadores (no ids reales)');
ok(/^[A-Z_]+$/.test(meta.data['tokenVar']), 'el token de Meta es solo el NOMBRE de una variable');
const solapes: string[] = [];
for (let i = 0; i < pasos.length; i++) for (let j = i + 1; j < pasos.length; j++) {
  const a = pasos[i], b = pasos[j];
  if (a.x < b.x + NODE_W && b.x < a.x + NODE_W && a.y < b.y + nodeHeight(b) && b.y < a.y + nodeHeight(a)) solapes.push(`${a.id}/${b.id}`);
}
ok(solapes.length === 0, `nodos bien separados, sin solaparse (${solapes.join(', ') || 'ninguno'})`);
ok(['stage_entrada', 'stage_verif', 'stage_menu', 'stage_opciones', 'stage_cierre'].every((i) => ids.has(i)), 'las cinco etapas (Entrada, Verificación, Menú, Opciones, Cierre) están rotuladas');
const menuNodo = def.nodes.find((n) => n.id === 'menu')!;
ok((menuNodo.data.options ?? []).map((o) => o.id).join() === 'menu_1,menu_2,menu_3,menu_4,menu_5,menu_6', 'el menú principal tiene las 6 opciones reales (menu_1 a menu_6)');

// ───────── 2. Verificación del número ─────────
console.log('2) Verificación');
{ // número autorizado, un perfil, primera vez
  const s = nuevo();
  ok(en(s, 'v_confirma') && hay(s, '🔎 Encontramos un perfil asociado a este número') && hay(s, '¿Deseas continuar con este perfil?'), 'número autorizado: pide confirmar el perfil');
  ok(s.opcionesVisibles(def.nodes.find((n) => n.id === 'v_confirma')!).map((o) => o.title).join('|') === 'Sí, soy yo|No soy yo', 'botones «Sí, soy yo» / «No soy yo»');
  s.pickOption('continuar');
  ok(hay(s, '¡Hola, Cliente de prueba! 👋') && hay(s, 'Soy *Paula*'), 'confirmado: saludo de Paula');
  ok(hay(s, '📎 Politica_Tratamiento_Datos_Vigia.pdf') && en(s, 'v_pol_menu'), 'primera vez: envía el PDF de la política y pide aceptarla');
  ok(s.opcionesVisibles(def.nodes.find((n) => n.id === 'v_pol_menu')!).map((o) => o.title).join('|') === 'Acepto|No acepto', 'botones «Acepto» / «No acepto»');
  s.pickOption('acepto_politica');
  ok(hay(s, '✅ ¡Gracias! Registramos tu autorización') && en(s, 'menu') && hay(s, '📋 *Menú principal*'), '«Acepto» → autorización registrada y Menú principal');
  marca(s);
  const ya = nuevo({ vars: { politica: 'si' } }); ya.pickOption('continuar');
  ok(en(ya, 'menu') && !hay(ya, 'Política de Tratamiento'), 'ya aceptó la política: va directo al menú');
  marca(ya);
  const no = nuevo(); no.pickOption('continuar'); no.pickOption('rechazo_politica');
  ok(en(no, 'v_pol_no') && hay(no, 'Sin la autorización del tratamiento de datos'), '«No acepto» → explica y ofrece asesor o salir');
  const na = nuevo(); na.pickOption('continuar'); na.pickOption('rechazo_politica'); na.pickOption('agente_humano');
  ok(na.waiting?.kind === 'asesor', '«No acepto» → «Hablar con un asesor»: Paula pasa a silencio');
  const ns = nuevo(); ns.pickOption('continuar'); ns.pickOption('rechazo_politica'); ns.pickOption('salir');
  ok(fin(ns) && hay(ns, '¡Gracias por comunicarte con nosotros! 👋'), '«No acepto» → «Salir»: despedida y fin');
  marca(no); marca(na); marca(ns);
}
{ // «No soy yo»
  const s = nuevo(); s.pickOption('no_soy_yo');
  ok(en(s, 'v_nosoyyo') && hay(s, 'Entendido, no hay problema. 🙂') && hay(s, 'te comunicaremos con uno de nuestros asesores'), '«No soy yo» → mensaje de validación con asesor');
  s.pickOption('agente_humano'); ok(s.waiting?.kind === 'asesor', '«No soy yo» → asesor (nunca al agente de IA)');
  const t = nuevo(); t.pickOption('no_soy_yo'); t.pickOption('salir'); ok(fin(t), '«No soy yo» → Salir termina');
  marca(s); marca(t);
}
{ // varios perfiles
  const s = nuevo({ vars: { perfiles: '2' } });
  ok(en(s, 'v_perfiles') && hay(s, '👥 Este número está asociado a varios perfiles'), 'varios perfiles: lista «Ver perfiles»');
  s.pickOption('owner_1'); ok(en(s, 'v_confirma'), 'al elegir un perfil pide confirmarlo');
  s.pickOption('continuar'); ok(hay(s, '¡Hola,'), 'confirma y saluda');
  marca(s);
}
{ // no autorizado
  for (const [res, etiqueta] of [[{ v_owner: 'sin_datos' }, 'sin perfil en PhariTech'], [{ v_owner: 'error' }, 'falla del servicio de propietarios'], [{ v_dir_tel: 'sin_datos' }, 'número marcado NO AUTORIZADO en el directorio']] as const) {
    const s = nuevo({ resultados: res });
    ok(en(s, 'v_noaut') && hay(s, '🔒 No encontramos una autorización asociada a este número') && hay(s, 'puedo comunicarte con un asesor'), `no autorizado (${etiqueta}): mensaje 🔒`);
    ok(s.opcionesVisibles(def.nodes.find((n) => n.id === 'v_noaut')!).map((o) => o.title).join('|') === 'Hablar con un asesor|Salir', `no autorizado (${etiqueta}): botones asesor / salir`);
    marca(s);
  }
  const a = nuevo({ resultados: { v_owner: 'sin_datos' } }); a.pickOption('agente_humano');
  ok(a.waiting?.kind === 'asesor' && hay(a, 'Horario de atención:'), 'no autorizado → «Hablar con un asesor» → asesor con horario'); marca(a);
  const s = nuevo({ resultados: { v_owner: 'sin_datos' } }); s.pickOption('salir');
  ok(fin(s) && hay(s, '¡Gracias por comunicarte con nosotros! 👋'), 'no autorizado → «Salir»'); marca(s);
}
{ // usuario con @
  const s = nuevo({ vars: { identidad: 'bsuid' } });
  ok(en(s, 'v_confirma') && s.visited.has('v_dir_bsuid'), 'usuario @ vinculado en el directorio: sigue con la verificación normal'); marca(s);
  const sv = nuevo({ vars: { identidad: 'bsuid' }, resultados: { v_dir_bsuid: 'sin_datos' } });
  ok(en(sv, 'v_bsuid') && hay(sv, 'Aún no tenemos tu usuario de WhatsApp vinculado con tus datos'), 'usuario @ sin vincular: aviso y asesor'); marca(sv);
  const so = nuevo({ vars: { identidad: 'bsuid' }, resultados: { v_owner: 'sin_datos' } });
  ok(en(so, 'v_bsuid'), 'usuario @ sin propietario: también el aviso de vinculación (no el 🔒)'); marca(so);
  sv.pickOption('agente_humano'); ok(sv.waiting?.kind === 'asesor', 'usuario @ → «Hablar con un asesor»');
}
{ // silencio, mantenimiento
  const s = nuevo({ vars: { con_asesor: 'si' } });
  ok(fin(s) && bot(s).length === 1 && hay(s, '🔇'), 'conversación con asesor (MANUAL): Paula no responde'); marca(s);
  const m = nuevo({ vars: { mantenimiento: 'si' } });
  ok(fin(m) && hay(m, 'Paula está en mantenimiento en este momento. Intenta más tarde.'), 'Paula en mantenimiento: aviso y fin'); marca(m);
}

// ───────── 3. Menú y opciones ─────────
console.log('3) Menú y opciones');
const otra = (s: FlowSim) => en(s, 'otra');
const enMenu = (s: FlowSim) => en(s, 'menu');
{
  const s = conMenu();
  ok(enMenu(s) && s.opcionesVisibles(menuNodo).length === 6, 'menú principal con 6 opciones');
  ok(bot(s).at(-1)!.startsWith('📋 *Menú principal*'), 'el menú muestra «📋 Menú principal» y «¿En qué te puedo ayudar hoy? 😊»');
  marca(s);
}
{ // 1 extracto
  const s = conMenu(); s.pickOption('menu_1');
  ok(en(s, 'ext_anio') && hay(s, '¿De qué año deseas el extracto?'), 'extracto: pregunta el año');
  s.pickOption('anio_2026');
  ok(en(s, 'ext_m1') && hay(s, 'Elige el período de 2026 que deseas consultar'), 'extracto: lista de períodos');
  const m1 = s.opcionesVisibles(def.nodes.find((n) => n.id === 'ext_m1')!);
  ok(m1.length === 10 && m1[0].title === 'Todo el año' && m1.at(-2)!.title === 'Ver más meses' && m1.at(-1)!.title === 'Volver al menú', 'la lista de períodos respeta el límite de 10 filas de WhatsApp (Todo el año … Ver más meses, Volver)');
  s.pickOption('mas_meses'); ok(en(s, 'ext_m2'), '«Ver más meses» → página 2');
  s.pickOption('mes_9');
  ok(hay(s, '⏳ Estoy consultando los registros del período solicitado') && hay(s, '📎 Extracto.pdf') && hay(s, '📄 Aquí tienes tu extracto.') && hay(s, '✅ ¡Listo! Tu extracto se generó correctamente.') && otra(s), 'extracto: consulta → Extracto.pdf → «¿otra consulta?»');
  marca(s);
  const t = conMenu(); t.pickOption('menu_1'); t.pickOption('anio_2025'); t.pickOption('mes_0'); ok(otra(t), 'extracto «Todo el año» del año anterior llega al PDF'); marca(t);
  const v1 = conMenu(); v1.pickOption('menu_1'); v1.pickOption('volver_menu'); ok(enMenu(v1), 'extracto: «Volver al menú» en el año');
  const v2 = conMenu(); v2.pickOption('menu_1'); v2.pickOption('anio_2026'); v2.pickOption('volver_menu'); ok(enMenu(v2), 'extracto: «Volver al menú» en los meses');
  const v3 = conMenu(); v3.pickOption('menu_1'); v3.pickOption('anio_2026'); v3.pickOption('mas_meses'); v3.pickOption('volver_menu'); ok(enMenu(v3), 'extracto: «Volver al menú» en la página 2'); marca(v3);
  const f = (res: SimOpciones['resultados']) => { const x = conMenu({ resultados: res }); x.pickOption('menu_1'); x.pickOption('anio_2026'); x.pickOption('mes_3'); return x; };
  const a = f({ ext_crear: 'error' }); ok(hay(a, '😕 No pudimos generar el documento para el período seleccionado.') && otra(a), 'extracto: no se pudo crear el reporte → aviso y «otra consulta»');
  const b = f({ ext_esperar: 'sin_datos' }); ok(hay(b, '😕 No pudimos generar el documento.') && hay(b, 'comunícate con un asesor') && otra(b), 'extracto: sin documento (p. ej. NIT no registrado) → aviso y «otra consulta»');
  const c = f({ ext_esperar: 'error' }); ok(hay(c, '⏳ Tu documento está tardando más de lo habitual') && otra(c), 'extracto: tarda demasiado → «apenas esté listo te lo enviaré»');
  marca(a); marca(b); marca(c);
}
{ // 2 retenciones
  for (const [tipo, anio, nombre, doc, cType] of [['rete_ica', 'ica', 'Rete ICA', 'Certificado_Rete_ICA.pdf', 'C'], ['rete_fuente', 'fuente', 'Retención en la Fuente', 'Certificado_Rete_Fuente.pdf', 'R']] as const) {
    const s = conMenu(); s.pickOption('menu_2');
    ok(en(s, 'ret_tipo') && hay(s, '🧾 *Certificados de retención*'), `${nombre}: pregunta cuál certificado`);
    s.pickOption(tipo);
    ok(en(s, `${anio}_anio`) && hay(s, '¿De qué año deseas el certificado?'), `${nombre}: pregunta el año`);
    s.pickOption('ret_anio_2026');
    ok(hay(s, `⏳ Estoy generando tu certificado de *${nombre}*`) && hay(s, `📎 ${doc}`) && hay(s, `✅ ¡Listo! Tu certificado de ${nombre} se generó correctamente.`) && otra(s), `${nombre}: genera, entrega ${doc} y pregunta «otra consulta»`);
    ok(def.nodes.find((n) => n.id === `${anio}_crear`)!.data['ruta'].includes(`cType=${cType}`), `${nombre}: usa cType=${cType} (como el bot real)`);
    marca(s);
    const v = conMenu(); v.pickOption('menu_2'); v.pickOption(tipo); v.pickOption('volver_menu'); ok(enMenu(v), `${nombre}: «Volver al menú»`);
    const f = (res: SimOpciones['resultados']) => { const x = conMenu({ resultados: res }); x.pickOption('menu_2'); x.pickOption(tipo); x.pickOption('ret_anio_2025'); return x; };
    ok(otra(f({ [`${anio}_crear`]: 'error' })) && hay(f({ [`${anio}_crear`]: 'error' }), `😕 No pudimos generar tu certificado de ${nombre}.`), `${nombre}: no se pudo crear → aviso y «otra consulta»`);
    ok(otra(f({ [`${anio}_esperar`]: 'sin_datos' })), `${nombre}: sin documento → «otra consulta»`);
    ok(otra(f({ [`${anio}_esperar`]: 'error' })), `${nombre}: tarda demasiado → «otra consulta»`);
    marca(f({ [`${anio}_crear`]: 'error' })); marca(f({ [`${anio}_esperar`]: 'sin_datos' })); marca(f({ [`${anio}_esperar`]: 'error' })); marca(v);
  }
  const v = conMenu(); v.pickOption('menu_2'); v.pickOption('volver_menu'); ok(enMenu(v), 'retenciones: «Volver al menú» en la primera pregunta');
  const w = conMenu(); w.pickOption('menu_2'); w.pickOption('rete_ica'); w.pickOption('volver_menu'); ok(enMenu(w), 'Rete ICA: «Volver al menú» en el año');
  marca(v); marca(w);
}
{ // 3 PQR
  const s = conMenu(); s.pickOption('menu_3');
  ok(hay(s, 'https://kawak.com.co/transportesvigia/pqrs/pqrs_index.php') && en(s, 'pqr_mas') && hay(s, '¿Deseas hacer algo más?'), 'PQR: enlace de radicación y «¿Deseas hacer algo más?»');
  s.pickOption('volver_menu'); ok(enMenu(s), 'PQR: «Volver al menú»');
  const t = conMenu(); t.pickOption('menu_3'); t.pickOption('agente'); ok(t.waiting?.kind === 'agente', 'PQR: «Hablar con agente»');
  marca(s); marca(t);
}
{ // 4 agente
  const s = conMenu(); s.pickOption('menu_4');
  ok(s.waiting?.kind === 'agente' && hay(s, '🤖 Te atiende nuestro *agente* de IA'), 'agente: saludo del agente de IA');
  s.answer('necesito mi extracto'); ok(s.waiting?.kind === 'agente' && hay(s, '[simulado]'), 'agente: responde y sigue esperando');
  s.answer('menú'); ok(hay(s, '👋 Listo, cierro el agente. Te dejo de nuevo en el menú.') && enMenu(s), 'agente: «menú» cierra el agente y vuelve al menú');
  const a = conMenu(); a.pickOption('menu_4'); a.answer('asesor');
  ok(a.waiting?.kind === 'asesor' && hay(a, '🕗 *Horario de atención:* lunes a viernes, de 8:00 a. m. a 5:00 p. m.'), 'agente: escribir «asesor» → derivación a asesor con horario');
  marca(s); marca(a);
}
{ // 5 factura, 6 portal
  const s = conMenu(); s.pickOption('menu_5');
  ok(hay(s, 'radicación de tu factura electrónica') && en(s, 'fac_mas') && hay(s, '¿Deseas volver al menú o hablar con un agente?'), 'factura: imagen de radicación y pregunta');
  s.pickOption('volver_menu'); ok(enMenu(s), 'factura: «Volver al menú»');
  const f = conMenu(); f.pickOption('menu_5'); f.pickOption('agente'); ok(f.waiting?.kind === 'agente', 'factura: «Hablar con agente»');
  const p = conMenu(); p.pickOption('menu_6');
  ok(hay(p, 'https://portal-aliados.phari-tech.co/register') && hay(p, '📝 *Paso a paso*') && hay(p, '*3. Generación del certificado de ingresos*') && en(p, 'ali_mas'), 'portal aliados: enlace, paso a paso y pregunta');
  p.pickOption('volver_menu'); ok(enMenu(p), 'portal aliados: «Volver al menú»');
  const q = conMenu(); q.pickOption('menu_6'); q.pickOption('agente'); ok(q.waiting?.kind === 'agente', 'portal aliados: «Hablar con agente»');
  marca(s); marca(f); marca(p); marca(q);
}
{ // otra consulta
  const base = () => { const s = conMenu(); s.pickOption('menu_1'); s.pickOption('anio_2026'); s.pickOption('mes_1'); return s; };
  let s = base(); s.pickOption('otra_si'); ok(enMenu(s), '«Sí, gracias» → menú principal');
  s = base(); s.pickOption('otra_no'); ok(fin(s) && hay(s, '¡Gracias por usar nuestros servicios! 🙌') && hay(s, 'Que tengas un excelente día. 👋'), '«No, finalizar» → despedida');
  s = base(); s.pickOption('agente'); ok(s.waiting?.kind === 'agente', '«Hablar con agente» → agente de IA');
  ok(base().opcionesVisibles(def.nodes.find((n) => n.id === 'otra')!).map((o) => o.title).join('|') === 'Sí, gracias|No, finalizar|Hablar con agente', 'botones del documento entregado: «Sí, gracias / No, finalizar / Hablar con agente»');
  marca(s);
}
{ // asesor
  const s = conMenu(); s.pickOption('menu_4'); s.answer('asesor');
  ok(s.waiting?.kind === 'asesor' && hay(s, 'lunes a viernes, de 8:00 a. m. a 5:00 p. m.') && hay(s, 'los días festivos no se atienden solicitudes con el asesor'), 'asesor: horario y aviso de festivos');
  ok(hay(s, 'el bot guarda silencio'), 'asesor: Paula calla mientras atiende el asesor');
  ok(!s.puedeInactividad(), 'con asesor NO hay cierre por inactividad');
  const antes = s.msgs.length; s.answer('¿hay alguien?'); ok(s.waiting?.kind === 'asesor' && s.msgs.length === antes, 'mientras atiende el asesor, el texto del cliente no lo contesta el bot');
  s.asesorTermina();
  ok(hay(s, 'escribe *Hola* para volver a hablar con Paula') && fin(s), 'cuando el asesor termina: mensaje de finalización y «escribe Hola»');
  marca(s);
}

// ───────── 4. Inactividad y reactivación ─────────
console.log('4) Inactividad y reactivación');
{
  const mem = nuevaMemoria();
  const s = new FlowSim(def, { memoria: mem, vars: { politica: 'si' } }); s.start(); s.pickOption('continuar');
  ok(enMenu(s) && s.puedeInactividad(), 'en el menú se puede simular inactividad');
  s.inactividad();
  ok(hay(s, 'Tu sesión ha sido finalizada por inactividad. ⏳') && hay(s, 'escríbeme nuevamente') && fin(s), 'inactividad → aviso y cierre');
  ok(mem.reactivable === true, 'la conversación queda reactivable (≤ 24 h)');
  const r = new FlowSim(def, { memoria: mem }); r.start();
  ok(hay(r, 'Reactivación:') && enMenu(r) && !hay(r, '🔎 Encontramos un perfil'), 'vuelve a escribir dentro de 24 h: se reactiva la misma conversación y va al menú (sin repetir la verificación)');
  ok(mem.reactivable === false, 'la reactivación se consume una sola vez');
  const n = new FlowSim(def, { memoria: mem }); n.start();
  ok(en(n, 'v_confirma') && !hay(n, 'Reactivación:'), 'pasadas 24 h (o ya consumida): conversación nueva, vuelve a verificar el número');
  marca(s); marca(r); marca(n);
  const v = nuevo(); v.inactividad(); ok(fin(v) && hay(v, 'inactividad'), 'inactividad también cierra durante la verificación');
  const m = nuevo({ vars: { politica: 'si' } }); m.pickOption('continuar'); m.pickOption('menu_4'); ok(m.puedeInactividad(), 'con el agente de IA sí aplica la inactividad'); m.inactividad(); ok(fin(m), 'inactividad con el agente de IA → cierre');
  marca(v); marca(m);
  const d = new FlowSim(def, { memoria: nuevaMemoria(), vars: { reactivada: 'si' } }); d.start(); ok(enMenu(d), 'variable reactivada=si: entra directo al menú');
  marca(d);
}

// ───────── 5. Recorridos aleatorios (semilla fija) ─────────
console.log('5) Recorridos aleatorios');
let seed = 20260502;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const servicios = def.nodes.filter((n) => n.type === 'servicio').map((n) => n.id);
const WALKS = 6000;
let terminan = 0, atascados = 0, muertos = 0, pasosTot = 0;
const detalles: string[] = [];
const caminos = new Set<string>();
for (let w = 0; w < WALKS; w++) {
  const mem = nuevaMemoria(); mem.reactivable = rnd() < 0.1;
  const resultados: Record<string, 'ok' | 'sin_datos' | 'error'> = {};
  for (const id of servicios) { const r = rnd(); resultados[id] = r < 0.72 ? 'ok' : r < 0.86 ? 'sin_datos' : 'error'; }
  const vars: Record<string, string> = {};
  if (rnd() < 0.03) vars['con_asesor'] = 'si';
  if (rnd() < 0.02) vars['mantenimiento'] = 'si';
  if (rnd() < 0.15) vars['identidad'] = 'bsuid';
  if (rnd() < 0.25) vars['perfiles'] = '2';
  if (rnd() < 0.4) vars['politica'] = 'si';
  const s = new FlowSim(def, { memoria: mem, resultados, vars }); s.start();
  const traza: string[] = [];
  let paso = 0, final = false;
  for (; paso < 150; paso++) {
    const wt = s.waiting;
    if (!wt) { atascados++; detalles.push(`atascado sin espera tras ${traza.join('>')}`); break; }
    if (wt.kind === 'fin') { final = true; break; }
    const n = def.nodes.find((x) => x.id === wt.nodeId)!;
    if (wt.kind === 'menu') { const o = pick(s.opcionesVisibles(n)); traza.push(o.id); s.pickOption(o.id); }
    else if (wt.kind === 'agente') { const q = rnd(); s.answer(q < 0.35 ? 'menú' : q < 0.55 ? 'asesor' : 'consulta'); traza.push('ag'); }
    else if (wt.kind === 'asesor') { if (rnd() < 0.5) s.answer('hola?'); s.asesorTermina(); traza.push('asesor'); }
    else { atascados++; detalles.push(`espera inesperada ${wt.kind} en ${wt.nodeId}`); break; }
    if (s.puedeInactividad() && rnd() < 0.04) { traza.push('inact'); s.inactividad(); }
    if (s.msgs.some((m) => m.from === 'sys' && /no está conectada|termina aquí|Se cortó|no existe/.test(m.text))) { muertos++; detalles.push(`callejón: ${s.msgs.filter((m) => m.from === 'sys').at(-1)?.text} tras ${traza.join('>')}`); break; }
  }
  marca(s);
  if (final) { terminan++; caminos.add(traza.join('>')); }
  else if (paso >= 150) { atascados++; detalles.push(`sin terminar en 150 pasos: ${traza.slice(-8).join('>')}`); }
  pasosTot += paso;
}
console.log(`  ${WALKS} recorridos: ${terminan} llegaron a un Fin, ${atascados} atascados, ${muertos} en callejón sin salida; ${caminos.size} secuencias distintas; ${(pasosTot / WALKS).toFixed(1)} pasos de media`);
for (const d of detalles.slice(0, 8)) console.log('   ·', d);
ok(atascados === 0 && muertos === 0, 'ningún recorrido aleatorio se queda atascado ni cae en un callejón');
ok(terminan === WALKS, 'todos los recorridos llegan a un Fin');

// ───────── 6. Cobertura ─────────
const sinVisitar = pasos.filter((n) => !visitados.has(n.id));
console.log(`6) Cobertura: ${pasos.length - sinVisitar.length}/${pasos.length} nodos recorridos por el simulador${sinVisitar.length ? ' · sin visitar: ' + sinVisitar.map((n) => n.id).join(', ') : ''}`);
ok(sinVisitar.length === 0, 'el simulador pasó por todos los nodos del flujo');

console.log(`\nResultado: ${aciertos} comprobaciones correctas, ${fallos} fallidas.`);
process.exit(fallos ? 1 : 0);
