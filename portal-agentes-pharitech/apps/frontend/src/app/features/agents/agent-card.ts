import { Component, ElementRef, HostListener, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AgentInfo } from '../../core/catalog';
import { Icon } from '../../shared/icon';

/** Permisos del usuario sobre las acciones del menú de la tarjeta (se calculan una vez en el catálogo). */
export interface AgentCardPerms { edit: boolean; image: boolean; suspend: boolean; archive: boolean; }
export type AgentCardAction = 'edit' | 'image' | 'simulation' | 'toggle' | 'archive';

/**
 * Tarjeta compacta del catálogo de agentes (reutilizable). Un único botón principal «Gestionar agente»;
 * el resto de acciones vive en el menú de tres puntos y solo aparece si el usuario tiene el permiso.
 * Altura fija: los textos largos se truncan y las listas se resumen («+N»), nunca crecen.
 */
@Component({
  selector: 'ph-agent-card',
  imports: [RouterLink, Icon],
  template: `
    @let a = agent();
    <article class="card" [class.susp]="a.status !== 'Activo'" [class.locked]="!allowed()" [attr.aria-label]="'Agente ' + a.name">
      <!-- Portada a lo ancho: usa el ajuste (rellenar / imagen completa) y la posición elegidos al subir la imagen. -->
      <div class="cover" [class.empty]="!cover()" aria-hidden="true">
        @if (cover(); as src) { <img [src]="src" alt="" style="object-fit: cover" [style.object-position]="'center ' + (coverPos() === 'center' ? 'top' : coverPos())" /> }
        @else { <span class="cover-ini">{{ a.name.charAt(0) }}</span> }
      </div>
      <header>
        <div class="id">
          <h3 [title]="a.name">{{ a.name }}</h3>
          <span class="idref">{{ a.ref }}</span>
        </div>
        <span class="state" [class.on]="a.status === 'Activo'">
          <i aria-hidden="true"></i>{{ a.status === 'Activo' ? 'Activo' : 'Suspendido' }}
        </span>
        @if (hasMenu()) {
          <div class="menu">
            <button type="button" class="kebab" (click)="toggleMenu($event)" [attr.aria-expanded]="open()" aria-haspopup="menu"
              [attr.aria-label]="'Más acciones de ' + a.name">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg>
            </button>
            @if (open()) {
              <div class="pop" role="menu" (keydown)="menuKey($event)">
                @if (perms().edit) { <button type="button" role="menuitem" (click)="emit('edit')"><ph-icon name="editar" [size]="15" /> Editar información</button> }
                @if (perms().image) { <button type="button" role="menuitem" (click)="emit('image')"><ph-icon name="agregar" [size]="15" /> Cambiar imagen</button> }
                @if (a.simulation && allowed()) { <button type="button" role="menuitem" (click)="emit('simulation')"><ph-icon name="simular" [size]="15" /> Abrir simulación</button> }
                @if (perms().suspend) {
                  <button type="button" role="menuitem" (click)="emit('toggle')"><ph-icon name="alerta" [size]="15" /> {{ a.status === 'Activo' ? 'Suspender' : 'Reactivar' }}</button>
                }
                @if (perms().archive) { <button type="button" role="menuitem" class="danger" (click)="emit('archive')"><ph-icon name="archivo" [size]="15" /> Archivar</button> }
              </div>
            }
          </div>
        }
      </header>

      <p class="desc" [title]="a.tagline">{{ a.tagline || 'Sin descripción funcional.' }}</p>

      <dl class="meta">
        <div><dt>Tipo</dt><dd>{{ a.kind }}</dd></div>
        <div><dt>Canal</dt><dd [class.empty]="!a.channels.length">{{ a.channels.length ? a.channels.join(', ') : 'Sin registrar' }}</dd></div>
        <div><dt>Entorno</dt><dd><span class="env" [class.empty]="!a.environment">{{ a.environment || 'Sin registrar' }}</span></dd></div>
      </dl>

      <ul class="kpis" aria-label="Indicadores">
        <li><b>{{ a.skills.length }}</b><span>Habilidades</span></li>
        <li><b>{{ activeSkills() }}</b><span>Activas</span></li>
        <li><b>{{ a.companies.length }}</b><span>Empresas consumidoras</span></li>
      </ul>

      <p class="rel" [title]="admins().full"><span>Administración</span> {{ admins().short }}</p>
      <p class="rel" [title]="consumers().full"><span>Consumo</span> {{ consumers().short }}</p>

      <p class="access" [class.no]="!allowed()" [title]="reason()">
        <ph-icon [name]="allowed() ? 'verificado' : 'roles'" [size]="13" />
        {{ allowed() ? 'Tienes acceso' : 'Sin acceso: ' + reason() }}
      </p>

      <footer>
        <a class="btn-grad small main" [routerLink]="['/agentes', a.code, 'ficha']" [queryParams]="{ tab: 'resumen' }"
          [attr.aria-label]="'Gestionar agente ' + a.name">Gestionar agente <ph-icon name="arrow" [size]="14" /></a>
      </footer>
    </article>
  `,
  styleUrl: './agent-card.scss',
})
export class AgentCard {
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly agent = input.required<AgentInfo>();
  readonly allowed = input(false);
  readonly reason = input('');
  readonly cover = input<string | null>(null);
  /** Ajuste de la portada guardado con la imagen: rellenar (cover) o imagen completa (contain), y posición vertical. */
  readonly coverFit = input<'cover' | 'contain'>('cover');
  readonly coverPos = input<'top' | 'center' | 'bottom'>('center');
  readonly perms = input<AgentCardPerms>({ edit: false, image: false, suspend: false, archive: false });
  /** Nombre visible de cada empresa (código → nombre). */
  readonly companyName = input<(code: string) => string>((c) => c);
  readonly action = output<AgentCardAction>();

