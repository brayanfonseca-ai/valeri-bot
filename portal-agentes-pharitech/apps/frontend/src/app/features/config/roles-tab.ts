import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { GovernanceStore, MODULES, Result, Role } from './governance.store';

interface RoleForm { name: string; code: string; kind: 'PORTAL' | 'BOT'; copyFrom: string; }
const EMPTY_FORM: RoleForm = { name: '', code: '', kind: 'PORTAL', copyFrom: '' };

@Component({
  selector: 'ph-roles-tab',
  imports: [RouterLink, FormsModule, ConfirmDialog],
  template: `
    <div class="info">
      Un <b>rol</b> es un paquete de permisos para un puesto de trabajo. Los roles <b>PORTAL</b> definen qué se administra en este portal; los roles <b>BOT</b> definen qué habilidades de los agentes puede usar una persona y
      <b>nunca</b> dan acceso al portal. Crea los tuyos desde cero o duplicando uno existente y ajusta en la <a routerLink="../matriz">Matriz de permisos</a>.
      Los roles <b>de fábrica</b> se pueden renombrar pero no eliminar.
    </div>

    @if (showForm()) {
      <form class="form" (ngSubmit)="create()">
        <h3>Nuevo rol</h3>
        <div class="grid">
          <label>Nombre
            <input class="input" name="name" [ngModel]="form().name" (ngModelChange)="setName($event)" placeholder="Ej.: Analista de nómina" maxlength="80" required />
          </label>
          <label>Código
            <input class="input mono" name="code" [ngModel]="form().code" (ngModelChange)="set('code', $event)" placeholder="ANALISTA_NOMINA" maxlength="40" required />
            <small>Único, en mayúsculas. Se genera del nombre.</small>
          </label>
          <label>Tipo
            <select class="input" name="kind" [ngModel]="form().kind" (ngModelChange)="set('kind', $event)">
              <option value="PORTAL">PORTAL · administra este portal</option>
              <option value="BOT">BOT · usa habilidades de agentes</option>
            </select>
          </label>
          <label>Copiar permisos de (opcional)
            <select class="input" name="copy" [ngModel]="form().copyFrom" (ngModelChange)="set('copyFrom', $event)" [disabled]="form().kind === 'BOT'">
              <option value="">Desde cero (sin permisos)</option>
              @for (r of store.portalRoles(); track r.code) { <option [value]="r.code">{{ r.name }} · {{ r.perms.length }} permisos</option> }
            </select>
          </label>
        </div>
        @if (formError()) { <p class="msg err" role="alert">{{ formError() }}</p> }
        <div class="actions">
          <button class="btn-ghost" type="button" (click)="closeForm()">Cancelar</button>
          <button class="btn-grad mini" type="submit" [disabled]="busy() === 'new'">{{ busy() === 'new' ? 'Creando…' : 'Crear rol' }}</button>
        </div>
      </form>
    }

    <!-- Tarjeta simple por rol: el detalle se abre al hacer clic -->
    <div class="cards">
      @for (r of store.roles(); track r.code) {
        <button type="button" class="role" [class.sel]="open()?.code === r.code" (click)="openRole(r)" [attr.aria-label]="'Ver detalle de ' + r.name">
          <span class="dot" [class]="'dot tone-' + r.tone"></span>
          <span class="nm"><b>{{ r.name }}</b><small>{{ r.ref }} · {{ r.kind }}{{ r.protectedRole ? ' · protegido' : '' }}</small></span>
          <span class="nums">
            <span><b>{{ store.peopleIn(r.code) }}</b> pers.</span>
            @if (r.kind === 'PORTAL') { <span><b>{{ r.perms.length }}</b> perm.</span> } @else { <span><b>{{ store.skillsForRole(r.code) }}</b> hab.</span> }
          </span>
        </button>
      }
      @if (canManage() && !showForm()) {
        <button class="role create" type="button" (click)="openForm()"><b>+</b><span class="nm"><b>Crear rol</b><small>Desde cero o copiando otro</small></span></button>
      }
    </div>
    @if (msg(); as m) { <p class="msg" [class.err]="!m.ok" role="status">{{ m.text }}</p> }
    <ph-confirm-dialog />

    <!-- Detalle del rol (panel lateral) -->
    @if (open(); as r) {
      <div class="scrim" (click)="closeRole()"></div>
      <aside class="drawer" role="dialog" [attr.aria-label]="'Detalle del rol ' + r.name">
        <header>
          @if (editing() === r.code) {
            <input class="input rename" [ngModel]="draft()" (ngModelChange)="draft.set($event)" (keydown.enter)="saveName(r)" (keydown.escape)="editing.set(null)" aria-label="Nuevo nombre" maxlength="80" />
          } @else {
            <span class="tag" [class]="'tag tone-' + r.tone">{{ r.name }}</span>
          }
          <button class="x" type="button" (click)="closeRole()" aria-label="Cerrar">✕</button>
        </header>
        <small class="meta"><span class="idref" [title]="'UUID: ' + r.id">{{ r.ref }}</span> · <code>{{ r.code }}</code> · {{ r.kind }} · {{ r.protectedRole ? 'PROTEGIDO' : r.origin === 'Base' ? 'DE FÁBRICA' : 'PERSONALIZADO' }}</small>
        <p class="desc">{{ r.description }}</p>

        <div class="kpis">
          <div><b>{{ store.peopleIn(r.code) }}</b><small>personas</small></div>
          @if (r.kind === 'PORTAL') {
            <div><b>{{ r.perms.length }}</b><small>de {{ store.permissions.length }} permisos</small></div>
            <div><b [class.hot]="store.highRisk(r.perms) > 0">{{ store.highRisk(r.perms) }}</b><small>de riesgo alto</small></div>
          } @else {
            <div><b>{{ store.skillsForRole(r.code) }}</b><small>habilidades</small></div>
            <div><b>0</b><small>permisos de portal</small></div>
          }
        </div>

        @if (r.kind === 'PORTAL') {
          <h4>Permisos</h4>
          @for (m of modules; track m.id) {
            @let ps = permsIn(r, m.id);
            @if (ps.length) {
              <div class="mod"><i [style.background]="m.color"></i><b>{{ m.name }}</b><small>{{ ps.length }}</small></div>
              <ul class="perms">@for (p of ps; track p.code) { <li [class.hi]="p.risk === 'Alto'">{{ p.label }} <span class="mono">{{ p.code }}</span></li> }</ul>
            }
          } 
          @if (!r.perms.length) { <p class="muted">Sin permisos todavía. Asígnalos en la Matriz.</p> }
        } @else {
          <p class="muted">Los roles de bots no entran al portal: sus habilidades se conceden en Habilidades → Autorización por rol.</p>
        }

        <footer>
          @if (editing() === r.code) {
            <button class="btn-grad mini" type="button" [disabled]="busy() === r.code" (click)="saveName(r)">Guardar</button>
            <button class="btn-ghost" type="button" (click)="editing.set(null)">Cancelar</button>
          } @else {
            @if (r.kind === 'PORTAL') {
              <a class="btn-grad mini" routerLink="../matriz">{{ r.protectedRole || !canManage() ? 'Ver en la matriz' : 'Editar permisos' }}</a>
            }
            @if (canManage()) {
              <button class="btn-ghost" type="button" [disabled]="r.protectedRole || busy() === r.code" (click)="startRename(r)"
                [title]="r.protectedRole ? 'El rol protegido no se puede modificar' : 'Cambiar el nombre'">Renombrar</button>
              <button class="btn-ghost" type="button" [disabled]="busy() === r.code" (click)="duplicate(r)">Duplicar</button>
            }
            @if (canDelete()) {
              <button class="btn-ghost danger" type="button" [disabled]="!deletable(r) || busy() === r.code" (click)="remove(r)"
                [title]="deleteHint(r)">Eliminar</button>
            }
          }
        </footer>
      </aside>
    }
  `,
  styleUrl: './roles-tab.scss',
})
export class RolesTab {
  protected readonly store = inject(GovernanceStore);
  protected readonly auth = inject(AuthService);
  protected readonly dlg = viewChild.required(ConfirmDialog);
  protected readonly canManage = computed(() => this.auth.can('roles.manage'));
  protected readonly canDelete = computed(() => this.auth.can('roles.delete'));
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  /** code del rol con una operacion en curso ('new' = formulario de creacion). */
  protected readonly busy = signal<string | null>(null);

