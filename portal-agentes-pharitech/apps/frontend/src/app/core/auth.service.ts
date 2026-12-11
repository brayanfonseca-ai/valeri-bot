import { Injectable, computed, inject, signal } from '@angular/core';
import { GovernanceStore, PortalUser } from '../features/config/governance.store';
import { ApiService } from './api.service';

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

  readonly user = this.store.actor.asReadonly();
  readonly role = computed(() => (this.user() ? this.store.roleByCode(this.user()!.role) : undefined));
  readonly perms = computed(() => new Set(this.role()?.perms ?? []));

  /**
   * Promesa de la restauracion de sesion al recargar la pagina. Los guards deben esperarla
   * antes de decidir si hay sesion: sin esto, auth.user() aun vale null en el primer tick
   * (restoreSession es async) y el guard manda a /login antes de tiempo.
   */
  private readonly ready: Promise<void>;

  constructor() {
    const savedId = sessionStorage.getItem(KEY);
    this.ready = savedId ? this.restoreSession(savedId) : Promise.resolve();
  }

  /** Los guards deben "esperar" esto antes de leer user(). */
  whenReady() {
    return this.ready;
  }

  private async restoreSession(userId: string) {
    try {
      const { data } = await this.api.get<{ data: LoginApiUser }>(`/admin/users/${userId}`);
      await this.setActor(data);
    } catch {
      sessionStorage.removeItem(KEY);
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
      const { data } = await this.api.post<{ data: LoginApiUser }>('/auth/login', { email, password });
      await this.setActor(data);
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
    sessionStorage.setItem(KEY, u.id);
  }

  logout() {
    this.store.actor.set(null);
    this.api.clearActor();
    sessionStorage.removeItem(KEY);
  }
}
