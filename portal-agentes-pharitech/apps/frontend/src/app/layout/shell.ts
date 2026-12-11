import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { companyName } from '../core/catalog';
import { AppNotification, NotificationService } from '../core/notifications.service';
import { CATEGORY_LABEL, PreferencesService } from '../core/preferences.service';
import { TopSearchService } from '../core/top-search.service';
import { HelpContent } from '../features/help/help-content';
import { Icon } from '../shared/icon';

export interface NavItem { label: string; path: string; icon: string; perm?: string | string[]; superadmin?: boolean; }

// Menu dinamico segun permisos efectivos (RF14). Es UX: el backend sigue validando todo.
export const NAV_MAIN: NavItem[] = [
  { label: 'Inicio', path: '/inicio', icon: 'home' },
  { label: 'Empresas', path: '/empresas', icon: 'building', perm: 'agents.read' },
  { label: 'Agentes y bots', path: '/agentes', icon: 'bot', perm: 'agents.read' },
  { label: 'Habilidades', path: '/habilidades', icon: 'bolt', perm: ['skills.manage', 'agents.read'] },
];
export const NAV_ACCESS: NavItem[] = [
  { label: 'Usuarios del portal', path: '/configuracion/usuarios', icon: 'users', perm: 'users.read' },
  { label: 'Usuarios autenticados', path: '/usuarios-autenticados', icon: 'users', perm: 'users.read' },
  { label: 'Roles', path: '/configuracion/roles', icon: 'shield', perm: 'roles.read' },
  { label: 'Permisos', path: '/configuracion/matriz', icon: 'key', perm: 'roles.read' },
  { label: 'Políticas de acceso', path: '/politicas', icon: 'scale', perm: ['policies.manage', 'audit.read'] },
  { label: 'Auditoría', path: '/configuracion/auditoria', icon: 'list', perm: 'audit.read' },
  // Agentes y habilidades archivados (nada se elimina). Solo lo ve el Superadministrador.
  { label: 'Archivo', path: '/archivo', icon: 'book', superadmin: true },
];
export const NAV_SETTINGS: NavItem[] = [
  { label: 'Preferencias', path: '/preferencias', icon: 'gear' },
  { label: 'Ayuda', path: '/ayuda', icon: 'help' },
];

type Panel = 'none' | 'notif' | 'help';

@Component({
  selector: 'ph-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, HelpContent],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
})
export class Shell {
  protected readonly auth = inject(AuthService);
  protected readonly prefs = inject(PreferencesService);
  protected readonly notif = inject(NotificationService);
  protected readonly search = inject(TopSearchService);
  private readonly router = inject(Router);

  protected readonly collapsed = signal(this.prefs.prefs().ui.sidebarCollapsed);
  protected readonly companyName = companyName;
  protected readonly settings = NAV_SETTINGS;
  protected readonly catLabel = CATEGORY_LABEL;

  protected readonly panel = signal<Panel>('none');
  protected readonly notifTab = signal<'all' | 'unread'>('all');
  protected readonly notifList = computed(() =>
    this.notifTab() === 'unread' ? this.notif.visible().filter((n) => !n.read) : this.notif.visible(),
  );

  protected main() {
    return NAV_MAIN.filter((n) => this.auth.can(n.perm));
  }
  protected access() {
    return NAV_ACCESS.filter((n) => (n.superadmin ? this.auth.user()?.role === 'SUPERADMIN' : this.auth.can(n.perm)));
  }

  protected initials() {
    const n = this.auth.user()?.name ?? 'A';
    return n.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  }

  protected toggle(p: Panel) {
    this.panel.set(this.panel() === p ? 'none' : p);
  }

  protected open(n: AppNotification) {
    this.notif.markRead(n.id);
    this.panel.set('none');
    if (n.link) this.router.navigateByUrl(n.link);
  }

  protected openToast(n: AppNotification) {
    this.notif.dismissToast(n.id);
    this.open(n);
  }

  /** "hace 5 min" para la lista de notificaciones. */
  protected ago(d: Date) {
    const min = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
    if (min < 1) return 'ahora';
    if (min < 60) return `hace ${min} min`;
    const h = Math.round(min / 60);
    return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
  }

  @HostListener('document:keydown.escape')
  protected closePanels() {
    this.panel.set('none');
  }

  protected logout() {
    this.panel.set('none');
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }
}
