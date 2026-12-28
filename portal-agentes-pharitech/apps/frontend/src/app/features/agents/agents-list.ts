import { Component, OnDestroy, computed, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { AgentCoversService, CoverFit, CoverPosition } from '../../core/agent-covers.service';
import { AGENTS, AgentKind, AgentMode, COMPANIES, agentByCode, companyName, slug } from '../../core/catalog';
import { ConfirmDialog } from '../../shared/confirm-dialog';
import { Icon } from '../../shared/icon';
import { CHANNEL_ES, GovernanceStore } from '../config/governance.store';
import { DesarrolloAccessService } from '../desarrollo/desarrollo-access';
import { AgentCard, AgentCardAction, AgentCardPerms } from './agent-card';
import { Router } from '@angular/router';

const CHANNELS = ['WhatsApp', 'Web', 'API', 'Voz', 'Interno'];

@Component({
  selector: 'ph-agents-list',
  imports: [FormsModule, RouterLink, Icon, ConfirmDialog, AgentCard],
  templateUrl: './agents-list.html',
  styleUrl: './agents-list.scss',
})
export class AgentsList implements OnDestroy {
  private readonly auth = inject(AuthService);
  protected readonly covers = inject(AgentCoversService);
  protected readonly store = inject(GovernanceStore);
  /** ¿Puede abrir Desarrollo? Para ofrecer «Diseñar su conversación» tras crear un agente. */
  protected readonly dev = inject(DesarrolloAccessService);
  protected readonly dlg = viewChild.required(ConfirmDialog);
  protected get agents() { return AGENTS(); }
  protected get companies() { return COMPANIES(); }
  protected get activeCompanies() { return COMPANIES().filter((c) => c.status === 'Activa'); }
  protected readonly companyName = companyName;
  protected readonly channels = CHANNELS;
  protected readonly kinds: AgentKind[] = ['Agente IA', 'Bot', 'Automatización', 'Multiagente'];
  protected readonly modes: AgentMode[] = ['Asistida', 'Autónoma', 'Híbrida'];

  /** Query param ?denegado=<agente> que pone el guard cuando bloquea una ficha. */
  readonly denegado = input<string>('');

  protected readonly canCreate = computed(() => this.auth.can('agents.create'));
  protected readonly canSuspend = computed(() => this.auth.can('agents.suspend'));
  protected readonly canDelete = computed(() => this.auth.can('agents.delete'));
  protected readonly canUpdate = computed(() => this.auth.can('agents.update'));
  /** Permisos del menú de cada tarjeta (los mismos permisos de siempre; el backend vuelve a exigirlos). */
  protected readonly perms = computed<AgentCardPerms>(() => ({
    edit: this.canUpdate(), image: this.covers.canEdit(), suspend: this.canSuspend(), archive: this.canDelete(),
  }));
  private readonly router = inject(Router);

  protected onAction(code: string, act: AgentCardAction) {
    const a = agentByCode(code);
    if (!a) return;
    if (act === 'edit') this.openEdit(code);
    if (act === 'image') this.openCover(a.id, a.name);
    if (act === 'simulation') void this.router.navigate(['/agentes', a.code]);
    if (act === 'toggle') void this.toggleStatus(a.code, a.name, a.status);
    if (act === 'archive') void this.remove(a.code, a.name);
  }

  // ----- editar información -----
  protected readonly editing = signal<{ code: string; name: string; tagline: string; kind: AgentKind; mode: AgentMode; environment: string; channels: string[] } | null>(null);
  protected readonly envs = ['', 'Desarrollo', 'QA', 'Producción'];
  protected readonly channelOpts = Object.values(CHANNEL_ES);
  protected toggleChannel(c: string) {
    this.editing.update((e) => (e ? { ...e, channels: e.channels.includes(c) ? e.channels.filter((x) => x !== c) : [...e.channels, c] } : e));
  }
  protected readonly editBusy = signal(false);
  protected readonly editMsg = signal('');
  private openEdit(code: string) {
    const a = agentByCode(code);
    if (!a) return;
    this.editMsg.set('');
    this.editing.set({ code, name: a.name, tagline: a.tagline, kind: a.kind, mode: a.mode, environment: a.environment, channels: [...a.channels] });
  }
  protected editField(k: 'name' | 'tagline' | 'kind' | 'mode' | 'environment', v: string) {
    this.editing.update((e) => (e ? { ...e, [k]: v } : e));
  }
  protected async saveEdit() {
    const e = this.editing();
    if (!e) return;
    this.editBusy.set(true);
    const r = await this.store.updateAgent(e.code, e);
    this.editBusy.set(false);
    if (!r.ok) { this.editMsg.set(r.reason); return; }
    this.editing.set(null);
    this.delMsg.set({ ok: true, text: `Información de «${e.name}» actualizada.` });
  }
  protected readonly delMsg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly myCompany = computed(() => companyName(this.auth.user()?.company ?? ''));
  protected readonly cards = computed(() => {
    this.store.policies();
    return AGENTS().map((agent) => ({ agent, access: this.auth.agentAccess(agent.code) }));
  });
  protected readonly deniedAgent = computed(() => {
    const code = this.denegado();
    const a = code ? agentByCode(code) : undefined;
    return a ? { name: a.name, reason: this.auth.agentAccess(code).reason } : null;
  });

  // ----- imagen de la tarjeta (solo Superadministrador y Administrador delegado) -----
  protected readonly coverFor = signal<{ id: string; name: string } | null>(null);
  protected readonly coverFile = signal<File | null>(null);
  protected readonly coverPreview = signal<string | null>(null);
  protected readonly coverFit = signal<CoverFit>('cover');
  protected readonly coverPos = signal<CoverPosition>('center');
  protected readonly coverBusy = signal(false);
  protected readonly coverMsg = signal<string>('');

  constructor() {
    void this.covers.load();
    void this.dev.check();
  }

  ngOnDestroy() {
    this.revokePreview();
  }

  protected coverStyle(agentId: string) {
    const m = this.covers.covers()[agentId];
    return m ? { 'object-fit': m.fit, 'object-position': 'center ' + m.position } : null;
  }

  protected openCover(id: string, name: string) {
    const m = this.covers.covers()[id];
    this.coverFor.set({ id, name });
    this.revokePreview();
    this.coverFile.set(null);
    this.coverPreview.set(this.covers.url(id));
    this.coverFit.set(m?.fit ?? 'cover');
    this.coverPos.set(m?.position ?? 'center');
    this.coverMsg.set('');
  }

  protected closeCover() {
    this.coverFor.set(null);
    this.revokePreview();
  }

  protected pickCover(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0] ?? null;
    if (!f) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(f.type)) { this.coverMsg.set('Usa una imagen PNG, JPG o WebP.'); return; }
    if (f.size > 2 * 1024 * 1024) { this.coverMsg.set('La imagen supera 2 MB.'); return; }
    this.revokePreview();
    this.coverFile.set(f);
    this.coverPreview.set(URL.createObjectURL(f));
    this.coverMsg.set('');
  }

  protected async saveCover() {
    const a = this.coverFor();
    if (!a) return;
    const file = this.coverFile();
    if (!file && !this.covers.covers()[a.id]) { this.coverMsg.set('Elige una imagen primero.'); return; }
    this.coverBusy.set(true);
    const r = file
      ? await this.covers.upload(a.id, file, this.coverFit(), this.coverPos())
      : await this.covers.adjust(a.id, this.coverFit(), this.coverPos());
    this.coverBusy.set(false);
    if (!r.ok) { this.coverMsg.set(r.reason ?? 'No se pudo guardar.'); return; }
    this.delMsg.set({ ok: true, text: `Imagen de «${a.name}» guardada.` });
    this.closeCover();
  }

  protected async removeCover() {
    const a = this.coverFor();
    if (!a || !(await this.dlg().ask({ title: 'Quitar imagen', message: `¿Quitar la imagen de «${a.name}»?`, detail: 'La tarjeta vuelve a mostrar la identidad de Nébula.', confirmLabel: 'Quitar imagen', danger: true }))) return;
    this.coverBusy.set(true);
    const r = await this.covers.remove(a.id);
    this.coverBusy.set(false);
    if (!r.ok) { this.coverMsg.set(r.reason ?? 'No se pudo quitar.'); return; }
    this.delMsg.set({ ok: true, text: `Imagen de «${a.name}» quitada.` });
    this.closeCover();
  }

  private revokePreview() {
    const u = this.coverPreview();
    // Solo se libera la vista previa de un archivo local; la portada guardada es un blob cacheado y compartido.
    if (this.coverFile() && u?.startsWith('blob:')) URL.revokeObjectURL(u);
  }

  // ----- nuevo agente (RF-02) -----
  protected readonly showForm = signal(false);
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly f = signal(this.blank());

  private blank() {
    return {
      name: '', code: '', tagline: '', kind: 'Agente IA' as AgentKind, mode: 'Asistida' as AgentMode,
      channels: ['WhatsApp'] as string[], technology: '', environment: 'Desarrollo' as 'Desarrollo' | 'QA' | 'Producción',
      ownerCompany: 'TVIGIA', functionalOwner: '', technicalOwner: '', companies: [] as string[],
    };
  }

  protected set(k: string, v: unknown) {
    this.f.update((x) => {
      const next = { ...x, [k]: v } as ReturnType<typeof this.blank>;
      if (k === 'name' && (!x.code || x.code === slug(x.name))) next.code = slug(String(v));
      return next;
    });
  }

  protected toggleIn(list: 'channels' | 'companies', value: string) {
    this.f.update((x) => ({ ...x, [list]: x[list].includes(value) ? x[list].filter((v) => v !== value) : [...x[list], value] }));
  }

  protected async create() {
    const v = this.f();
    const r = await this.store.addAgent(v);
    if (!r.ok) return this.msg.set({ ok: false, text: r.reason });
    this.msg.set({ ok: true, text: `«${v.name}» creado con su Inicio de la conversación listo. Nadie lo ve hasta que crees una política de acceso y sus habilidades.` });
    this.f.set(this.blank());
    this.showForm.set(false);
  }

  /** Suspender un agente = el bot no ofrece ninguna opción en WhatsApp hasta reactivarlo. */
  protected async toggleStatus(code: string, name: string, status: 'Activo' | 'Suspendido') {
    const next = status === 'Activo' ? 'Suspendido' : 'Activo';
    if (next === 'Suspendido' && !(await this.dlg().ask({
      title: 'Suspender agente',
      message: `¿Suspender «${name}»? Deja de atender todas sus opciones en WhatsApp hasta que lo reactives.`,
      detail: 'Un agente suspendido no da acceso a nadie, tampoco al Superadministrador. Es reversible.',
      confirmLabel: 'Suspender agente',
    }))) return;
    const r = await this.store.setAgentStatus(code, next);
    this.delMsg.set(r.ok ? { ok: true, text: `«${name}» ${next === 'Activo' ? 'reactivado' : 'suspendido'}.` } : { ok: false, text: r.reason });
  }

  /** Archivar reemplaza a "eliminar": nada se borra; el SUPERADMIN lo restaura desde Archivo. */
  protected async remove(code: string, name: string) {
    if (!(await this.dlg().ask({
      title: 'Archivar agente',
      message: `¿Archivar el agente «${name}»? Queda inactivo y deja de verse aquí.`,
      detail: 'No se borra nada: solo el Superadministrador puede restaurarlo desde Archivo (vuelve suspendido).',
      confirmLabel: 'Archivar',
      danger: true,
    }))) return;
    const r = await this.store.archiveAgent(code);
    this.delMsg.set(r.ok ? { ok: true, text: `Agente «${name}» archivado.` } : { ok: false, text: r.reason });
  }
}
