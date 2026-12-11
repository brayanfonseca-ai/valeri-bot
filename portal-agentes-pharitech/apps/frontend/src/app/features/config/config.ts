import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { Icon } from '../../shared/icon';

/** Cada sección del menú "Usuarios y accesos" reutiliza esta pantalla con su título; Roles y permisos lleva 2 pestañas. */
const SECCIONES: Record<string, { title: string; sub: string; tabs?: { path: string; label: string; icon: string; perm: string }[] }> = {
  usuarios: { title: 'Usuarios del portal', sub: 'Personas que entran al portal, su empresa, rol y estado.' },
  roles: {
    title: 'Roles y permisos', sub: 'Paquetes de permisos por puesto y la matriz rol × permiso.',
    tabs: [
      { path: 'roles', label: 'Roles', icon: 'shield', perm: 'roles.read' },
      { path: 'matriz', label: 'Matriz de permisos', icon: 'key', perm: 'roles.read' },
    ],
  },
  auditoria: { title: 'Auditoría', sub: 'Bitácora de cambios, inicios de sesión y accesos denegados.' },
};
SECCIONES['matriz'] = SECCIONES['roles'];

@Component({
  selector: 'ph-config',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon],
  template: `
    <h1 class="page-title">{{ seccion().title }}</h1>
    <p class="page-sub">
      {{ seccion().sub }}
      @if (auth.role(); as r) { <span class="as">Estás viendo como <b>{{ r.name }}</b>.</span> }
    </p>

    @if (tabs().length) {
      <nav class="tabs" [attr.aria-label]="seccion().title">
        @for (t of tabs(); track t.path) {
          <a [routerLink]="t.path" routerLinkActive="on"><ph-icon [name]="t.icon" [size]="15" /> {{ t.label }}</a>
        }
      </nav>
    }

    <router-outlet />
  `,
  styles: `
    .tabs {
      display: flex; gap: 22px; margin-bottom: 20px; border-bottom: 1px solid var(--line);
    }
    .tabs a {
      display: flex; align-items: center; gap: 8px; padding: 10px 2px; margin-bottom: -1px;
      font-size: 13px; color: var(--muted); border-bottom: 2px solid transparent;
    }
    .tabs a:hover { color: var(--text); }
    .tabs a.on { color: var(--text); font-weight: 600; border-bottom-color: var(--accent-text); }
    .as { margin-left: 6px; color: var(--accent-text); }
    .as b { color: var(--text); }
  `,
})
export class Config {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly url = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.router.url)), { initialValue: this.router.url });
  protected readonly seccion = computed(() => {
    const parte = this.url().split('?')[0].split('/')[2] ?? 'usuarios';
    return SECCIONES[parte] ?? SECCIONES['usuarios'];
  });
  protected tabs() {
    return (this.seccion().tabs ?? []).filter((t) => this.auth.can(t.perm));
  }
}
