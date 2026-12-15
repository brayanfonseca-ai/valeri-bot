import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { getToken } from './session-token';

/**
 * Cliente HTTP a la API administrativa real (Postgres vía Prisma/NestJS).
 * Base relativa /api/v1: en dev pasa por el proxy de Angular (proxy.conf.json);
 * en la demo de Nginx, el backend debe responder en el mismo origen o con CORS abierto.
 */
/**
 * Base de la API: en dev (ng serve) usa ruta relativa y pasa por el proxy (proxy.conf.json).
 * Fuera de localhost (demo de Nginx sin proxy), apunta al backend por su IP:puerto explicito,
 * porque Nginx solo sirve archivos estaticos y no reenvia /api.
 */
function resolveBase(): string {
  const { hostname, protocol, port } = window.location;
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
  // Solo el dev-server de Angular (puerto 4200, ng serve) tiene proxy a /api (proxy.conf.json).
  // Cualquier otro puerto (8090 = Nginx de la demo, estatico) debe llamar al backend directo.
  if (isLocal && port === '4200') return '/api/v1';
  // Producción: el portal se sirve por HTTPS (443) detrás de Caddy, que reenvía /api al backend.
  if (port === '' || port === '443' || port === '80') return '/api/v1';
  return `${protocol}//${hostname}:3000/api/v1`;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly base = resolveBase();

  private actorRef = '';
  private actorId = '';

  /** Base de la API (para recursos que carga el navegador directo, como imágenes). */
  baseUrl() {
    return this.base;
  }

  setActor(ref: string, id: string) {
    this.actorRef = ref;
    this.actorId = id;
  }

  clearActor() {
    this.actorRef = '';
    this.actorId = '';
  }

  private readonly blobs = new Map<string, Promise<string>>();

  /**
   * Descarga un recurso protegido (imagen) con el token y devuelve una URL blob utilizable en <img>.
   * El navegador no puede mandar Authorization en <img src>. Devuelve '' si falla. Cache por ruta.
   */
  blobUrl(path: string): Promise<string> {
    let p = this.blobs.get(path);
    if (!p) {
      p = firstValueFrom(this.http.get(`${this.base}${path}`, { headers: this.headers(), responseType: 'blob' }))
        .then((b) => URL.createObjectURL(b))
        .catch(() => { this.blobs.delete(path); return ''; });
      this.blobs.set(path, p);
    }
    return p;
  }

  /** Libera las URLs blob (al cerrar sesion). */
  clearBlobs() {
    for (const p of this.blobs.values()) void p.then((u) => { if (u) URL.revokeObjectURL(u); });
    this.blobs.clear();
  }

  private headers() {
    const h: Record<string, string> = {};
    const token = getToken();
    if (token) h['Authorization'] = `Bearer ${token}`;
    if (this.actorRef) h['X-Actor-Ref'] = this.actorRef;
    if (this.actorId) h['X-Actor-Id'] = this.actorId;
    return h;
  }

  get<T>(path: string): Promise<T> {
    return firstValueFrom(this.http.get<T>(`${this.base}${path}`, { headers: this.headers() }));
  }
  post<T>(path: string, body: unknown): Promise<T> {
    return firstValueFrom(this.http.post<T>(`${this.base}${path}`, body, { headers: this.headers() }));
  }
  patch<T>(path: string, body: unknown): Promise<T> {
    return firstValueFrom(this.http.patch<T>(`${this.base}${path}`, body, { headers: this.headers() }));
  }
  put<T>(path: string, body: unknown): Promise<T> {
    return firstValueFrom(this.http.put<T>(`${this.base}${path}`, body, { headers: this.headers() }));
  }
  delete<T>(path: string): Promise<T> {
    return firstValueFrom(this.http.delete<T>(`${this.base}${path}`, { headers: this.headers() }));
  }
}
