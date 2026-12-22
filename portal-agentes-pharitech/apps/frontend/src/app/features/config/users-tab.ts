import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AGENTS, COMPANIES, companyByCode, companyName } from '../../core/catalog';
import { Icon } from '../../shared/icon';
import { GovernanceStore } from './governance.store';

@Component({
  selector: 'ph-users-tab',
  imports: [FormsModule, RouterLink, Icon, DatePipe, ConfirmDialog],
  host: { '(document:click)': 'menuFor.set(null)', '(document:keydown.escape)': 'menuFor.set(null)' },
  template: `
    <div class="bar">
      <label class="search"><ph-icon name="search" [size]="15" />
        <input [ngModel]="q()" (ngModelChange)="q.set($event)" placeholder="Buscar por nombre o correo" aria-label="Buscar usuario" />
      </label>
      <select class="input" [ngModel]="companyFilter()" (ngModelChange)="companyFilter.set($event)" aria-label="Filtrar por empresa">
        <option value="">Todas las empresas</option>
        @for (c of companies; track c.code) { <option [value]="c.code">{{ c.name }}</option> }
      </select>
      <select class="input" [ngModel]="roleFilter()" (ngModelChange)="roleFilter.set($event)" aria-label="Filtrar por rol">
        <option value="">Todos los roles</option>
        @for (r of store.portalRoles(); track r.code) { <option [value]="r.code">{{ r.name }}</option> }
      </select>
      <span class="count">{{ rows().length }} de {{ store.users().length }}</span>
      @if (auth.can('users.manage')) {
        <button class="btn-grad small" type="button" (click)="toggleForm()">{{ showForm() ? 'Cancelar' : '+ Nuevo usuario' }}</button>
      }
    </div>

    @if (showForm()) {
      <form class="new" (ngSubmit)="create()">
        <div class="ng">
          <label>Nombre completo<input class="input" name="n" [ngModel]="nName()" (ngModelChange)="nName.set($event)" placeholder="Ej.: Paola Gómez" /></label>
          <label>Correo corporativo<input class="input" name="e" type="email" [ngModel]="nEmail()" (ngModelChange)="nEmail.set($event)" placeholder="nombre@pharitech.co"
            [attr.aria-invalid]="nEmail() && !emailOk(nEmail()) ? 'true' : null" aria-describedby="n-email-err" />
            @if (nEmail() && !emailOk(nEmail())) { <small id="n-email-err" class="field-err" role="alert">Correo no válido</small> }
          </label>
          <label>Empresa a la que pertenece
            <select class="input" name="c" [ngModel]="nCompany()" (ngModelChange)="nCompany.set($event)">
              @for (c of companies; track c.code) { <option [value]="c.code">{{ c.name }}</option> }
            </select>
          </label>
          <label>Rol en el portal
            <select class="input" name="r" [ngModel]="nRole()" (ngModelChange)="nRole.set($event)">
              @for (r of store.portalRoles(); track r.code) { <option [value]="r.code">{{ r.name }}</option> }
            </select>
          </label>
          <label>Contraseña
            <input class="input" name="p1" autocomplete="new-password" [type]="showPass() ? 'text' : 'password'" [ngModel]="nPass()" (ngModelChange)="nPass.set($event)" />
          </label>
          <label>Confirmar contraseña
            <input class="input" name="p2" autocomplete="new-password" [type]="showPass() ? 'text' : 'password'" [ngModel]="nPass2()" (ngModelChange)="nPass2.set($event)" />
          </label>
        </div>
        <div class="pw">
          @for (r of rules(nPass(), nEmail()); track r.text) { <span class="rule" [class.ok]="r.ok">{{ r.ok ? '✓' : '○' }} {{ r.text }}</span> }
          <span class="rule" [class.ok]="nPass().length > 0 && nPass() === nPass2()">{{ nPass().length > 0 && nPass() === nPass2() ? '✓' : '○' }} Las dos coinciden</span>
          <span class="pw-acts">
            <button class="btn-ghost" type="button" (click)="showPass.set(!showPass())">{{ showPass() ? 'Ocultar' : 'Mostrar' }}</button>
            <button class="btn-ghost" type="button" (click)="suggest('new')">Sugerir una segura</button>
          </span>
        </div>
        <div class="preview">
          <span>Con las políticas actuales, este usuario tendría:</span>
          @for (p of preview(); track p.agent) {
            <span class="chip" [class.ok]="p.allowed" [class.no]="!p.allowed" [title]="p.reason">{{ p.name }} · {{ p.allowed ? 'acceso' : 'sin acceso' }}</span>
          }
          <a routerLink="/politicas" class="lnk">Ver políticas</a>
        </div>
        @if (formMsg(); as m) { <p class="msg" [class.err]="!m.ok">{{ m.text }}</p> }
        <button class="btn-grad small" type="submit" [disabled]="busy() || !nName().trim() || !emailOk(nEmail()) || !passOk(nPass(), nPass2(), nEmail())">{{ busy() ? 'Creando…' : 'Crear usuario' }}</button>
      </form>
    }

    @if (editId(); as id) {
      <form class="new edit" (ngSubmit)="saveEdit()">
        <h3>Editar usuario <small class="idref">{{ store.userById(id)?.ref }}</small></h3>
        <div class="ng">
          <label>Nombre completo<input class="input" name="en" [ngModel]="eName()" (ngModelChange)="eName.set($event)" /></label>
          <label>Correo (usuario para ingresar)<input class="input" name="ee" type="email" [ngModel]="eEmail()" (ngModelChange)="eEmail.set($event)"
            [attr.aria-invalid]="eEmail() && !emailOk(eEmail()) ? 'true' : null" aria-describedby="e-email-err" />
            @if (eEmail() && !emailOk(eEmail())) { <small id="e-email-err" class="field-err" role="alert">Correo no válido</small> }
          </label>
          <label>Empresa
            <select class="input" name="ec" [ngModel]="eCompany()" (ngModelChange)="eCompany.set($event)">
              @for (c of companies; track c.code) { <option [value]="c.code">{{ c.name }}</option> }
            </select>
          </label>
          <label>Rol en el portal
            <select class="input" name="er" [ngModel]="eRole()" (ngModelChange)="eRole.set($event)" [disabled]="store.userById(id)?.email === auth.user()?.email">
              @for (r of store.portalRoles(); track r.code) { <option [value]="r.code">{{ r.name }}</option> }
            </select>
          </label>
        </div>
        <div class="edit-acts">
          <button class="btn-grad small" type="submit" [disabled]="busy() || !emailOk(eEmail())">Guardar datos</button>
          <button class="btn-ghost" type="button" (click)="closeEdit()">Cerrar</button>
        </div>

        <h4>Cambiar contraseña <small>(por ejemplo, si la persona la olvidó)</small></h4>
        <div class="ng">
          <label>Nueva contraseña
            <input class="input" name="ep1" autocomplete="new-password" [type]="showPass() ? 'text' : 'password'" [ngModel]="ePass()" (ngModelChange)="ePass.set($event)" />
          </label>
          <label>Confirmar nueva contraseña
            <input class="input" name="ep2" autocomplete="new-password" [type]="showPass() ? 'text' : 'password'" [ngModel]="ePass2()" (ngModelChange)="ePass2.set($event)" />
          </label>
        </div>
        <div class="pw">
          @for (r of rules(ePass(), eEmail()); track r.text) { <span class="rule" [class.ok]="r.ok">{{ r.ok ? '✓' : '○' }} {{ r.text }}</span> }
          <span class="rule" [class.ok]="ePass().length > 0 && ePass() === ePass2()">{{ ePass().length > 0 && ePass() === ePass2() ? '✓' : '○' }} Las dos coinciden</span>
          <span class="pw-acts">
            <button class="btn-ghost" type="button" (click)="showPass.set(!showPass())">{{ showPass() ? 'Ocultar' : 'Mostrar' }}</button>
            <button class="btn-ghost" type="button" (click)="suggest('edit')">Sugerir una segura</button>
            <button class="btn-grad small" type="button" [disabled]="busy() || !passOk(ePass(), ePass2(), eEmail())" (click)="savePassword()">Cambiar contraseña</button>
          </span>
        </div>
        @if (editMsg(); as m) { <p class="msg" [class.err]="!m.ok">{{ m.text }}</p> }
      </form>
    }

    <div class="table" (click)="menuFor.set(null)">
      <div class="tr th">
        <span>ID</span><span>Usuario</span><span>Empresa</span><span>Rol</span><span>Agentes</span><span>Último acceso</span><span>Estado</span><span class="sr-only">Acciones</span>
      </div>
      @for (u of rows(); track u.email) {
        @let role = store.roleByCode(u.role);
        <div class="tr" [class.off]="u.status === 'Suspendido'">
          <span class="mono" [title]="'UUID: ' + u.id">{{ u.ref }}</span>
          <span class="who">
            <b>{{ u.name }}</b>@if (u.email === auth.user()?.email) { <em class="you">tú</em> }
            <em class="block" [title]="u.email">{{ u.email }}</em>
          </span>
          <span class="small"><ph-icon name="building" [size]="13" /> {{ companyName(u.company) }}</span>
          <span><span class="tag" [class]="'tag tone-' + role?.tone">{{ role?.name }}</span></span>
          <span class="agents">
            @for (a of agents; track a.code) {
              @let d = store.agentAccess(u, a.code);
              @let k = u.email + '|' + a.code;
              <span class="pill-wrap">
                <button type="button" class="pill" [class.ok]="d.allowed" [class.no]="!d.allowed"
                        [title]="a.name + ': ' + d.reason" [attr.aria-describedby]="tip() === k ? 'tip-' + k : null"
                        [attr.aria-label]="a.name + ': ' + (d.allowed ? 'con acceso' : d.code === 'AGENT_SUSPENDED' ? 'agente suspendido' : 'sin acceso') + '. ' + d.reason"
                        (click)="$event.stopPropagation(); toggleTip(k)" (focus)="tip.set(k)" (blur)="tip.set(null)" (keydown.escape)="tip.set(null)">
                  {{ d.allowed ? '✓' : '✕' }} {{ a.name }}@if (d.code === 'AGENT_SUSPENDED') { · Agente suspendido }
                </button>
                @if (tip() === k) { <span class="tip" role="status" [id]="'tip-' + k">{{ d.reason }}</span> }
              </span>
            }
          </span>
          <span class="mono small last">{{ u.lastLoginAt ? (u.lastLoginAt | date: 'dd/MM/yyyy HH:mm' : '-0500') : 'Nunca' }}</span>
          <span><span class="st" [class.on]="u.status === 'Activo'" [class.warn]="u.status === 'Pendiente'">● {{ u.status }}</span></span>
          <span class="acts">
            @if (auth.can('users.manage') || auth.can('users.delete')) {
              <button class="btn-ghost kebab" type="button" aria-haspopup="menu" [attr.aria-expanded]="menuFor() === u.email"
                      [attr.aria-label]="'Acciones de ' + u.name" (click)="$event.stopPropagation(); menuFor.set(menuFor() === u.email ? null : u.email)"
                      (keydown.escape)="menuFor.set(null)">⋯</button>
              @if (menuFor() === u.email) {
                <div class="menu" role="menu" (click)="$event.stopPropagation()" (keydown.escape)="menuFor.set(null)">
                  @if (auth.can('users.manage')) {
                    <button role="menuitem" type="button" (click)="menuFor.set(null); openEdit(u)">Editar</button>
                  }
                  @if (u.email !== auth.user()?.email && auth.can('users.manage')) {
                    @if (u.status === 'Activo') {
                      <button role="menuitem" type="button" (click)="menuFor.set(null); suspend(u)">Suspender</button>
                    } @else {
                      <button role="menuitem" type="button" (click)="menuFor.set(null); toggleStatus(u.email, 'Activo')">Activar</button>
                    }
                  }
                  @if (u.email !== auth.user()?.email && auth.can('users.delete')) {
                    <button role="menuitem" type="button" class="danger" (click)="menuFor.set(null); remove(u)">Eliminar</button>
                  }
                </div>
              }
            }
          </span>
        </div>
      } @empty {
        <div class="empty">
          @if (filtersActive()) {
            <b>Sin resultados</b>
            <span>Ningún usuario coincide con los filtros aplicados.</span>
            <button class="btn-ghost" type="button" (click)="clearFilters()">Limpiar filtros</button>
          } @else {
            <b>Aún no hay usuarios</b>
          }
        </div>
      }
    </div>
    <ph-confirm-dialog />
    @if (delMsg(); as m) { <p class="msg" [class.err]="!m.ok">{{ m.text }}</p> }
    <p class="note">
      La <b>empresa</b> es a la que pertenece la persona; el acceso a cada agente lo deciden las <a routerLink="/politicas">políticas de acceso</a>
      (pasa el cursor, enfócalo con el teclado o tócalo para ver el motivo). Un usuario <b>suspendido</b> o <b>pendiente</b> no entra. Un agente <b>suspendido</b> no da acceso a nadie, ni al Superadministrador.
      Las suspensiones no borran datos; <b>eliminar</b> es la única acción definitiva (irreversible) y requiere que la persona no tenga políticas de acceso propias.
    </p>
  `,
  styleUrl: './users-tab.scss',
})
export class UsersTab {
  protected readonly store = inject(GovernanceStore);
  protected readonly auth = inject(AuthService);
  protected get companies() { return COMPANIES(); }
  protected get agents() { return AGENTS(); }
  protected readonly companyName = companyName;
  protected companyRef(code: string) { return companyByCode(code)?.ref ?? ''; }

