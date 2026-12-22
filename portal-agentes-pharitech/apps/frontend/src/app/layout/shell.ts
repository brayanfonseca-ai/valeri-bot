import { Component, ElementRef, HostListener, computed, inject, signal, viewChild } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter } from 'rxjs';
import { CONSOLAS } from '../features/agents/agent-switcher';
import { PaulaAlerts } from '../features/agents/paula-alerts';
import { ValeriAlerts } from '../features/agents/valeri-alerts';
import { AuthService } from '../core/auth.service';
import { companyName } from '../core/catalog';
import { AppNotification, NotificationService } from '../core/notifications.service';
import { CATEGORY_LABEL, PreferencesService } from '../core/preferences.service';
import { TopSearchService } from '../core/top-search.service';
import { HelpContent } from '../features/help/help-content';
import { Icon } from '../shared/icon';
import { DesarrolloAccessService } from '../features/desarrollo/desarrollo-access';

export interface NavItem {
  label: string; path: string; icon: string; perm?: string | string[];
  /** Solo el Superadministrador. */
  superadmin?: boolean;
  /** Solo si el usuario tiene acceso (políticas) a alguna bandeja de agente. */
  consoles?: boolean;
  /** Solo si el backend confirma que el correo esta en DESARROLLO_EMAILS. */
  desarrollo?: boolean;
  /** Rutas que dejan el ítem resaltado (por defecto: las que empiezan por `path`). */
  match?: RegExp;
}
/** Nodo del menú: sin `title` son ítems sueltos (Inicio); con `title` es un nodo que se abre y se cierra. */
export interface NavGroup { key?: string; title?: string; icon?: string; items: NavItem[]; }
const MENU_ABIERTO = 'ph-menu-abierto';
const MENU_FIJO = 'ph-menu-fijo';
/** La barra se contrae sola tras este tiempo sin usarla (salvo que esté fijada). */
const AUTO_CONTRAER_MS = 1000;

// Menú dinámico según permisos efectivos (RF14). Es UX: el backend sigue validando todo.
// Las rutas anteriores siguen vivas (/habilidades, /configuracion/matriz, /agentes/valeri…).
const BANDEJAS = /^\/agentes\/(valeri|paula)\/?$/;
export const NAV: NavGroup[] = [
  { items: [
    { label: 'Inicio', path: '/inicio', icon: 'home' },
  ] },
  { key: 'agentes', title: 'Agentes', icon: 'bot', items: [
    { label: 'Catálogo', path: '/agentes', icon: 'grid', perm: 'agents.read', match: /^\/(agentes(?!\/(valeri|paula)\/?$)|habilidades)/ },
    { label: 'Archivo', path: '/archivo', icon: 'archive', superadmin: true },
    { label: 'Conversaciones', path: '/conversaciones', icon: 'chat', consoles: true, match: BANDEJAS },
    { label: 'Empresas', path: '/empresas', icon: 'building', perm: 'agents.read' },
    { label: 'Desarrollo', path: '/desarrollo', icon: 'flow', desarrollo: true },
    { label: 'Conexiones', path: '/conexiones', icon: 'webhook', desarrollo: true },
  ] },
  { key: 'accesos', title: 'Usuarios y accesos', icon: 'shield', items: [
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
  private readonly dev = inject(DesarrolloAccessService);

  /** Menú fijado abierto (botón del pie). Si no, se contrae solo y se abre al pasar el mouse o con el teclado. */
  protected readonly fijo = signal(localStorage.getItem(MENU_FIJO) === '1');
  protected readonly collapsed = signal(false);
  private contraerTimer?: ReturnType<typeof setTimeout>;
  private readonly sideRef = viewChild<ElementRef<HTMLElement>>('side');
  private hovering = false;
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

  private readonly paulaAlerts = inject(PaulaAlerts);
  private readonly valeriAlerts = inject(ValeriAlerts);
  /** Solo el Superadministrador (equivale al ADMIN de Paula) puede vaciar la campana. */
  protected readonly canClearBell = computed(() => this.auth.user()?.role === 'SUPERADMIN');

  constructor() {
    void this.auth.whenReady().then(() => this.dev.check());
    this.paulaAlerts.start();
    this.valeriAlerts.start();
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe((e) => { this.url.set(e.urlAfterRedirects); this.abrirNodoActual(); if (!this.hovering) this.programarContraer(); });
    queueMicrotask(() => this.abrirNodoActual());
    this.programarContraer();
  }

  private visible(n: NavItem) {
    if (n.desarrollo) return this.dev.allowed();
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

  // ----- Nodos que se abren y se cierran (se recuerda cuáles dejó abiertos) -----
  protected readonly abiertos = signal<Set<string>>(new Set(JSON.parse(localStorage.getItem(MENU_ABIERTO) ?? '["agentes","accesos"]') as string[]));
  /** ¿Se ven los hijos del nodo? Con el menú contraído se muestran todos los íconos. */
  protected shown(g: NavGroup) {
    return !g.key || this.collapsed() || this.abiertos().has(g.key);
  }
  protected groupActive(g: NavGroup) {
    return g.items.some((n) => this.isActive(n));
  }
  protected toggleGroup(g: NavGroup) {
    if (!g.key) return;
    const s = new Set(this.abiertos());
    if (s.has(g.key)) s.delete(g.key); else s.add(g.key);
    this.setAbiertos(s);
  }
  private setAbiertos(s: Set<string>) {
    this.abiertos.set(s);
    localStorage.setItem(MENU_ABIERTO, JSON.stringify([...s]));
  }
  /** Al llegar a una pantalla que está dentro de un nodo cerrado, ese nodo se abre (para ver dónde estás). */
  private abrirNodoActual() {
    const g = NAV.find((x) => x.key && x.items.some((n) => this.isActive(n)));
    if (g?.key && !this.abiertos().has(g.key)) this.setAbiertos(new Set(this.abiertos()).add(g.key));
  }

  // ----- Contraer automático -----
  protected menuEnter(ev?: PointerEvent) {
    if (ev?.pointerType !== 'touch') this.hovering = true;
    clearTimeout(this.contraerTimer);
    this.collapsed.set(false);
  }
  /** El cursor sale del menú: se contrae al instante. */
  protected menuLeave() {
    this.hovering = false;
    this.contraerYa();
  }
  /** Clic (o toque) en cualquier parte fuera del menú: se contrae al instante. */
  @HostListener('document:pointerdown', ['$event'])
  protected clickFuera(ev: PointerEvent) {
    const side = this.sideRef()?.nativeElement;
    if (side && !side.contains(ev.target as Node)) { this.hovering = false; this.contraerYa(); }
  }
  private contraerYa() {
    clearTimeout(this.contraerTimer);
    if (!this.fijo()) this.collapsed.set(true);
  }
  /** Con el teclado: se abre al entrar con Tab y se contrae al salir del menú. */
  protected menuFocusOut(ev: FocusEvent) {
    const next = ev.relatedTarget as Node | null;
    if (!next || !(ev.currentTarget as HTMLElement).contains(next)) this.menuLeave();
  }
  private programarContraer() {
    clearTimeout(this.contraerTimer);
    if (this.fijo()) return;
    this.contraerTimer = setTimeout(() => { if (!this.hovering && !this.fijo()) this.collapsed.set(true); }, AUTO_CONTRAER_MS);
  }
  protected toggleFijo() {
    const v = !this.fijo();
    this.fijo.set(v);
    localStorage.setItem(MENU_FIJO, v ? '1' : '0');
    if (v) { clearTimeout(this.contraerTimer); this.collapsed.set(false); } else this.programarContraer();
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
