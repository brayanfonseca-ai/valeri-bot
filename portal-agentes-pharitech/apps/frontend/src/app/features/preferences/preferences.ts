import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { companyName } from '../../core/catalog';
import { NotificationService } from '../../core/notifications.service';
import { OnboardingService } from '../../core/onboarding.service';
import { CATEGORY_LABEL, NotifCategory, PreferencesService, ThemeMode } from '../../core/preferences.service';
import { Icon } from '../../shared/icon';
import { FechaPipe } from '../../shared/fecha';

const THEMES: { v: ThemeMode; label: string; icon: string; help: string }[] = [
  { v: 'dark', label: 'Oscuro', icon: 'moon', help: 'Fondo azul marino. Recomendado para monitoreo prolongado.' },
  { v: 'light', label: 'Claro', icon: 'sun', help: 'Fondo blanco. Mejor en oficinas iluminadas y para imprimir.' },
  { v: 'system', label: 'Sistema', icon: 'monitor', help: 'Sigue la configuración de Windows / macOS.' },
];

@Component({
  selector: 'ph-preferences',
  imports: [Icon, FechaPipe],
  template: `
    <div class="head">
      <div>
        <h1 class="page-title">Preferencias</h1>
        <p class="page-sub">Ajustes de la página para este navegador. Se aplican al instante.</p>
      </div>
      <span class="saved" data-test="saved">
        @if (p.savedAt(); as s) { <ph-icon name="check" [size]="14" /> Guardado · {{ s | fecha: 'seg' }} }
      </span>
    </div>

    <section class="card">
      <h2>Apariencia</h2>
      <p class="hint">Tema de la consola. La pantalla de ingreso y el menú lateral mantienen el azul de marca.</p>
      <div class="themes" role="radiogroup" aria-label="Tema">
        @for (t of themes; track t.v) {
          <button type="button" role="radio" class="theme" [attr.data-test]="'theme-' + t.v"
            [class.on]="p.prefs().theme === t.v" [attr.aria-checked]="p.prefs().theme === t.v" (click)="p.setTheme(t.v)">
            <span class="preview" [class]="'preview pv-' + t.v">
              <i class="pv-side"></i>
              <span class="pv-main"><i class="pv-bar"></i><i class="pv-card"></i><i class="pv-card short"></i></span>
            </span>
            <span class="t-label"><ph-icon [name]="t.icon" [size]="15" /> {{ t.label }}
              @if (p.prefs().theme === t.v) { <ph-icon class="tick" name="check" [size]="15" /> }
            </span>
            <small>{{ t.help }}</small>
          </button>
        }
      </div>
      @if (p.prefs().theme === 'system') {
        <p class="hint">Tu sistema está en modo <b>{{ p.effectiveTheme() === 'dark' ? 'oscuro' : 'claro' }}</b>.</p>
      }
    </section>

    <section class="card">
      <h2>Notificaciones</h2>
      <div class="row">
        <div><b>Activar notificaciones</b><small>La campana de la barra superior muestra los eventos del portal.</small></div>
        <button type="button" class="switch" data-test="notif-enabled" role="switch" [class.on]="n().enabled" [attr.aria-checked]="n().enabled"
          aria-label="Activar notificaciones" (click)="p.setNotif('enabled', !n().enabled)"></button>
      </div>
      <div class="row">
        <div><b>Avisos emergentes</b><small>Muestra un aviso en la esquina durante 5 segundos cuando llega algo nuevo.</small></div>
        <button type="button" class="switch" role="switch" [class.on]="n().toasts" [attr.aria-checked]="n().toasts" [disabled]="!n().enabled"
          aria-label="Avisos emergentes" (click)="p.setNotif('toasts', !n().toasts)"></button>
      </div>
      <h3>Categorías</h3>
      @for (c of cats; track c) {
        <div class="row sub">
          <div><b>{{ catLabel[c].name }}</b><small>{{ catLabel[c].help }}</small></div>
          <button type="button" class="switch" role="switch" [class.on]="n().categories[c]" [attr.aria-checked]="n().categories[c]" [disabled]="!n().enabled"
            [attr.aria-label]="catLabel[c].name" (click)="p.setCategory(c, !n().categories[c])"></button>
        </div>
      }
      <div class="actions">
        <button type="button" class="btn-ghost" data-test="notif-test" (click)="test()" [disabled]="!n().enabled">Enviar notificación de prueba</button>
        <span class="muted">{{ notif.visible().length }} notificaciones · {{ notif.unread() }} sin leer</span>
        <button type="button" class="btn-ghost" (click)="notif.clear()" [disabled]="!notif.items().length">Vaciar bandeja</button>
      </div>
    </section>

    <section class="card">
      <h2>Interfaz</h2>
      <div class="row">
        <div><b>Menú lateral contraído al iniciar</b><small>Solo íconos; más espacio para tablas. Aplica la próxima vez que entres.</small></div>
        <button type="button" class="switch" role="switch" [class.on]="p.prefs().ui.sidebarCollapsed" [attr.aria-checked]="p.prefs().ui.sidebarCollapsed"
          aria-label="Menú contraído al iniciar" (click)="p.setUi('sidebarCollapsed', !p.prefs().ui.sidebarCollapsed)"></button>
      </div>
      <div class="row">
        <div><b>Reducir movimiento</b><small>Quita animaciones y transiciones (accesibilidad o equipos lentos).</small></div>
        <button type="button" class="switch" role="switch" [class.on]="p.prefs().ui.reduceMotion" [attr.aria-checked]="p.prefs().ui.reduceMotion"
          aria-label="Reducir movimiento" (click)="p.setUi('reduceMotion', !p.prefs().ui.reduceMotion)"></button>
      </div>
    </section>

    <section class="card">
      <h2>Ayuda</h2>
      <div class="row">
        <div><b>Guía de bienvenida</b><small>Los 6 pasos que explican empresas, agentes, habilidades y políticas desde cero.</small></div>
        <button type="button" class="btn-ghost" (click)="replayTour()">Ver de nuevo</button>
      </div>
    </section>

    <section class="card">
      <h2>Mi cuenta</h2>
      @if (auth.user(); as u) {
        <dl class="acct">
          <dt>Nombre</dt><dd>{{ u.name }}</dd>
          <dt>Correo</dt><dd class="mono">{{ u.email }}</dd>
          <dt>Código</dt><dd><span class="idref" data-test="user-ref">{{ u.ref }}</span></dd>
          <dt>UUID</dt><dd class="uuid"><code class="mono muted" data-test="user-uuid">{{ u.id }}</code>
            <button type="button" class="btn-ghost copy" (click)="copiarUuid(u.id)" aria-label="Copiar UUID">@if (copiado()) { <ph-icon name="check" [size]="14" /> } {{ copiado() ? 'Copiado' : 'Copiar' }}</button>
            <span class="sr-only" role="status">{{ copiado() ? 'UUID copiado al portapapeles' : '' }}</span></dd>
          <dt>Rol</dt><dd>{{ auth.role()?.name }}</dd>
          <dt>Empresa</dt><dd>{{ companyName(u.company) }}</dd>
          <dt>Permisos</dt><dd>{{ auth.perms().size }}</dd>
        </dl>
      }
      <p class="hint">Estos datos los administra un usuario con permiso sobre Usuarios. Las preferencias se guardan solo en este navegador.</p>
    </section>

    <div class="reset">
      <button type="button" class="btn-ghost" data-test="reset" (click)="p.reset()">Restaurar valores predeterminados</button>
    </div>
  `,
  styles: `
    :host { display: block; max-width: 900px; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .saved { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ok-text); min-height: 20px; margin-top: 6px; }
    .card { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); padding: 18px 20px; margin-bottom: 14px; }
    h2 { margin: 0 0 4px; font-size: 15px; }
    h3 { margin: 16px 0 4px; font-size: 11px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
    .hint { margin: 0 0 12px; font-size: 12.5px; color: var(--muted); }
    .hint:last-child { margin-bottom: 0; margin-top: 12px; }
    .themes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
    .theme { display: flex; flex-direction: column; gap: 8px; padding: 10px; text-align: left; border-radius: 8px; border: 1px solid var(--line-strong); background: var(--bg-0); }
    .theme:hover { border-color: var(--accent); }
    .theme.on { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
    .t-label { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 13.5px; }
    .tick { margin-left: auto; color: var(--accent-text); }
    .theme small { font-size: 12px; color: var(--muted); }
    .preview { display: flex; height: 84px; border-radius: 6px; overflow: hidden; border: 1px solid var(--line); }
    .pv-side { width: 22%; background: var(--jan-brand-navy); }
    .pv-main { flex: 1; display: flex; flex-direction: column; gap: 6px; padding: 8px; }
    .pv-bar { height: 8px; border-radius: 2px; }
    .pv-card { height: 18px; border-radius: 3px; }
    .pv-card.short { width: 60%; }
    .pv-dark .pv-main { background: #101B2A; } .pv-dark .pv-bar { background: #21354D; } .pv-dark .pv-card { background: #172639; border: 1px solid var(--jan-border); }
    .pv-light .pv-main { background: #F3F6FA; } .pv-light .pv-bar { background: #fff; } .pv-light .pv-card { background: #fff; border: 1px solid var(--jan-surface-alt); }
    .pv-system .pv-main { background: linear-gradient(110deg, #101B2A 50%, #F3F6FA 50%); }
    .pv-system .pv-bar { background: linear-gradient(110deg, #21354D 50%, #fff 50%); }
    .pv-system .pv-card { background: linear-gradient(110deg, #172639 50%, #fff 50%); border: 1px solid var(--jan-border); }
    .pv-main i:first-child + i { box-shadow: inset 3px 0 0 var(--jan-brand-gold); }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 0; border-top: 1px solid var(--line); }
    .row:first-of-type { border-top: 0; }
    .row > div { display: flex; flex-direction: column; gap: 2px; }
    .row b { font-size: 13.5px; font-weight: 600; }
    .row small { font-size: 12px; color: var(--muted); }
    .row.sub { padding-left: 12px; }
    .actions { display: flex; align-items: center; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
    .muted { color: var(--muted); font-size: 12px; }
    .acct { display: grid; grid-template-columns: 110px 1fr; gap: 8px 14px; margin: 8px 0 0; font-size: 13px; }
    .acct dt { color: var(--muted); }
    .acct dd { margin: 0; min-width: 0; }
    .uuid { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .uuid code { overflow-wrap: anywhere; font-size: 12px; }
    .copy { padding: 3px 9px; font-size: 12px; display: inline-flex; align-items: center; gap: 5px; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .reset { display: flex; justify-content: flex-end; }
    @media (max-width: 760px) { .themes { grid-template-columns: 1fr; } }
  `,
})
export class Preferences {
  protected readonly p = inject(PreferencesService);
  protected readonly notif = inject(NotificationService);
  protected readonly auth = inject(AuthService);
  private readonly onboarding = inject(OnboardingService);
  private readonly router = inject(Router);

  protected readonly themes = THEMES;
  protected readonly catLabel = CATEGORY_LABEL;
  protected readonly cats = Object.keys(CATEGORY_LABEL) as NotifCategory[];
  protected readonly n = computed(() => this.p.prefs().notifications);
  protected readonly companyName = companyName;
  protected readonly copiado = signal(false);

  /** Copia el UUID (con respaldo para http sin portapapeles seguro). */
  protected async copiarUuid(uuid: string) {
    let ok = false;
    try { await navigator.clipboard.writeText(uuid); ok = true; } catch {
      const t = document.createElement('textarea');
      t.value = uuid; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      t.remove();
    }
    this.copiado.set(ok);
    if (ok) setTimeout(() => this.copiado.set(false), 2000);
  }

  protected replayTour() {
    this.onboarding.resetAll();
    this.router.navigateByUrl('/inicio');
  }

  protected test() {
    const enabled = this.cats.find((c) => this.n().categories[c]) ?? 'catalog';
    this.notif.add({
      category: enabled,
      level: 'info',
      title: 'Notificación de prueba',
      body: `Así se verán los avisos de ${CATEGORY_LABEL[enabled].name.toLowerCase()}.`,
      link: '/preferencias',
    });
  }
}
