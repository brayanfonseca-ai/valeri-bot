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
import { FechaPipe, hace } from '../shared/fecha';
import { AGENTS, COMPANIES } from '../core/catalog';
import { GovernanceStore } from '../features/config/governance.store';
import { DesarrolloAccessService } from '../features/desarrollo/desarrollo-access';

type HitKind = 'agent' | 'company' | 'user' | 'skill';
interface SearchHit { kind: HitKind; title: string; sub: string; ref: string; commands: string[]; extras?: { queryParams: Record<string, string> }; i: number; }
interface SearchGroup { kind: HitKind; title: string; hits: SearchHit[]; }
const HIT_TITLE: Record<HitKind, string> = { agent: 'Agentes', company: 'Empresas', user: 'Usuarios del portal', skill: 'Habilidades' };
const HIT_ICON: Record<HitKind, string> = { agent: 'bot', company: 'building', user: 'users', skill: 'bolt' };
const MAX_POR_GRUPO = 5;
const normaliza = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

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

/** Solo un desplegable abierto a la vez. */
type Panel = 'none' | 'notif' | 'help' | 'profile' | 'search';

@Component({
  selector: 'ph-shell',
  imports: [RouterOutlet, RouterLink, Icon, HelpContent, FechaPipe],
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
      .subscribe((e) => {
        this.url.set(e.urlAfterRedirects); this.abrirNodoActual(); if (!this.hovering) this.programarContraer();
        // Cambio de ruta: se cierra cualquier desplegable y la búsqueda global se limpia (la de una pantalla que la reclama no).
        this.panel.set('none');
        if (!this.search.claimed()) this.search.q.set('');
      });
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
    this.cerrarSiClicFuera(ev.target as Node | null);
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
  protected goPreferences() {
    this.panel.set('none');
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

  /** Enlace «Saltar al contenido»: lleva el foco al `main` sin cambiar la ruta. */
  protected saltarAlContenido(ev: Event) {
    ev.preventDefault();
    document.getElementById('contenido')?.focus();
  }
  /** "hace 5 min" para la lista de notificaciones (formato compartido en shared/fecha.ts). */
  protected ago(d: Date) {
    return hace(d);
  }

  // ----- Desplegables: uno solo abierto; se cierran con clic fuera, Escape y cambio de ruta -----
  @HostListener('document:keydown.escape')
  protected closePanels() {
    const prev = this.panel();
    if (prev === 'none') return;
    this.panel.set('none');
    // El foco vuelve al botón que abrió el desplegable (la búsqueda conserva el foco en su campo).
    if (prev === 'notif') document.querySelector<HTMLElement>('[data-test="bell"]')?.focus();
    else if (prev === 'profile') document.querySelector<HTMLElement>('.top .me')?.focus();
    else if (prev === 'help') document.querySelector<HTMLElement>('[data-test="help"]')?.focus();
  }
  /** Un clic fuera de los desplegables (notificaciones, perfil, búsqueda, ayuda) los cierra. */
  private cerrarSiClicFuera(target: Node | null) {
    if (this.panel() === 'none') return;
    const el = target instanceof Element ? target : target?.parentElement;
    if (el?.closest('.pop-wrap, .search-wrap, .drawer')) return;
    this.panel.set('none');
  }

  // ----- Buscador global (cuando ninguna pantalla reclama el buscador con TopSearchService.claim) -----
  private readonly store = inject(GovernanceStore);
  protected readonly globalMode = computed(() => !this.search.claimed());
  protected readonly activeIdx = signal(0);
  protected readonly hitIcon = HIT_ICON;
  protected readonly searchGroups = computed<SearchGroup[]>(() => {
    const q = normaliza(this.search.q().trim());
    if (!q || !this.globalMode()) return [];
    const has = (...fields: (string | undefined)[]) => fields.some((f) => !!f && normaliza(f).includes(q));
    const groups: SearchGroup[] = [];
    let i = 0;
    const push = (kind: HitKind, items: Omit<SearchHit, 'kind' | 'i'>[]) => {
      if (!items.length) return;
      groups.push({ kind, title: HIT_TITLE[kind], hits: items.slice(0, MAX_POR_GRUPO).map((h) => ({ ...h, kind, i: i++ })) });
    };
    if (this.auth.can('agents.read')) {
      const agents = AGENTS();
      push('agent', agents.filter((a) => has(a.name, a.code, a.ref, a.tagline)).map((a) => ({
        title: a.name, sub: `${a.ref} · ${a.type}`, ref: a.ref, commands: ['/agentes', a.code, 'ficha'],
      })));
      push('company', COMPANIES().filter((c) => has(c.name, c.code, c.ref, c.externalId)).map((c) => ({
        title: c.name, sub: `${c.ref} · ${c.code}`, ref: c.ref, commands: ['/empresas'], extras: { queryParams: { q: c.name, foco: c.code } },
      })));
      push('skill', agents.flatMap((a) => a.skills.filter((s) => has(s.name, s.code, s.ref)).map((s) => ({
        title: s.name, sub: `${s.ref} · ${a.name}`, ref: s.ref, commands: ['/agentes', a.code, 'ficha'], extras: { queryParams: { tab: 'habilidades', q: s.code } },
      }))));
    }
    if (this.auth.can('users.read')) {
      push('user', this.store.users().filter((u) => has(u.name, u.email, u.ref)).map((u) => ({
        title: u.name, sub: `${u.ref} · ${u.email}`, ref: u.ref, commands: ['/configuracion/usuarios'], extras: { queryParams: { q: u.email } },
      })));
    }
    return groups;
  });
  private readonly flatHits = computed(() => this.searchGroups().flatMap((g) => g.hits));
  protected readonly searchOpen = computed(() => this.panel() === 'search' && this.globalMode() && !!this.search.q().trim());

  protected onSearchInput(value: string) {
    this.search.q.set(value);
    if (!this.globalMode()) return;
    this.activeIdx.set(0);
    this.panel.set(value.trim() ? 'search' : 'none');
  }
  protected onSearchFocus() {
    if (this.globalMode() && this.search.q().trim()) this.panel.set('search');
  }
  protected onSearchKey(ev: KeyboardEvent) {
    if (!this.globalMode()) return; // la pantalla que reclamó el buscador lo maneja sola
    const n = this.flatHits().length;
    switch (ev.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (!this.search.q().trim()) return;
        ev.preventDefault();
        if (this.panel() !== 'search') { this.panel.set('search'); return; }
        if (!n) return;
        this.activeIdx.set((this.activeIdx() + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n);
        queueMicrotask(() => document.getElementById('hit-' + this.activeIdx())?.scrollIntoView({ block: 'nearest' }));
        return;
      }
      case 'Enter': {
        const hit = this.flatHits()[this.activeIdx()];
        if (this.searchOpen() && hit) { ev.preventDefault(); this.goHit(hit); }
        return;
      }
      case 'Escape':
        if (this.panel() === 'search') this.panel.set('none');
        else this.search.q.set('');
        return;
    }
  }
  protected goHit(h: SearchHit) {
    this.panel.set('none');
    this.search.q.set('');
    void this.router.navigate(h.commands, h.extras);
  }
  protected logout() {
    this.panel.set('none');
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }
}
