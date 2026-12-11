import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { Icon } from '../../shared/icon';

const TABS = [
  { path: 'usuarios', label: 'Usuarios', icon: 'users', perm: 'users.read' },
  { path: 'roles', label: 'Roles', icon: 'shield', perm: 'roles.read' },
  { path: 'matriz', label: 'Matriz de permisos', icon: 'key', perm: 'roles.read' },
  { path: 'auditoria', label: 'Auditoría', icon: 'list', perm: 'audit.read' },
];

@Component({
  selector: 'ph-config',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon],
  template: `
    <h1 class="page-title">Configuración</h1>
    <p class="page-sub">
      Administra quién entra al portal, qué puede hacer y qué queda registrado.
      @if (auth.role(); as r) { <span class="as">Estás viendo como <b>{{ r.name }}</b>.</span> }
    </p>

    <nav class="tabs" aria-label="Configuración">
      @for (t of tabs(); track t.path) {
        <a [routerLink]="t.path" routerLinkActive="on"><ph-icon [name]="t.icon" [size]="15" /> {{ t.label }}</a>
      }
    </nav>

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
  protected tabs() {
    return TABS.filter((t) => this.auth.can(t.perm));
  }
}
