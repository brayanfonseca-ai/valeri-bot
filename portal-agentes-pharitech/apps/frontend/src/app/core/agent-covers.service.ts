import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

export type CoverFit = 'cover' | 'contain';
export type CoverPosition = 'top' | 'center' | 'bottom';
export interface CoverMeta { mime: string; fit: CoverFit; position: CoverPosition; updatedAt: string }
export interface CoverResult { ok: boolean; reason?: string }

/** Roles que pueden cambiar la imagen del agente (el backend vuelve a validarlo). */
const EDITORES = ['SUPERADMIN', 'DELEGATED_ADMIN'];

/** Imagen de portada de cada agente en el Catálogo (UPLOADS_DIR/agents en el servidor). */
@Injectable({ providedIn: 'root' })
export class AgentCoversService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  /** agentId (UUID) -> ajuste de su portada. */
  readonly covers = signal<Record<string, CoverMeta>>({});
  readonly canEdit = computed(() => EDITORES.includes(this.auth.user()?.role ?? ''));

  async load() {
    try {
      const r = await this.api.get<{ data: Record<string, CoverMeta> }>('/admin/agent-covers');
      this.covers.set(r.data ?? {});
      for (const [id, m] of Object.entries(r.data ?? {})) void this.fetchImage(id, m);
    } catch { /* sin portadas: se muestra la identidad JAN */ }
  }

  /** agentId -> URL blob de la imagen (se descarga con el token: <img> no puede mandar Authorization). */
  private readonly blobs = signal<Record<string, string>>({});

  private async fetchImage(agentId: string, m: CoverMeta) {
    const u = await this.api.blobUrl(`/admin/agent-covers/${agentId}/image?v=${encodeURIComponent(m.updatedAt)}`);
    if (u) this.blobs.update((b) => ({ ...b, [agentId]: u }));
  }

  /** URL (blob) de la imagen; null mientras carga o si el agente no tiene portada. */
  url(agentId: string) {
    return this.covers()[agentId] ? (this.blobs()[agentId] ?? null) : null;
  }

  async upload(agentId: string, file: File, fit: CoverFit, position: CoverPosition): Promise<CoverResult> {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return { ok: false, reason: 'Usa una imagen PNG, JPG o WebP.' };
    if (file.size > 2 * 1024 * 1024) return { ok: false, reason: 'La imagen supera 2 MB.' };
    const fd = new FormData();
    fd.append('image', file);
    fd.append('fit', fit);
    fd.append('position', position);
    return this.run(() => this.api.post<{ data: CoverMeta }>(`/admin/agent-covers/${agentId}`, fd), agentId);
  }

  adjust(agentId: string, fit: CoverFit, position: CoverPosition): Promise<CoverResult> {
    return this.run(() => this.api.patch<{ data: CoverMeta }>(`/admin/agent-covers/${agentId}`, { fit, position }), agentId);
  }

  async remove(agentId: string): Promise<CoverResult> {
    try {
      await this.api.delete(`/admin/agent-covers/${agentId}`);
      this.covers.update((c) => { const n = { ...c }; delete n[agentId]; return n; });
      return { ok: true };
    } catch (e) { return { ok: false, reason: msg(e) }; }
  }

  private async run(call: () => Promise<{ data: CoverMeta }>, agentId: string): Promise<CoverResult> {
    try {
      const r = await call();
      this.covers.update((c) => ({ ...c, [agentId]: r.data }));
      void this.fetchImage(agentId, r.data);
      return { ok: true };
    } catch (e) { return { ok: false, reason: msg(e) }; }
  }
}

function msg(e: unknown) {
  if (e instanceof HttpErrorResponse) {
    const m = (e.error as { message?: string | string[] } | null)?.message;
    return Array.isArray(m) ? m.join(' ') : m || `No se pudo guardar (HTTP ${e.status}). Intenta de nuevo.`;
  }
  return 'No se pudo guardar. Intenta de nuevo.';
}
