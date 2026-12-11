import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { CONSOLAS } from '../features/agents/agent-switcher';
import { AuthService } from '../core/auth.service';
import { companyName } from '../core/catalog';
import { AppNotification, NotificationService } from '../core/notifications.service';
import { CATEGORY_LABEL, PreferencesService } from '../core/preferences.service';
import { TopSearchService } from '../core/top-search.service';
import { HelpContent } from '../features/help/help-content';
import { Icon } from '../shared/icon';

export interface NavItem {
  label: string; path: string; icon: string; perm?: string | string[];
  /** Solo el Superadministrador. */
  superadmin?: boolean;
  /** Solo si el usuario tiene acceso (políticas) a alguna bandeja de agente. */
  consoles?: boolean;
  /** Rutas que dejan el ítem resaltado (por defecto: las que empiezan por `path`). */
  match?: RegExp;
}
export interface NavGroup { title?: string; items: NavItem[]; }

// Menú dinámico según permisos efectivos (RF14). Es UX: el backend sigue validando todo.
// Las rutas anteriores siguen vivas (/habilidades, /configuracion/matriz, /agentes/valeri…).
const BANDEJAS = /^\/agentes\/(valeri|paula)\/?$/;
export const NAV: NavGroup[] = [
  { items: [
    { label: 'Inicio', path: '/inicio', icon: 'home' },
    { label: 'Conversaciones', path: '/conversaciones', icon: 'chat', consoles: true, match: BANDEJAS },
  ] },
  { title: 'Agentes', items: [
    { label: 'Catálogo', path: '/agentes', icon: 'grid', perm: 'agents.read', match: /^\/(agentes(?!\/(valeri|paula)\/?$)|habilidades)/ },
    { label: 'Archivo de agentes y habilidades', path: '/archivo', icon: 'archive', superadmin: true },
    { label: 'Empresas', path: '/empresas', icon: 'building', perm: 'agents.read' },
  ] },
  { title: 'Usuarios y accesos', items: [
    { label: 'Usuarios del portal', path: '/configuracion/usuarios', icon: 'users', perm: 'users.read' },
    { label: 'Usuarios de WhatsApp', path: '/usuarios-autenticados', icon: 'chat', perm: 'users.read' },
    { label: 'Roles y permisos', path: '/configuracion/roles', icon: 'shield', perm: 'roles.read', match: /^\/configuracion\/(roles|matriz)/ },
    { label: 'Políticas de acceso', path: '/politicas', icon: 'scale', perm: ['policies.manage', 'audit.read'] },
    { label: 'Auditoría', path: '/configuracion/auditoria', icon: 'list', perm: 'audit.read' },
  ] },
];
/** Pie de la barra lateral (junto a "Contraer menú"). Preferencias está en el menú del perfil. */
export const NAV_FOOTER: NavItem[] = [{ label: 'Ayuda', path: '/ayuda', icon: 'help' }];

type Panel = 'none' | 'notif' | 'help';

@Component({
  selector: 'ph-shell',
  imports: [RouterOutlet, RouterLink, Icon, HelpContent],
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
  protected readonly footer = NAV_FOOTER;
  /** URL actual, para resaltar el ítem correcto (Conversaciones vs. Catálogo comparten /agentes). */
  protected readonly url = signal(this.router.url);
  protected readonly catLabel = CATEGORY_LABEL;

  protected readonly panel = signal<Panel>('none');
  protected readonly notifTab = signal<'all' | 'unread'>('all');
  protected readonly notifList = computed(() =>
    this.notifTab() === 'unread' ? this.notif.visible().filter((n) => !n.read) : this.notif.visible(),
  );

  constructor() {
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe((e) => this.url.set(e.urlAfterRedirects));
  }

  private visible(n: NavItem) {
    if (n.superadmin) return this.auth.user()?.role === 'SUPERADMIN';
    if (n.consoles) return [...CONSOLAS].some((c) => this.auth.agentAccess(c).allowed);
    return this.auth.can(n.perm);
  }
  /** Grupos con solo los ítems permitidos (un grupo sin ítems no se muestra). */
  protected groups() {
    return NAV.map((g) => ({ ...g, items: g.items.filter((n) => this.visible(n)) })).filter((g) => g.items.length);
  }
  protected isActive(n: NavItem) {
    const u = this.url().split('?')[0];
    return n.match ? n.match.test(u) : u === n.path || u.startsWith(n.path + '/');
  }

  // ----- Menú del perfil (Preferencias, Cerrar sesión) -----
  protected readonly profileOpen = signal(false);
  protected goPreferences() {
    this.profileOpen.set(false);
    void this.router.navigateByUrl('/preferencias');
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
    this.profileOpen.set(false);
  }

  protected logout() {
    this.panel.set('none');
    this.profileOpen.set(false);
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }
}
