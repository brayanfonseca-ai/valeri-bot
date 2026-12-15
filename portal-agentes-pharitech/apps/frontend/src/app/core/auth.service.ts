import { Injectable, computed, inject, signal } from '@angular/core';
import { GovernanceStore, PortalUser } from '../features/config/governance.store';
import { Router } from '@angular/router';
import { ApiService } from './api.service';
import { clearToken, getToken, setToken, setUnauthorizedHandler } from './session-token';

const KEY = 'ph-session-user-id';

export type LoginResult = { ok: true } | { ok: false; reason: string };

interface LoginApiUser {
  id: string; ref: string; displayName: string; email: string | null; status: string;
  portalRoleId: string | null; homeCompanyId: string | null;
  portalRole: { id: string; ref: string; code: string; name: string; roleType: string } | null;
  homeCompany: { id: string; ref: string; code: string; name: string } | null;
}

/**
 * Sesion real contra el backend (Postgres). El login verifica contrasena en el servidor
 * (POST /auth/login, scrypt); aqui solo se guarda el id del usuario para reanudar sesion
 * al recargar. PENDIENTE (B02): cookie HttpOnly + CSRF emitida por el backend; hoy el
 * "actor" se manda en headers (X-Actor-Ref/X-Actor-Id), que cualquiera puede falsificar,
 * asi que todo permiso real debe reverificarse en el servidor antes de produccion.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly store = inject(GovernanceStore);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);

  readonly user = this.store.actor.asReadonly();
  readonly role = computed(() => (this.user() ? this.store.roleByCode(this.user()!.role) : undefined));
  readonly perms = computed(() => new Set(this.role()?.perms ?? []));

  /**
   * Promesa de la restauracion de sesion al recargar la pagina. Los guards deben esperarla
   * antes de decidir si hay sesion: sin esto, auth.user() aun vale null en el primer tick
   * (restoreSession es async) y el guard manda a /login antes de tiempo.
   */
  private readonly ready: Promise<void>;

  /** Aviso para la pantalla de login (p. ej. sesion vencida). Se muestra una sola vez. */
  private notice = '';

  constructor() {
    sessionStorage.removeItem(KEY); // clave antigua (solo guardaba el id, sin token)
    setUnauthorizedHandler(() => this.expire());
    this.ready = getToken() ? this.restoreSession() : Promise.resolve();
  }

  takeNotice() {
    const n = this.notice;
    this.notice = '';
    return n;
  }

  /** El backend respondio 401: se descarta la sesion y se lleva al login con aviso. */
  private expire() {
    const hadSession = !!this.store.actor() || !!getToken();
    this.logout(false);
    if (hadSession) this.notice = 'Tu sesión venció, inicia sesión de nuevo.';
    if (this.router.url !== '/login') void this.router.navigateByUrl('/login');
  }

  /** Los guards deben "esperar" esto antes de leer user(). */
  whenReady() {
    return this.ready;
  }

  /** Si hay token guardado, se valida con /auth/me antes de dar la sesion por buena. */
  private async restoreSession() {
    try {
      const { data } = await this.api.get<{ data: LoginApiUser }>('/auth/me');
      await this.setActor(data);
    } catch {
      this.notice = this.notice || 'Tu sesión venció, inicia sesión de nuevo.';
      clearToken();
    }
  }

  can(perm?: string | string[]) {
    if (!perm) return true;
    const list = Array.isArray(perm) ? perm : [perm];
    return list.some((p) => this.perms().has(p));
  }

  /** Acceso efectivo del usuario actual a un agente (segun politicas de acceso). */
  agentAccess(agentCode: string) {
    const u = this.user();
    return u ? this.store.agentAccess(u, agentCode) : { allowed: false, code: 'NO_SESSION', reason: 'Sin sesión.', origin: '—', steps: [] };
  }

  async login(email: string, password: string): Promise<LoginResult> {
    try {
      const { data } = await this.api.post<{ data: { token: string; expiresAt: string; user: LoginApiUser } }>('/auth/login', { email, password });
      setToken(data.token, data.expiresAt);
      await this.setActor(data.user);
      return { ok: true };
    } catch (err) {
      const reason = (err as { error?: { message?: string } })?.error?.message ?? 'Correo o contraseña incorrectos.';
      return { ok: false, reason };
    }
  }

  private async setActor(data: LoginApiUser) {
    const u: PortalUser = {
      id: data.id,
      ref: data.ref,
      name: data.displayName,
      email: data.email ?? '',
      role: data.portalRole?.code ?? '',
      company: data.homeCompany?.code ?? '',
      status: data.status === 'ACTIVE' ? 'Activo' : data.status === 'SUSPENDED' ? 'Suspendido' : 'Pendiente',
      lastAccess: new Date().toLocaleString('es-CO'),
    };
    this.api.setActor(u.ref, u.id);
    await this.store.loadFromApi();
    this.store.actor.set(u);
  }

  logout(notifyBackend = true) {
    // Aviso al backend (sin estado); no importa si falla.
    if (notifyBackend && getToken()) void this.api.post('/auth/logout', {}).catch(() => undefined);
    this.store.actor.set(null);
    this.api.clearActor();
    this.api.clearBlobs();
    clearToken();
  }
}
