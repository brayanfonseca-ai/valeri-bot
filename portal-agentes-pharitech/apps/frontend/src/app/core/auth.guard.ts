import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { agentByCode } from './catalog';
import { CONSOLAS, ULTIMA_CONSOLA } from '../features/agents/agent-switcher';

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

/**
 * "Conversaciones": abre directamente la bandeja del agente (la última usada, o la primera a la que
 * el usuario tiene acceso por sus políticas). Sin ninguna autorizada, vuelve al catálogo con el motivo.
 */
export const conversationsGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  const permitidas = [...CONSOLAS].filter((c) => auth.agentAccess(c).allowed);
  const ultima = localStorage.getItem(ULTIMA_CONSOLA) ?? '';
  const destino = permitidas.includes(ultima) ? ultima : permitidas[0];
  if (destino) return router.createUrlTree(['/agentes', destino]);
  return router.createUrlTree(['/agentes'], { queryParams: { denegado: [...CONSOLAS][0] } });
};

/** Bloquea la ficha de un agente si las politicas de acceso no lo conceden al usuario actual. */
/**
 * Ficha del agente: entra quien lo CONSUME (política de acceso) o quien lo ADMINISTRA.
 * Administra: SUPERADMIN; o la empresa del usuario está entre las administradoras; o, si el agente
 * aún no tiene administradoras, un rol con permiso de gestión de agentes. El backend vuelve a validar cada cambio.
 */
export const fichaGuard: CanActivateFn = async (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  const code = route.paramMap.get('code') ?? '';
  if (auth.agentAccess(code).allowed) return true;
  const u = auth.user();
  if (u?.role === 'SUPERADMIN') return true;
  const admins = agentByCode(code)?.adminCompanies ?? [];
  const gestiona = auth.can(['agents.update', 'agents.suspend', 'agents.delete']);
  const administra = admins.length ? admins.some((x) => x.code === u?.company) && gestiona : gestiona;
  return administra ? true : router.createUrlTree(['/agentes'], { queryParams: { denegado: code } });
};

export const agentGuard: CanActivateFn = async (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  const agent = (route.data?.['agent'] as string | undefined) ?? route.paramMap.get('code') ?? '';
  const d = auth.agentAccess(agent);
  return d.allowed ? true : router.createUrlTree(['/agentes'], { queryParams: { denegado: agent } });
};
