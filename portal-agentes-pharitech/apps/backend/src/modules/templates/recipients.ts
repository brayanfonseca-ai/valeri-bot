import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';

/**
 * Lectura de destinatarios desde Excel (.xlsx) o CSV. Columnas (sin importar mayúsculas ni tildes):
 *   nombre | name | nombres            -> nombre que llena {{nombre}} (opcional)
 *   telefono | celular | numero | phone | whatsapp -> obligatorio
 * Se toma la primera hoja. La fila 1 son los encabezados.
 */
export type Telefono = { ok: true; value: string } | { ok: false; error: string };

/** Colombia por defecto: 3001234567 -> 573001234567. Internacionales: +código país. */
export function normalizarTelefono(raw: unknown): Telefono {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, error: 'Sin teléfono.' };
  const intl = s.startsWith('+');
  const d = s.replace(/\D/g, '');
  if (!intl && d.length === 10 && d.startsWith('3')) return { ok: true, value: `57${d}` };
  if (d.length === 12 && d.startsWith('573')) return { ok: true, value: d };
  if (intl && d.length >= 10 && d.length <= 15) return { ok: true, value: d };
  return { ok: false, error: 'Teléfono inválido (usa 10 dígitos de celular colombiano o +código de país).' };
}

export const enmascarar = (phone: string) => `••• ••• ${phone.slice(-4)}`;

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const COL_NOMBRE = ['nombre', 'nombres', 'name', 'nombre completo'];
const COL_TEL = ['telefono', 'celular', 'numero', 'phone', 'whatsapp', 'movil', 'numero de telefono', 'numero celular'];

function celda(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((r) => r.text).join('');
    if (o.text !== undefined) return String(o.text);
    if (o.result !== undefined) return String(o.result);
  }
  // Excel guarda celulares como número: 3001234567 (sin notación científica)
  if (typeof v === 'number') return Number.isInteger(v) ? v.toFixed(0) : String(v);
  return String(v);
}

function csv(texto: string): string[][] {
  const sep = (texto.split(/\r?\n/)[0].match(/;/g)?.length ?? 0) > (texto.split(/\r?\n/)[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  return texto.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, '')));
}

export async function leerDestinatarios(buffer: Buffer, fileName: string, max: number) {
  let filas: string[][];
  if (/\.csv$/i.test(fileName)) {
    filas = csv(buffer.toString('utf8').replace(/^\uFEFF/, ''));
  } else if (/\.xlsx$/i.test(fileName)) {
    const wb = new Workbook();
    try {
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    } catch {
      throw new BadRequestException('No se pudo leer el Excel. Guárdalo como .xlsx e inténtalo de nuevo.');
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new BadRequestException('El Excel no tiene hojas.');
    filas = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = (row.values as unknown[]).slice(1).map(celda);
      filas.push(vals);
    });
  } else {
    throw new BadRequestException('Formato no soportado: usa .xlsx o .csv.');
  }
  if (filas.length < 2) throw new BadRequestException('El archivo no tiene filas: la fila 1 son los encabezados (nombre, telefono) y desde la 2 los datos.');

  const enc = filas[0].map(norm);
  const iNombre = enc.findIndex((h) => COL_NOMBRE.includes(h));
  const iTel = enc.findIndex((h) => COL_TEL.includes(h));
  if (iTel < 0) throw new BadRequestException('No encontré la columna del teléfono. Encabezados válidos: telefono, celular, numero.');

  const datos = filas.slice(1);
  if (datos.length > max) throw new BadRequestException(`El archivo tiene ${datos.length} filas; el máximo por envío es ${max}.`);
  const vistos = new Set<string>();
  const rows = datos.map((f, i) => {
    const name = iNombre >= 0 ? (f[iNombre] ?? '').trim().slice(0, 60) : '';
    const p = normalizarTelefono(f[iTel]);
    if (!p.ok) return { row: i + 2, name, phone: '', phoneMasked: String(f[iTel] ?? ''), ok: false, error: p.error };
    if (vistos.has(p.value)) return { row: i + 2, name, phone: p.value, phoneMasked: enmascarar(p.value), ok: false, error: 'Repetido en el archivo.' };
    vistos.add(p.value);
    return { row: i + 2, name, phone: p.value, phoneMasked: enmascarar(p.value), ok: true, error: null as string | null };
  });
  const valid = rows.filter((r) => r.ok).length;
  return { total: rows.length, valid, invalid: rows.length - valid, hasNameColumn: iNombre >= 0, rows };
}