  protected readonly q = signal('');
  protected readonly roleFilter = signal('');
  protected readonly companyFilter = signal('');

  protected readonly rows = computed(() => {
    const q = this.q().trim().toLowerCase();
    this.store.policies();
    return this.store.users().filter(
      (u) =>
        (!this.roleFilter() || u.role === this.roleFilter()) &&
        (!this.companyFilter() || u.company === this.companyFilter()) &&
        (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)),
    );
  });

  // ----- Nuevo usuario -----
  protected readonly showForm = signal(false);
  protected readonly nName = signal('');
  protected readonly nEmail = signal('');
  protected readonly nCompany = signal('TVIGIA');
  protected readonly nRole = signal('CONSULTANT');
  protected readonly formMsg = signal<{ ok: boolean; text: string } | null>(null);

  /** Vista previa del acceso que tendria el usuario segun su empresa (antes de crearlo). */
  protected readonly preview = computed(() => {
    // Usuario aun no creado: id provisional que no coincide con ninguno real (no le aplica ninguna politica personal).
    const probe = { id: '__preview__', ref: 'USR-(nuevo)', name: 'nuevo', email: this.nEmail().trim().toLowerCase(), role: this.nRole(), company: this.nCompany(), status: 'Activo' as const, lastAccess: '' };
    return AGENTS().map((a) => ({ agent: a.code, name: a.name, ...this.store.agentAccess(probe, a.code) }));
  });

  protected toggleForm() {
    this.showForm.update((v) => !v);
    this.formMsg.set(null);
  }

  // ----- Contraseña (creación y cambio): misma política que valida el servidor -----
  protected readonly nPass = signal('');
  protected readonly nPass2 = signal('');
  protected readonly showPass = signal(false);
  protected readonly busy = signal(false);

  /** Reglas de la política con su estado (para la lista de chequeo en vivo). */
  protected rules(pass: string, email: string) {
    const local = email.trim().toLowerCase().split('@')[0] ?? '';
    return [
      { ok: pass.length >= 10, text: 'Mínimo 10 caracteres' },
      { ok: /[A-ZÁÉÍÓÚÑ]/.test(pass), text: 'Una mayúscula' },
      { ok: /[a-záéíóúñ]/.test(pass), text: 'Una minúscula' },
      { ok: /\d/.test(pass), text: 'Un número' },
      { ok: /[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ\s]/.test(pass), text: 'Un símbolo (# $ % & * ! ?)' },
      { ok: pass.length > 0 && !/\s/.test(pass), text: 'Sin espacios' },
      { ok: pass.length > 0 && !(local.length >= 3 && pass.toLowerCase().includes(local)), text: 'No contiene el correo' },
    ];
  }
  protected passOk(pass: string, pass2: string, email: string) {
    return this.rules(pass, email).every((r) => r.ok) && pass === pass2;
  }

  /** Sugiere una contraseña que cumple la política (generada en el navegador con crypto). */
  protected suggest(target: 'new' | 'edit') {
    const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '#$%&*!?'];
    const rnd = (s: string) => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length];
    const all = sets.join('');
    const chars = [...sets.map(rnd), ...Array.from({ length: 8 }, () => rnd(all))];
    for (let i = chars.length - 1; i > 0; i--) {
      const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    const p = chars.join('');
    if (target === 'new') { this.nPass.set(p); this.nPass2.set(p); } else { this.ePass.set(p); this.ePass2.set(p); }
    this.showPass.set(true);
  }

  protected async create() {
    if (!this.passOk(this.nPass(), this.nPass2(), this.nEmail())) {
      return this.formMsg.set({ ok: false, text: this.nPass() !== this.nPass2() ? 'Las contraseñas no coinciden.' : 'La contraseña no cumple todas las reglas.' });
    }
    this.busy.set(true);
    const r = await this.store.addUser({ name: this.nName(), email: this.nEmail(), company: this.nCompany(), role: this.nRole(), password: this.nPass() });
    this.busy.set(false);
    if (!r.ok) return this.formMsg.set({ ok: false, text: r.reason });
    this.formMsg.set({ ok: true, text: `Usuario ${r.ref ?? ''} creado. Ya puede entrar con ${this.nEmail().trim().toLowerCase()} y la contraseña que definiste.` });
    this.nName.set(''); this.nEmail.set(''); this.nPass.set(''); this.nPass2.set(''); this.showPass.set(false);
  }

  // ----- Editar usuario (datos, rol y contraseña) -----
  protected readonly editId = signal<string | null>(null);
  protected readonly eName = signal('');
  protected readonly eEmail = signal('');
  protected readonly eCompany = signal('');
  protected readonly eRole = signal('');
  protected readonly ePass = signal('');
  protected readonly ePass2 = signal('');
  protected readonly editMsg = signal<{ ok: boolean; text: string } | null>(null);

  protected openEdit(u: { id: string; name: string; email: string; company: string; role: string }) {
    this.editId.set(u.id);
    this.eName.set(u.name); this.eEmail.set(u.email); this.eCompany.set(u.company); this.eRole.set(u.role);
    this.ePass.set(''); this.ePass2.set(''); this.editMsg.set(null); this.showPass.set(false);
  }

  protected closeEdit() {
    this.editId.set(null);
  }

  protected async saveEdit() {
    const id = this.editId();
    if (!id) return;
    this.busy.set(true);
    const r = await this.store.updateUser(id, { name: this.eName(), email: this.eEmail(), company: this.eCompany(), role: this.eRole() });
    this.busy.set(false);
    this.editMsg.set(r.ok ? { ok: true, text: 'Datos guardados.' } : { ok: false, text: r.reason });
  }

  protected async savePassword() {
    const id = this.editId();
    if (!id) return;
    if (!this.passOk(this.ePass(), this.ePass2(), this.eEmail())) {
      return this.editMsg.set({ ok: false, text: this.ePass() !== this.ePass2() ? 'Las contraseñas no coinciden.' : 'La contraseña no cumple todas las reglas.' });
    }
    this.busy.set(true);
    const r = await this.store.setPassword(id, this.ePass());
    this.busy.set(false);
    if (r.ok) { this.ePass.set(''); this.ePass2.set(''); }
    this.editMsg.set(r.ok ? { ok: true, text: 'Contraseña cambiada. Comunícasela a la persona por un canal seguro.' } : { ok: false, text: r.reason });
  }

  // ----- suspender / activar / eliminar (en la base) -----
  protected readonly delMsg = signal<{ ok: boolean; text: string } | null>(null);
  protected async toggleStatus(email: string, status: 'Activo' | 'Suspendido') {
    const r = await this.store.setStatus(email, status);
    if (!r.ok) this.delMsg.set({ ok: false, text: r.reason });
  }
  protected async suspend(u: { email: string; name: string }) {
    const ok = await this.dlg().ask({
      title: 'Suspender usuario',
      message: `¿Suspender a «${u.name}»? No podrá entrar al portal ni usar los agentes hasta que lo actives de nuevo.`,
      detail: 'Es reversible: la suspensión no borra datos.',
      confirmLabel: 'Suspender',
    });
    if (ok) await this.toggleStatus(u.email, 'Suspendido');
  }
  protected async remove(u: { email: string; name: string }) {
    const ok = await this.dlg().ask({
      title: 'Eliminar usuario',
      message: `Vas a eliminar a «${u.name}» (${u.email}).`,
      detail: 'Acción irreversible: es la única acción definitiva del portal (agentes y habilidades se archivan, no se borran). Si solo quieres impedir su acceso, suspéndelo.',
      confirmLabel: 'Eliminar definitivamente',
      danger: true,
      requireText: u.name,
    });
    if (!ok) return;
    const r = await this.store.deleteUser(u.email);
    this.delMsg.set(r.ok ? { ok: true, text: `Usuario «${u.name}» eliminado.` } : { ok: false, text: r.reason });
  }

  // ----- menú de acciones, tooltips de acceso, filtros y validación -----
  protected readonly dlg = viewChild.required(ConfirmDialog);
  protected readonly menuFor = signal<string | null>(null);
  protected readonly tip = signal<string | null>(null);
  protected toggleTip(k: string) { this.tip.update((c) => (c === k ? null : k)); }
  protected readonly filtersActive = computed(() => !!(this.q().trim() || this.roleFilter() || this.companyFilter()));
  protected clearFilters() { this.q.set(''); this.roleFilter.set(''); this.companyFilter.set(''); }
  protected emailOk(v: string) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim()); }
}
