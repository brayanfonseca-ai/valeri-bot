import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

// Los guards son solo experiencia de usuario; la seguridad real se aplica en el backend.
// Todos esperan whenReady() antes de decidir: al recargar la pagina, restoreSession() es
// async (llama a la API), y sin esta espera el guard veria user()=null y mandaria a /login
// aunque la sesion sea valida.
export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  return auth.user() ? true : router.createUrlTree(['/login']);
};

/** Bloquea la ruta si el rol actual no tiene ninguno de los permisos de data.perm. */
export const permGuard: CanActivateFn = async (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  const perm = route.data?.['perm'] as string | string[] | undefined;
  return auth.can(perm) ? true : router.createUrlTree(['/inicio']);
};

/** Solo el Superadministrador (Archivo). El backend lo vuelve a exigir con X-Actor-Id. */
export const superadminGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  return auth.user()?.role === 'SUPERADMIN' ? true : router.createUrlTree(['/inicio']);
};

/** Bloquea la ficha de un agente si las politicas de acceso no lo conceden al usuario actual. */
export const agentGuard: CanActivateFn = async (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  const agent = (route.data?.['agent'] as string | undefined) ?? route.paramMap.get('code') ?? '';
  const d = auth.agentAccess(agent);
  return d.allowed ? true : router.createUrlTree(['/agentes'], { queryParams: { denegado: agent } });
};
