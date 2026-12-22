import { Pipe, PipeTransform } from '@angular/core';

/**
 * Formato único de fechas del portal: es-CO, 24 horas, zona America/Bogota.
 *
 *   fechaHora(x)     -> 22/12/2025 14:51
 *   fechaHoraSeg(x)  -> 22/12/2025 14:51:25
 *   fecha(x)         -> 22/12/2025
 *   hace(x)          -> "hace 5 min", "ayer", "hace 3 d"
 *
 * En plantillas: {{ valor | fecha }} (= fechaHora), {{ valor | fecha: 'seg' }}, {{ valor | fecha: 'fecha' }},
 * {{ valor | fecha: 'hace' }}. Admite Date, ISO string, epoch en ms, null y undefined (devuelven «—»).
 */
export type FechaEntrada = Date | string | number | null | undefined;
export type FechaModo = 'fechaHora' | 'seg' | 'fechaHoraSeg' | 'fecha' | 'hace';

export const ZONA_HORARIA = 'America/Bogota';
export const LOCALE_FECHA = 'es-CO';
const VACIO = '—';

const fmt = new Intl.DateTimeFormat(LOCALE_FECHA, {
  timeZone: ZONA_HORARIA, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function aDate(v: FechaEntrada): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function partes(d: Date) {
  const o: Record<string, string> = {};
  for (const p of fmt.formatToParts(d)) o[p.type] = p.value;
  // Algunos motores devuelven "24" a medianoche aun con h23.
  const hh = o['hour'] === '24' ? '00' : o['hour'];
  return { dd: o['day'], mm: o['month'], yyyy: o['year'], hh, mi: o['minute'], ss: o['second'] };
}

/** dd/MM/yyyy */
export function fecha(v: FechaEntrada): string {
  const d = aDate(v);
  if (!d) return VACIO;
  const p = partes(d);
  return `${p.dd}/${p.mm}/${p.yyyy}`;
}

/** dd/MM/yyyy HH:mm */
export function fechaHora(v: FechaEntrada): string {
  const d = aDate(v);
  if (!d) return VACIO;
  const p = partes(d);
  return `${p.dd}/${p.mm}/${p.yyyy} ${p.hh}:${p.mi}`;
}

/** dd/MM/yyyy HH:mm:ss */
export function fechaHoraSeg(v: FechaEntrada): string {
  const d = aDate(v);
  if (!d) return VACIO;
  const p = partes(d);
  return `${p.dd}/${p.mm}/${p.yyyy} ${p.hh}:${p.mi}:${p.ss}`;
}

/** Tiempo relativo en español: «ahora», «hace 5 min», «hace 3 h», «ayer», «hace 4 d». Pasado 30 días, la fecha. */
export function hace(v: FechaEntrada, ahora: number = Date.now()): string {
  const d = aDate(v);
  if (!d) return VACIO;
  const seg = Math.round((ahora - d.getTime()) / 1000);
  if (seg < 45) return 'ahora';
  const min = Math.round(seg / 60);
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const dias = Math.round(h / 24);
  if (dias === 1) return 'ayer';
  if (dias <= 30) return `hace ${dias} d`;
  return fecha(d);
}

@Pipe({ name: 'fecha' })
export class FechaPipe implements PipeTransform {
  transform(v: FechaEntrada, modo: FechaModo = 'fechaHora'): string {
    switch (modo) {
      case 'seg':
      case 'fechaHoraSeg': return fechaHoraSeg(v);
      case 'fecha': return fecha(v);
      case 'hace': return hace(v);
      default: return fechaHora(v);
    }
  }
}
