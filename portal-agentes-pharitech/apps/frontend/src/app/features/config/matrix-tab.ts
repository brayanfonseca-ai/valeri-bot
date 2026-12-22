import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/auth.service';
import { Icon } from '../../shared/icon';
import { GovernanceStore, MODULES, Permission } from './governance.store';

@Component({
  selector: 'ph-matrix-tab',
  imports: [FormsModule, Icon],
  template: `
    <div class="bar">
      <label class="search"><ph-icon name="search" [size]="15" />
        <input [ngModel]="q()" (ngModelChange)="q.set($event)" placeholder="Buscar permiso" aria-label="Buscar permiso" />
      </label>
      <select class="input" [ngModel]="mod()" (ngModelChange)="mod.set($event)" aria-label="Módulo">
        <option value="">Todos los módulos</option>
        @for (m of modules; track m.id) { <option [value]="m.id">{{ m.name }}</option> }
      </select>
      <select class="input" [ngModel]="risk()" (ngModelChange)="risk.set($event)" aria-label="Riesgo">
        <option value="">Todo riesgo</option><option>Bajo</option><option>Medio</option><option>Alto</option>
      </select>
    </div>

    @if (!canEdit()) {
      <div class="ro">Modo solo lectura: tu rol no tiene <code>roles.manage</code>. Puedes revisar la matriz, pero no cambiarla.</div>
    }
    <div class="grid" [style.--cols]="store.portalRoles().length">
      <div class="head cell sticky"><b>Permiso</b></div>
      @for (r of store.portalRoles(); track r.code) {
        <div class="head cell center" [title]="r.name + ' · ' + store.peopleIn(r.code) + ' personas · ' + r.perms.length + ' de ' + store.permissions.length + ' permisos'">
          <span class="tag" [class]="'tag tone-' + r.tone">{{ r.name }}</span>
          <small>{{ store.peopleIn(r.code) }} pers. · {{ r.perms.length }}/{{ store.permissions.length }}</small>
        </div>
      }

      @for (m of visibleModules(); track m.id) {
        <div class="group cell"><i [style.background]="m.color"></i><div><b>{{ m.name }}</b><small>{{ m.help }}</small></div></div>
        @for (r of store.portalRoles(); track r.code) {
          <div class="group cell center"><span class="count">{{ countIn(m.id, r.code) }}/{{ totalIn(m.id) }}</span></div>
        }
        @for (p of permsOf(m.id); track p.code) {
          <div class="cell perm" [class.hi]="p.risk === 'Alto'">
            <div>
              <b>{{ p.label }}</b> <span class="act">{{ p.action }}</span> <span class="rk" [class]="'rk r-' + p.risk">{{ p.risk }}</span>
              <small>{{ p.help }} <code>{{ p.code }}</code> <span class="idref" [title]="'UUID: ' + p.id">{{ p.ref }}</span></small>
            </div>
          </div>
          @for (r of store.portalRoles(); track r.code) {
            <div class="cell center">
              @if (r.protectedRole) {
                <span class="lock" title="Rol protegido: no se puede restringir">✓</span>
              } @else {
                <input type="checkbox" [checked]="r.perms.includes(p.code)" (change)="toggle(r.code, p.code, $event)"
                  [disabled]="!canEdit() || busy() === r.code" [attr.aria-label]="r.name + ' · ' + p.label" />
              }
            </div>
          }
        }
      }
    </div>
    @if (error()) { <p class="note err" role="alert">{{ error() }}</p> }
    <p class="note">Cada cambio se guarda en la base de datos y queda en la pestaña <b>Auditoría</b>.</p>
  `,
  styleUrl: './matrix-tab.scss',
})
export class MatrixTab {
  protected readonly store = inject(GovernanceStore);
  private readonly auth = inject(AuthService);
  protected readonly canEdit = computed(() => this.auth.can('roles.manage'));
  protected readonly modules = MODULES;
  protected readonly q = signal('');
  protected readonly mod = signal('');
  protected readonly risk = signal('');
  /** code del rol que se esta guardando (bloquea su columna mientras tanto). */
  protected readonly busy = signal<string | null>(null);
  protected readonly error = signal('');

  protected async toggle(roleCode: string, permCode: string, ev: Event) {
    const box = ev.target as HTMLInputElement;
    this.busy.set(roleCode);
    this.error.set('');
    const r = await this.store.togglePermission(roleCode, permCode);
    this.busy.set(null);
    if (!r.ok) {
      box.checked = !box.checked; // revierte la casilla: la base no cambio
      this.error.set(r.reason);
    }
  }

  private readonly filtered = computed<Permission[]>(() => {
    const q = this.q().trim().toLowerCase();
    return this.store.permissions.filter(
      (p) =>
        (!this.mod() || p.module === this.mod()) &&
        (!this.risk() || p.risk === this.risk()) &&
        (!q || p.label.toLowerCase().includes(q) || p.code.includes(q)),
    );
  });

  protected readonly visibleModules = computed(() =>
    MODULES.filter((m) => this.filtered().some((p) => p.module === m.id)),
  );

  protected permsOf(moduleId: string) {
    return this.filtered().filter((p) => p.module === moduleId);
  }
  protected totalIn(moduleId: string) {
    return this.store.permissions.filter((p) => p.module === moduleId).length;
  }
  protected countIn(moduleId: string, roleCode: string) {
    const role = this.store.roleByCode(roleCode);
    return this.store.permissions.filter((p) => p.module === moduleId && role?.perms.includes(p.code)).length;
  }
}
