import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

interface LogoMeta { mime: string; updatedAt: string }

/** Roles que pueden cambiar el logo (el backend vuelve a validarlo). */
const EDITORES = ['SUPERADMIN', 'DELEGATED_ADMIN'];

/** Logo de cada empresa (UPLOADS_DIR/companies en el servidor). Mismo esquema que las portadas de agentes. */
@Injectable({ providedIn: 'root' })
export class CompanyLogosService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  /** companyId (UUID) -> metadatos del logo. */
  readonly logos = signal<Record<string, LogoMeta>>({});
  private readonly blobs = signal<Record<string, string>>({});
  readonly canEdit = computed(() => EDITORES.includes(this.auth.user()?.role ?? ''));
  private loaded = false;

  async load(force = false) {
    if (this.loaded && !force) return;
    this.loaded = true;
    try {
      const r = await this.api.get<{ data: Record<string, LogoMeta> }>('/admin/company-logos');
      this.logos.set(r.data ?? {});
      for (const [id, m] of Object.entries(r.data ?? {})) void this.fetchImage(id, m);
    } catch { this.loaded = false; /* sin logos: se muestran las iniciales */ }
  }

  private async fetchImage(id: string, m: LogoMeta) {
    const u = await this.api.blobUrl(`/admin/company-logos/${id}/image?v=${encodeURIComponent(m.updatedAt)}`);
    if (u) this.blobs.update((b) => ({ ...b, [id]: u }));
  }

  /** URL (blob) del logo; null mientras carga o si no tiene. */
  url(companyId: string) {
    return this.logos()[companyId] ? (this.blobs()[companyId] ?? null) : null;
  }

  async upload(companyId: string, file: File): Promise<{ ok: boolean; reason?: string }> {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return { ok: false, reason: 'Usa una imagen PNG, JPG o WebP.' };
    if (file.size > 2 * 1024 * 1024) return { ok: false, reason: 'La imagen supera 2 MB.' };
    const fd = new FormData();
    fd.append('image', file);
    try {
      const r = await this.api.post<{ data: LogoMeta }>(`/admin/company-logos/${companyId}`, fd);
      this.logos.update((l) => ({ ...l, [companyId]: r.data }));
      void this.fetchImage(companyId, r.data);
      return { ok: true };
    } catch (e) { return { ok: false, reason: msg(e) }; }
  }

  async remove(companyId: string): Promise<{ ok: boolean; reason?: string }> {
    try {
      await this.api.delete(`/admin/company-logos/${companyId}`);
      this.logos.update((l) => { const n = { ...l }; delete n[companyId]; return n; });
      return { ok: true };
    } catch (e) { return { ok: false, reason: msg(e) }; }
  }
}

function msg(e: unknown) {
  if (e instanceof HttpErrorResponse) {
    const m = (e.error as { message?: string | string[] } | null)?.message;
    return Array.isArray(m) ? m.join(' ') : m || `No se pudo guardar (HTTP ${e.status}).`;
  }
  return 'No se pudo guardar. Intenta de nuevo.';
}
