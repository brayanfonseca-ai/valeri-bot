/**
 * Prueba rápida del simulador SIN navegador ni Angular:
 *   npx tsx apps/frontend/src/app/features/desarrollo/flow-sim.check.ts [ruta-al-json]
 * Recorre el flujo de Valeri (database/flujos/valeri-flujo-completo.json) con escenarios dirigidos y con
 * recorridos aleatorios con semilla fija, y comprueba que ningún camino se queda atascado ni queda un nodo huérfano.
 * Sale con código 1 si algo falla.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FlowDef, validate } from './flow-model';
import { CODIGO_OTP_SIMULADO, FlowSim, SimOpciones, nuevaMemoria } from './flow-sim';

const ruta = process.argv[2] ?? resolve(__dirname, '../../../../../../database/flujos/valeri-flujo-completo.json');
const def: FlowDef = JSON.parse(readFileSync(ruta, 'utf8')).definicion;

let fallos = 0;
let aciertos = 0;
const ok = (cond: boolean, msg: string) => { if (cond) aciertos++; else { fallos++; console.log('  ✗ FALLA:', msg); } };
const visitados = new Set<string>();
const bot = (s: FlowSim) => s.msgs.filter((m) => m.from === 'bot').map((m) => m.text);
const ultimoBot = (s: FlowSim) => bot(s).at(-1) ?? '';
const hay = (s: FlowSim, t: string) => s.msgs.some((m) => m.text.includes(t));
const fin = (s: FlowSim) => s.waiting?.kind === 'fin';
const nuevo = (o: SimOpciones = {}) => { const s = new FlowSim(def, { memoria: nuevaMemoria(), ...o }); s.start(); return s; };
const fin1 = (s: FlowSim) => { s.waiting && visitados.size; s.visited.forEach((v) => visitados.add(v)); };
const menuTitulo = '📋 *Menú principal*';
const enMenu = (s: FlowSim) => s.waiting?.kind === 'menu' && s.waiting.nodeId === 'menu';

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
const sinTexto = JSON.stringify(def);
ok(!/EAA[A-Za-z0-9]{40,}|eyJ[\w-]{10,}\.|AKIA[0-9A-Z]{16}/.test(sinTexto), 'sin tokens con forma de credencial');
const meta = def.nodes.find((n) => n.type === 'meta')!;
ok(/PENDIENTE/.test(meta.data['phoneNumberId']) && /PENDIENTE/.test(meta.data['wabaId']), 'Phone Number ID y WABA ID son marcadores (no ids reales)');

// ───────── 2. Escenarios dirigidos ─────────
console.log('2) Escenarios dirigidos');
{ // usuario nuevo: autenticación completa
  const s = nuevo();
  ok(s.waiting?.nodeId === 'aut_bienvenida', 'usuario nuevo: llega a la bienvenida con botón «Ingresar mis datos»');
  s.pickOption('ingresar'); ok(s.waiting?.nodeId === 'aut_cedula', 'pide la cédula');
  s.answer('12ab'); ok(s.waiting?.nodeId === 'aut_invalido' || hay(s, 'No pude reconocer esos datos'), 'cédula inválida → «No pude reconocer esos datos»');
  ok(s.waiting?.nodeId === 'aut_cedula', 'y la vuelve a pedir');
  s.answer('1023456789'); ok(s.waiting?.nodeId === 'aut_celular', 'pide el celular');
  s.answer('300 123 4567'); ok(s.waiting?.nodeId === 'aut_confirma', 'celular con espacios es válido → pide confirmar');
  ok(hay(s, '• Cédula: *1023456789*') && hay(s, '• Celular registrado: *300 123 4567*'), 'resumen con los datos escritos');
  s.pickOption('no'); ok(hay(s, 'Sin problema, volvamos a ingresarlos') && s.waiting?.nodeId === 'aut_cedula', '«No, corregir» → vuelve a pedir datos');
  s.answer('1023456789'); s.answer('+573001234567'); s.pickOption('si');
  ok(s.waiting?.nodeId === 'aut_empresa', '«Sí, correctos» → lista de empresas');
  ok(s.opcionesVisibles(def.nodes.find((n) => n.id === 'aut_empresa')!).length === 6, 'la lista tiene las 6 empresas');
  s.pickOption('emp2'); ok(s.waiting?.kind === 'otp', 'tras elegir empresa → espera el código OTP');
  s.answer('12'); ok(s.waiting?.kind === 'otp' && hay(s, 'Escribe solo los 6 números'), 'código con formato malo se rechaza y sigue esperando');
  s.answer(CODIGO_OTP_SIMULADO);
  ok(hay(s, '✅ ¡Listo! Verifiqué tu identidad') && enMenu(s), 'código correcto → «Verifiqué tu identidad» y Menú principal');
  ok(s.memoria.autenticado, 'queda recordado como verificado');
  fin1(s);
  // ya autenticado (misma memoria)
  const s2 = new FlowSim(def, { memoria: s.memoria }); s2.start();
  ok(enMenu(s2) && !hay(s2, 'Ingresar mis datos'), 'usuario ya autenticado: va directo al menú, sin pedir datos');
  fin1(s2);
}
{ // fallos del OTP
  let s = nuevo(); const aOtp = (x: FlowSim) => { x.pickOption('ingresar'); x.answer('1023456789'); x.answer('3001234567'); x.pickOption('si'); x.pickOption('emp1'); };
  aOtp(s); s.answer('000000');
  ok(hay(s, '❌ El código no es correcto') && fin(s), 'código incorrecto → cierra la sesión (Fin)'); fin1(s);
  s = nuevo(); aOtp(s); s.expirarOtp();
  ok(hay(s, '⌛ El código venció') && fin(s), 'código vencido → Fin'); fin1(s);
  const mem = nuevaMemoria();
  for (let i = 1; i <= 3; i++) { s = new FlowSim(def, { memoria: mem }); s.start(); aOtp(s); s.answer('000000'); }
  ok(hay(s, '🔒 Por seguridad bloqueamos') && fin(s) && mem.intentosOtp === 3, 'tras 3 intentos fallidos → bloqueado (Gestión Humana)'); fin1(s);
  s = nuevo({ resultados: { aut_identificar: 'sin_datos' } }); s.pickOption('ingresar'); s.answer('1023456789'); s.answer('3001234567'); s.pickOption('si'); s.pickOption('emp3');
  ok(hay(s, 'no encontré un registro') && hay(s, 'Gestión Humana') && fin(s), 'no registrado → mensaje de Gestión Humana y Fin'); fin1(s);
  s = nuevo({ resultados: { aut_identificar: 'error' } }); s.pickOption('ingresar'); s.answer('1023456789'); s.answer('3001234567'); s.pickOption('si'); s.pickOption('emp3');
  ok(hay(s, 'Tuve un problema para verificar') && fin(s), 'falla del autenticador → mensaje de reintento'); fin1(s);
  s = nuevo({ vars: { con_asesor: 'si' } });
  ok(hay(s, '🔇') && fin(s) && bot(s).length === 1, 'conversación con asesor: el bot no responde (silencio)'); fin1(s);
}
const autenticado = () => { const m = nuevaMemoria(); m.autenticado = true; return m; };
const conMenu = (o: SimOpciones = {}) => { const s = new FlowSim(def, { memoria: autenticado(), ...o }); s.start(); return s; };
{ // menú: 8 opciones visibles, 9 para autorizados
  const m = def.nodes.find((n) => n.id === 'menu')!;
  const sin = conMenu(); const con = conMenu({ autorizado: true });
  ok(sin.opcionesVisibles(m).length === 8 && !sin.opcionesVisibles(m).some((o) => o.id === 'menu_agente_prueba'), 'menú: 8 opciones para un usuario normal (sin «Agente de prueba»)');
  ok(con.opcionesVisibles(m).length === 9, 'menú: 9 opciones para un número autorizado (con «Agente de prueba»)');
  ok(bot(sin)[0].startsWith(menuTitulo), 'el menú muestra el título «📋 Menú principal»');
}
const otra = (s: FlowSim) => s.waiting?.nodeId === 'otra';
{ // 1 comprobante
  const s = conMenu(); s.pickOption('comprobante'); s.pickOption('a2026'); s.pickOption('m3');
  ok(hay(s, '⏳ Estoy buscando tu comprobante de pago de *Marzo 2026*') && hay(s, '📎 Comprobante_de_pago_2026-Marzo.pdf'), 'comprobante: año → mes → PDF');
  ok(otra(s), 'comprobante: termina en «¿Deseas realizar otra consulta?»'); fin1(s);
  const n = conMenu({ resultados: { comp_etl: 'sin_datos' } }); n.pickOption('comprobante'); n.pickOption('a2025'); n.pickOption('m1');
  ok(hay(n, 'No encontré tu comprobante de pago de *Enero 2025*') && otra(n), 'comprobante sin liquidar → aviso y «otra consulta»'); fin1(n);
  const e = conMenu({ servicio: 'error' }); e.pickOption('comprobante'); e.pickOption('a2024'); e.pickOption('m2');
  ok(hay(e, 'Tuve un problema para consultar') && otra(e), 'comprobante con error del ETL → mensaje de error y «otra consulta»'); fin1(e);
}
{ // 2 días
  const s = conMenu(); s.pickOption('dias_vacaciones');
  ok(hay(s, '🌴 Tienes *12 días*') && otra(s), 'días de vacaciones: muestra el saldo y pregunta «otra consulta»'); fin1(s);
}
{ // 3 solicitar
  const s = conMenu(); s.pickOption('solicitar_vacaciones');
  ok(s.waiting?.nodeId === 'sol_dias' && hay(s, 'Tienes *12 días* disponibles'), 'solicitar: pregunta cuántos días con el saldo');
  s.pickOption('d5'); ok(s.waiting?.kind === 'fecha', 'pide la fecha de inicio (calendario)'); s.elegirFecha();
  ok(s.waiting?.nodeId === 'sol_resumen' && hay(s, 'Fecha de inicio: *lunes 3 de agosto de 2026*'), 'resumen con días y fecha');
  s.pickOption('editar'); ok(s.waiting?.kind === 'fecha', '«Editar fecha» → vuelve al calendario'); s.elegirFecha();
  s.pickOption('confirmar'); ok(hay(s, '¡Tu solicitud de vacaciones ha sido exitosa!') && otra(s), 'Confirmar → solicitud exitosa → «otra consulta»'); fin1(s);
  const c = conMenu(); c.pickOption('solicitar_vacaciones'); c.pickOption('d1'); c.elegirFecha(); c.pickOption('cancelar');
  ok(hay(c, 'cancelé la solicitud') && otra(c), 'Cancelar → «No se envió nada a Recursos Humanos»'); fin1(c);
  const z = conMenu({ vars: { saldo: '0' } }); z.pickOption('solicitar_vacaciones');
  ok(hay(z, 'no tienes días de vacaciones disponibles') && otra(z), 'sin saldo → aviso de que no hay días'); fin1(z);
  const r = conMenu({ resultados: { sol_registrar: 'sin_datos' } }); r.pickOption('solicitar_vacaciones'); r.pickOption('d2'); r.elegirFecha(); r.pickOption('confirmar');
  ok(hay(r, '❌ Buk no aceptó') && otra(r), 'Buk rechaza → mensaje con la opción de reintentar'); fin1(r);
}
{ // 4 certificado
  const s = conMenu(); s.pickOption('certificado');
  ok(hay(s, '📎 Certificado_laboral.pdf') && hay(s, 'Tu certificado laboral de Transportes Vigía') && otra(s), 'certificado: genera el PDF → «otra consulta»'); fin1(s);
  const n = conMenu({ resultados: { cert_etl: 'sin_datos' } }); n.pickOption('certificado');
  ok(hay(n, 'faltan algunos de tus datos') && otra(n), 'certificado con datos incompletos → Recursos Humanos'); fin1(n);
}
{ // 5 agente, 6 vial, 7 prueba
  for (const [id, saludo, salida] of [['agente', 'Hola, soy Valeri', 'salimos de la conversación con Valeri'], ['novedades_viales', 'Novedades viales', 'salimos de Novedades viales'], ['menu_agente_prueba', 'agente de prueba', 'salimos del agente de prueba']] as const) {
    const s = conMenu({ autorizado: true }); s.pickOption(id);
    ok(s.waiting?.kind === 'agente' && hay(s, saludo), `${id}: entra al chat con el agente`);
    s.answer('de Bogotá a Medellín'); ok(s.waiting?.kind === 'agente' && hay(s, '[simulado]'), `${id}: el agente responde y el ciclo continúa`);
    s.answer('otra pregunta'); ok(s.waiting?.kind === 'agente', `${id}: segunda pregunta en el mismo ciclo`);
    s.answer('menú'); ok(hay(s, salida) && enMenu(s), `${id}: «menú» → mensaje de salida y vuelve al menú`); fin1(s);
  }
  const s = conMenu(); s.pickOption('agente'); s.answer('Salir'); ok(enMenu(s), '«salir» también vuelve al menú');
}
{ // 8 cierre de jornada
  const s = conMenu(); s.pickOption('cierre_jornada'); s.pickOption('olvido');
  ok(hay(s, 'Listo, tu jornada quedó finalizada a las 18:42') && fin(s), 'cierre de jornada «Se me olvidó» → finaliza'); fin1(s);
  const e = conMenu(); e.pickOption('cierre_jornada'); e.pickOption('error');
  ok(e.waiting?.nodeId === 'cj_captura' && hay(e, 'escribe NO'), '«Error al marcar» → pide captura o NO'); e.answer('NO');
  ok(hay(e, 'jornada quedó finalizada') && fin(e), 'con NO → finaliza'); fin1(e);
  const d = conMenu({ resultados: { cj_queos: 'sin_datos' } }); d.pickOption('cierre_jornada'); d.pickOption('afan');
  ok(hay(d, 'No encontramos tu documento en QUEOS'), 'documento no está en QUEOS → mensaje'); fin1(d);
  const f = conMenu({ resultados: { cj_queos: 'error' } }); f.pickOption('cierre_jornada'); f.pickOption('afan');
  ok(hay(f, 'No pudimos finalizar tu jornada por WhatsApp'), 'falla de QUEOS → mensaje'); fin1(f);
}
{ // 9 asesor
  const s = conMenu(); s.pickOption('agente_humano');
  ok(hay(s, 'Horario de atención:') && hay(s, 'lunes a viernes, de 8:00 a. m. a 5:00 p. m.') && s.waiting?.kind === 'asesor', 'asesor: horario y bot en silencio');
  ok(!s.puedeInactividad(), 'con asesor NO hay cierre por inactividad');
  s.asesorTermina(); ok(enMenu(s), 'cuando el asesor termina, vuelve al menú'); fin1(s);
}
{ // otra consulta
  const base = () => { const s = conMenu(); s.pickOption('dias_vacaciones'); return s; };
  let s = base(); s.pickOption('si'); ok(enMenu(s), '«Sí, gracias» → Menú principal');
  s = base(); s.pickOption('fin'); ok(hay(s, '¡Gracias por usar Valeri!') && fin(s), '«No, finalizar» → despedida');
  s = base(); s.pickOption('agente'); ok(s.waiting?.nodeId === 'agente', '«Hablar con agente» → agente'); fin1(s);
}
{ // inactividad
  const s = conMenu(); ok(s.puedeInactividad(), 'en el menú se puede simular inactividad'); s.inactividad();
  ok(hay(s, 'sesión ha sido finalizada por inactividad') && fin(s), 'inactividad → aviso y cierre'); fin1(s);
  const o = new FlowSim(def, { memoria: nuevaMemoria() }).start(); o.pickOption('ingresar'); o.inactividad();
  ok(fin(o) && !o.memoria.autenticado, 'inactividad en plena autenticación: se descarta lo que quedó a medias'); fin1(o);
  const r = new FlowSim(def, { memoria: autenticado() }).start();
  ok(enMenu(r), 'tras la inactividad, un usuario ya verificado vuelve directo al menú'); fin1(r);
}

// ───────── 3. Recorridos aleatorios (semilla fija) ─────────
console.log('3) Recorridos aleatorios');
let seed = 20260501;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const WALKS = 4000;
let terminan = 0, atascados = 0, muertos = 0, pasosTot = 0;
const detalles: string[] = [];
const caminos = new Set<string>();
for (let w = 0; w < WALKS; w++) {
  const mem = nuevaMemoria(); mem.autenticado = rnd() < 0.4;
  const r = rnd();
  const opts: SimOpciones = { memoria: mem, autorizado: rnd() < 0.5, servicio: r < 0.7 ? 'ok' : r < 0.85 ? 'sin_datos' : 'error', vars: rnd() < 0.03 ? { con_asesor: 'si' } : {} };
  const s = new FlowSim(def, opts); s.start();
  const traza: string[] = [];
  let paso = 0, final = false;
  for (; paso < 120; paso++) {
    const wt = s.waiting;
    if (!wt) { atascados++; detalles.push(`atascado sin espera tras ${traza.join('>')}`); break; }
    if (wt.kind === 'fin') { final = true; break; }
    const n = def.nodes.find((x) => x.id === wt.nodeId)!;
    if (wt.kind === 'menu') { const o = pick(s.opcionesVisibles(n)); traza.push(o.id); s.pickOption(o.id); }
    else if (wt.kind === 'pregunta') { const f = n.data['formato']; const bueno = f === 'cedula' ? '1023456789' : f === 'celular' ? '3001234567' : 'respuesta'; const t = rnd() < 0.25 ? 'zz' : bueno; traza.push('q:' + t); s.answer(t); }
    else if (wt.kind === 'otp') { const q = rnd(); if (q < 0.5) s.answer(CODIGO_OTP_SIMULADO); else if (q < 0.85) s.answer('000000'); else s.expirarOtp(); traza.push('otp'); }
    else if (wt.kind === 'fecha') { s.elegirFecha(); traza.push('fecha'); }
    else if (wt.kind === 'agente') { s.answer(rnd() < 0.5 ? 'menú' : 'consulta'); traza.push('ag'); }
    else if (wt.kind === 'asesor') { s.asesorTermina(); traza.push('asesor'); }
    if (s.puedeInactividad() && rnd() < 0.04) { traza.push('inact'); s.inactividad(); }
    if (s.msgs.some((m) => m.from === 'sys' && /no está conectada|termina aquí|Se cortó|no existe/.test(m.text))) { muertos++; detalles.push(`callejón: ${s.msgs.filter((m) => m.from === 'sys').at(-1)?.text} tras ${traza.join('>')}`); break; }
  }
  s.visited.forEach((x) => visitados.add(x));
  if (final) { terminan++; caminos.add(traza.filter((t) => !t.startsWith('q:')).join('>')); }
  else if (paso >= 120) { atascados++; detalles.push(`sin terminar en 120 pasos: ${traza.slice(-8).join('>')}`); }
  pasosTot += paso;
}
console.log(`  ${WALKS} recorridos: ${terminan} llegaron a un Fin, ${atascados} atascados, ${muertos} en callejón sin salida; ${caminos.size} secuencias distintas; ${(pasosTot / WALKS).toFixed(1)} pasos de media`);
for (const d of detalles.slice(0, 8)) console.log('   ·', d);
ok(atascados === 0 && muertos === 0, 'ningún recorrido aleatorio se queda atascado ni cae en un callejón');
ok(terminan > WALKS * 0.5, 'la mayoría de los recorridos termina en un Fin');

// ───────── 4. Cobertura ─────────
const sinVisitar = pasos_(def).filter((n) => !visitados.has(n.id));
function pasos_(d: FlowDef) { return d.nodes.filter((n) => n.type !== 'nota'); }
console.log(`4) Cobertura: ${pasos_(def).length - sinVisitar.length}/${pasos_(def).length} nodos recorridos por el simulador${sinVisitar.length ? ' · sin visitar: ' + sinVisitar.map((n) => n.id).join(', ') : ''}`);
ok(sinVisitar.length === 0, 'el simulador pasó por todos los nodos del flujo');

console.log(`\nResultado: ${aciertos} comprobaciones correctas, ${fallos} fallidas.`);
process.exit(fallos ? 1 : 0);
