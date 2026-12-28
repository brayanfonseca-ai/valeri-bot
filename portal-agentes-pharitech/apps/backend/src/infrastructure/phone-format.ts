/**
 * Teléfono COMPLETO y legible para las consolas de conversación (los asesores necesitan ver el número).
 * "573209856416" | "+573209856416" -> "+57 320 985 6416". Otros países: "+" + dígitos.
 * Identificadores que no son teléfono (correo, id) se devuelven tal cual.
 * Las bitácoras de auditoría siguen usando versiones enmascaradas; esto es solo para mostrar en pantalla.
 */
export function formatPhone(v: string | null | undefined): string {
  const raw = (v ?? '').trim();
  if (!raw) return '—';
  const d = raw.replace(/\D/g, '');
  if (!d || d.length < 7 || /[a-z@]/i.test(raw)) return raw;
  if (d.length === 12 && d.startsWith('57')) return `+57 ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  if (d.length === 10 && d.startsWith('3')) return `+57 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
  return `+${d}`;
}
