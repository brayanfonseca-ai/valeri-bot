import { Injectable, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';

/**
 * ¿El usuario de la sesión puede ver el estudio "Desarrollo"? Lo decide el backend
 * (GET /admin/desarrollo/acceso, según DESARROLLO_EMAILS). Aquí solo se recuerda la respuesta por usuario.
 * Es UX: los endpoints /admin/desarrollo/* vuelven a exigirlo y responden 403 si no.
 */
@Injectable({ providedIn: 'root' })
export class DesarrolloAccessService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  readonly allowed = signal(false);
  private forUser = '';
  private pending: Promise<boolean> | null = null;

  check(): Promise<boolean> {
    const uid = this.auth.user()?.id ?? '';
    if (!uid) { this.reset(); return Promise.resolve(false); }
    if (this.forUser === uid && this.pending) return this.pending;
    this.forUser = uid;
    this.allowed.set(false);
    this.pending = this.api.get<{ data: { allowed: boolean } }>('/admin/desarrollo/acceso')
      .then((r) => r.data?.allowed === true)
      .catch(() => false)
      .then((ok) => { if (this.forUser === uid) this.allowed.set(ok); return ok; });
    return this.pending;
  }

  reset() {
    this.forUser = '';
    this.pending = null;
    this.allowed.set(false);
  }
}

/** Ruta /desarrollo: sin acceso, vuelve a Inicio. */
export const desarrolloGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const dev = inject(DesarrolloAccessService);
  const router = inject(Router);
  await auth.whenReady();
  return (await dev.check()) ? true : router.createUrlTree(['/inicio']);
};