  protected readonly open = signal(false);
  protected readonly activeSkills = computed(() => this.agent().skills.filter((s) => s.status === 'Activa').length);
  protected readonly hasMenu = computed(() => {
    const p = this.perms();
    return p.edit || p.image || p.suspend || p.archive || (this.agent().simulation && this.allowed());
  });
  /** Máximo 2 nombres y «+N»: la tarjeta no crece con la cantidad de empresas. */
  protected readonly consumers = computed(() => {
    const names = this.agent().companies.map((c) => this.companyName()(c));
    if (!names.length) return { short: 'Ninguna empresa', full: 'Ninguna empresa consume este agente' };
    const short = names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '');
    return { short, full: names.join(', ') };
  });

  /** Administradoras registradas; sin registro se administra por rol (transición), y así se dice. */
  protected readonly admins = computed(() => {
    const SC: Record<string, string> = { FULL: 'Completa', OPERATE: 'Operar', READ: 'Solo lectura' };
    const list = (this.agent().adminCompanies ?? []).map((x) => `${this.companyName()(x.code)} (${SC[x.scope] ?? x.scope})`);
    if (!list.length) return { short: 'Por rol del portal', full: 'Sin empresas administradoras registradas: lo administran los roles con permiso' };
    return { short: list.slice(0, 2).join(', ') + (list.length > 2 ? ` +${list.length - 2}` : ''), full: list.join(', ') };
  });

  protected toggleMenu(ev: Event) {
    ev.stopPropagation();
    this.open.update((v) => !v);
    if (this.open()) setTimeout(() => (this.host.nativeElement.querySelector('.pop button') as HTMLElement | null)?.focus());
  }
  protected emit(a: AgentCardAction) { this.open.set(false); this.action.emit(a); }
  protected menuKey(ev: KeyboardEvent) {
    const items = [...this.host.nativeElement.querySelectorAll('.pop button')] as HTMLElement[];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    if (ev.key === 'Escape') { this.open.set(false); (this.host.nativeElement.querySelector('.kebab') as HTMLElement | null)?.focus(); }
  }
  @HostListener('document:click', ['$event'])
  protected outside(ev: Event) { if (this.open() && !this.host.nativeElement.contains(ev.target as Node)) this.open.set(false); }
}
