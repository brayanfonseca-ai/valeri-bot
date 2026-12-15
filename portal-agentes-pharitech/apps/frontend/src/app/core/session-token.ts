/**
 * Token de sesion (JWT) del portal. Vive en sessionStorage: se pierde al cerrar la pestana o el
 * navegador. Ademas guarda la caducidad que informo el backend y la respeta aqui tambien.
 */
const KEY_TOKEN = 'ph-session-token';
const KEY_EXP = 'ph-session-token-exp';

let onUnauthorized: (() => void) | null = null;

export function getToken(): string {
  try {
    const t = sessionStorage.getItem(KEY_TOKEN);
    if (!t) return '';
    const exp = Date.parse(sessionStorage.getItem(KEY_EXP) ?? '');
    if (!Number.isNaN(exp) && Date.now() >= exp) {
      clearToken();
      return '';
    }
    return t;
  } catch {
    return '';
  }
}

export function setToken(token: string, expiresAt: string) {
  sessionStorage.setItem(KEY_TOKEN, token);
  sessionStorage.setItem(KEY_EXP, expiresAt);
}

export function clearToken() {
  try {
    sessionStorage.removeItem(KEY_TOKEN);
    sessionStorage.removeItem(KEY_EXP);
  } catch { /* sin almacenamiento */ }
}

/** AuthService registra aqui que hacer cuando el backend responde 401. */
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export function notifyUnauthorized() {
  onUnauthorized?.();
}