  // ----- Crear -----
  protected readonly showForm = signal(false);
  protected readonly form = signal<RoleForm>({ ...EMPTY_FORM });
  protected readonly formError = signal('');
  /** true cuando el usuario edito el codigo a mano: deja de autogenerarse desde el nombre. */
  private codeTouched = false;

  // ----- Renombrar -----
  protected readonly editing = signal<string | null>(null);
  protected readonly draft = signal('');

  protected readonly modules = MODULES;

  // ----- Detalle (panel lateral) -----
  private readonly openCode = signal<string | null>(null);
  /** Rol abierto, siempre fresco del store (tras renombrar o cambiar permisos). */
  protected readonly open = computed(() => this.store.roles().find((r) => r.code === this.openCode()) ?? null);
  protected openRole(r: Role) {
    this.editing.set(null);
    this.openCode.set(r.code);
  }
  protected closeRole() {
    this.editing.set(null);
    this.openCode.set(null);
  }
  protected permsIn(r: Role, moduleId: string) {
    return this.store.permissions.filter((p) => p.module === moduleId && r.perms.includes(p.code));
  }

  protected color(module: string) {
    return MODULES.find((m) => m.id === module)?.color ?? '#788AA1';
  }

  protected deletable(r: Role) {
    return !r.protectedRole && r.origin !== 'Base' && this.store.peopleIn(r.code) === 0;
  }

