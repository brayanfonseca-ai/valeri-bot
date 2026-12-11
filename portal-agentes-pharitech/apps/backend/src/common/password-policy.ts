import { BadRequestException } from '@nestjs/common';

/**
 * Política de contraseñas del portal (la misma que muestra la pantalla de usuarios):
 * mínimo 10 caracteres, al menos una mayúscula, una minúscula, un número y un símbolo,
 * sin espacios y sin contener la parte local del correo del usuario.
 * Devuelve la lista de reglas que NO se cumplen (vacía = válida).
 */
export function passwordProblems(password: string, email?: string): string[] {
  const p = String(password ?? '');
  const problems: string[] = [];
  if (p.length < 10) problems.push('Debe tener al menos 10 caracteres.');
  if (p.length > 128) problems.push('No puede tener más de 128 caracteres.');
  if (!/[A-ZÁÉÍÓÚÑ]/.test(p)) problems.push('Debe incluir al menos una letra mayúscula.');
  if (!/[a-záéíóúñ]/.test(p)) problems.push('Debe incluir al menos una letra minúscula.');
  if (!/\d/.test(p)) problems.push('Debe incluir al menos un número.');
  if (!/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ\s]/.test(p)) problems.push('Debe incluir al menos un símbolo (por ejemplo # $ % & * ! ?).');
  if (/\s/.test(p)) problems.push('No puede contener espacios.');
  const local = String(email ?? '').split('@')[0]?.trim().toLowerCase();
  if (local && local.length >= 3 && p.toLowerCase().includes(local)) problems.push('No puede contener tu correo.');
  return problems;
}

/** Lanza 400 con la lista de reglas que faltan. */
export function assertStrongPassword(password: string, email?: string): void {
  const problems = passwordProblems(password, email);
  if (problems.length) throw new BadRequestException(problems);
}
