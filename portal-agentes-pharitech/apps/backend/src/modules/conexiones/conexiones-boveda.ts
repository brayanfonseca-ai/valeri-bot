import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Bóveda de secretos de las conexiones: AES-256-GCM con la clave de CONEXIONES_CLAVE (32 bytes, base64 o hex).
 * Formato guardado (texto): `v1:<iv base64>:<tag base64>:<ciphertext base64>`. El AAD es el id de la conexión,
 * de modo que un secreto copiado a otra fila no se puede descifrar.
 * Nunca registrar ni devolver lo que entra o sale de aquí.
 */
export const MSG_BOVEDA_NO_CONFIGURADA = 'La bóveda de conexiones no está configurada (CONEXIONES_CLAVE)';
const VERSION = 'v1';

/** Clave de 32 bytes o null si falta. Si está pero es inválida, error (configuración rota del servidor). */
export function claveBoveda(): Buffer | null {
  const raw = (process.env.CONEXIONES_CLAVE ?? '').trim();
  if (!raw) return null;
  let k: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) k = Buffer.from(raw, 'hex');
  else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) k = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  else k = Buffer.alloc(0);
  if (k.length !== 32) throw new InternalServerErrorException('CONEXIONES_CLAVE debe tener 32 bytes (base64 o hex).');
  return k;
}

export function bovedaConfigurada(): boolean {
  try {
    return claveBoveda() !== null;
  } catch {
    return false;
  }
}

export function cifrarSecretos(secretos: Record<string, string>, aad: string): string {
  const k = claveBoveda();
  if (!k) throw new BadRequestException(MSG_BOVEDA_NO_CONFIGURADA);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([c.update(JSON.stringify(secretos), 'utf8'), c.final()]);
  return [VERSION, iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

export function descifrarSecretos(blob: string | null | undefined, aad: string): Record<string, string> {
  if (!blob) return {};
  const k = claveBoveda();
  if (!k) throw new BadRequestException(MSG_BOVEDA_NO_CONFIGURADA);
  const [v, iv, tag, ct] = blob.split(':');
  if (v !== VERSION || !iv || !tag || ct === undefined) throw new InternalServerErrorException('Formato de secreto desconocido.');
  try {
    const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
    d.setAAD(Buffer.from(aad, 'utf8'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    const txt = Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
    const obj = JSON.parse(txt) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(obj).filter(([, x]) => typeof x === 'string')) as Record<string, string>;
  } catch {
    // Sin detalle: puede ser otra clave o un dato alterado.
    throw new BadRequestException('No se pudieron descifrar los secretos de la conexión (¿cambió CONEXIONES_CLAVE?).');
  }
}