  protected deleteHint(r: Role) {
    if (r.protectedRole) return 'El rol protegido no se puede eliminar';
    if (r.origin === 'Base') return 'Los roles de fábrica no se eliminan: duplícalo y elimina la copia si no la necesitas';
    const n = this.store.peopleIn(r.code);
    if (n > 0) return `Hay ${n} persona(s) con este rol. Reasígnalas antes de eliminarlo`;
    return 'Eliminar definitivamente';
  }

  protected openForm() {
    this.form.set({ ...EMPTY_FORM });
    this.formError.set('');
    this.codeTouched = false;
    this.showForm.set(true);
  }

  protected closeForm() {
    this.showForm.set(false);
  }

  protected setName(name: string) {
    this.form.update((f) => ({ ...f, name, code: this.codeTouched ? f.code : toCode(name) }));
    this.formError.set('');
  }

  protected set(k: 'code' | 'kind' | 'copyFrom', v: string) {
    if (k === 'code') this.codeTouched = true;
    this.form.update((f) => {
      const next = { ...f, [k]: k === 'code' ? toCode(v) : v } as RoleForm;
      if (k === 'kind' && v === 'BOT') next.copyFrom = '';
      return next;
    });
    this.formError.set('');
  }

  protected async create() {
    const f = this.form();
    if (this.store.roleByCode(f.code)) return this.formError.set(`Ya existe un rol con código ${f.code}.`);
    this.busy.set('new');
    const r = await this.store.createRole({ name: f.name, code: f.code, kind: f.kind, copyFrom: f.copyFrom || undefined });
    this.busy.set(null);
    if (!r.ok) return this.formError.set(r.reason);
    this.showForm.set(false);
    this.msg.set({ ok: true, text: `Rol «${f.name.trim()}» creado. Ajusta sus permisos en la Matriz.` });
  }

  protected startRename(r: Role) {
    this.draft.set(r.name);
    this.editing.set(r.code);
  }

  protected async saveName(r: Role) {
    if (this.draft().trim() === r.name) return this.editing.set(null);
    await this.run(r.code, this.store.renameRole(r.code, this.draft()), `Rol renombrado a «${this.draft().trim()}».`);
    if (this.msg()?.ok) this.editing.set(null);
  }

  protected async duplicate(r: Role) {
    await this.run(r.code, this.store.duplicateRole(r.code), `Se creó «${r.name} (copia)». Ya puedes renombrarla o eliminarla.`);
    if (this.msg()?.ok) this.closeRole();
  }

  protected async remove(r: Role) {
    const ok = await this.dlg().ask({
      title: 'Eliminar rol',
      message: `Vas a eliminar el rol «${r.name}» (${r.ref}).`,
      detail: 'Acción irreversible: es la única acción definitiva del portal (agentes y habilidades se archivan, no se borran).',
      confirmLabel: 'Eliminar definitivamente',
      danger: true,
      requireText: r.name,
    });
    if (!ok) return;
    await this.run(r.code, this.store.removeRole(r.code), `Rol «${r.name}» eliminado.`);
    if (this.msg()?.ok) this.closeRole();
  }

  private async run(code: string, op: Promise<Result>, okText: string) {
    this.busy.set(code);
    const res = await op;
    this.busy.set(null);
    this.msg.set(res.ok ? { ok: true, text: okText } : { ok: false, text: res.reason });
  }
}

/** "Analista de nómina" -> "ANALISTA_DE_NOMINA" */
function toCode(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}
