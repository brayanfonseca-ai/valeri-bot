import { Injectable, computed, effect, signal } from '@angular/core';

export type ThemeMode = 'dark' | 'light' | 'system';
export type NotifCategory = 'security' | 'policies' | 'catalog' | 'sessions' | 'conversations';

export interface Preferences {
  theme: ThemeMode;
  notifications: {
    enabled: boolean;     // interruptor general de la campanita
    toasts: boolean;      // avisos emergentes en pantalla
    categories: Record<NotifCategory, boolean>;
  };
  ui: {
    sidebarCollapsed: boolean; // menu lateral contraido al iniciar
    reduceMotion: boolean;     // sin animaciones (accesibilidad / equipos lentos)
  };
}

export const DEFAULT_PREFS: Preferences = {
  theme: 'dark',
  notifications: { enabled: true, toasts: true, categories: { security: true, policies: true, catalog: true, sessions: false, conversations: true } },
  ui: { sidebarCollapsed: false, reduceMotion: false },
};

export const CATEGORY_LABEL: Record<NotifCategory, { name: string; help: string }> = {
  security: { name: 'Seguridad', help: 'Accesos denegados, suspensiones y bloqueos.' },
  policies: { name: 'Políticas de acceso', help: 'Creación, suspensión y vencimiento de políticas.' },
  catalog: { name: 'Catálogo', help: 'Empresas, agentes, habilidades, roles y permisos.' },
  sessions: { name: 'Inicios de sesión', help: 'Cada ingreso exitoso al portal.' },
  conversations: { name: 'Conversaciones', help: 'Personas que piden un asesor y usuarios atendidos por el agente de IA.' },
};

const KEY = 'ph-preferences';

/**
 * Preferencias de la pagina. Se guardan en localStorage de ESTE navegador (no son datos sensibles)
 * y se aplican de inmediato: tema en <html data-theme>, animaciones, menu, notificaciones.
 */
@Injectable({ providedIn: 'root' })
export class PreferencesService {
  readonly prefs = signal<Preferences>(this.load());
  readonly savedAt = signal<Date | null>(null);

  private readonly systemDark = signal(window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true);
  /** Tema efectivo: resuelve "system" segun el sistema operativo. */
  readonly effectiveTheme = computed<'dark' | 'light'>(() => {
    const t = this.prefs().theme;
    return t === 'system' ? (this.systemDark() ? 'dark' : 'light') : t;
  });

  constructor() {
    window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', (e) => this.systemDark.set(e.matches));

    // Aplica el tema y las animaciones cada vez que cambian.
    effect(() => {
      const root = document.documentElement;
      root.setAttribute('data-theme', this.effectiveTheme());
      root.setAttribute('data-nebula-theme', this.effectiveTheme()); // tokens del kit de marca Nébula
    root.setAttribute('data-jan-theme', this.effectiveTheme()); // alias de componentes anteriores
      root.classList.toggle('reduce-motion', this.prefs().ui.reduceMotion);
    });

    // Persiste cada cambio.
    effect(() => {
      const p = this.prefs();
      try {
        localStorage.setItem(KEY, JSON.stringify(p));
        this.savedAt.set(new Date());
      } catch { /* almacenamiento no disponible: se mantiene en memoria */ }
    });
  }

  setTheme(theme: ThemeMode) {
    // Transicion suave solo durante el cambio.
    const root = document.documentElement;
    root.classList.add('theme-anim');
    setTimeout(() => root.classList.remove('theme-anim'), 350);
    this.prefs.update((p) => ({ ...p, theme }));
  }

  /** Alterna oscuro <-> claro (boton de la barra superior). */
  toggleTheme() {
    this.setTheme(this.effectiveTheme() === 'dark' ? 'light' : 'dark');
  }

  setNotif<K extends keyof Preferences['notifications']>(key: K, value: Preferences['notifications'][K]) {
    this.prefs.update((p) => ({ ...p, notifications: { ...p.notifications, [key]: value } }));
  }

  setCategory(cat: NotifCategory, value: boolean) {
    this.prefs.update((p) => ({ ...p, notifications: { ...p.notifications, categories: { ...p.notifications.categories, [cat]: value } } }));
  }

  setUi<K extends keyof Preferences['ui']>(key: K, value: Preferences['ui'][K]) {
    this.prefs.update((p) => ({ ...p, ui: { ...p.ui, [key]: value } }));
  }

  reset() {
    this.prefs.set(structuredClone(DEFAULT_PREFS));
  }

  /** Lee lo guardado y lo valida: cualquier valor desconocido vuelve al valor por defecto. */
  private load(): Preferences {
    const d = structuredClone(DEFAULT_PREFS);
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      if (!raw || typeof raw !== 'object') return d;
      const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
      return {
        theme: ['dark', 'light', 'system'].includes(raw.theme) ? raw.theme : d.theme,
        notifications: {
          enabled: bool(raw.notifications?.enabled, d.notifications.enabled),
          toasts: bool(raw.notifications?.toasts, d.notifications.toasts),
          categories: {
            security: bool(raw.notifications?.categories?.security, d.notifications.categories.security),
            policies: bool(raw.notifications?.categories?.policies, d.notifications.categories.policies),
            catalog: bool(raw.notifications?.categories?.catalog, d.notifications.categories.catalog),
            sessions: bool(raw.notifications?.categories?.sessions, d.notifications.categories.sessions),
            conversations: bool(raw.notifications?.categories?.conversations, d.notifications.categories.conversations),
          },
        },
        ui: {
          sidebarCollapsed: bool(raw.ui?.sidebarCollapsed, d.ui.sidebarCollapsed),
          reduceMotion: bool(raw.ui?.reduceMotion, d.ui.reduceMotion),
        },
      };
    } catch {
      return d;
    }
  }
}
