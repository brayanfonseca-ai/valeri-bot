import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { Icon } from '../../shared/icon';

export interface FlowSummary {
  agent: { id: string; ref: string; code: string; name: string; description: string | null; type: string; status: string };
  hasFlow: boolean;
  version: number;
  estado: 'BORRADOR' | 'LISTO' | null;
  nombre: string | null;
  updatedAt: string | null;
}

const TIPOS = [
  { value: 'AI_AGENT', label: 'Agente IA' },
  { value: 'BOT', label: 'Bot' },
  { value: 'AUTOMATION', label: 'Automatización' },
  { value: 'MULTI_AGENT', label: 'Multiagente' },
];
const TIPO_LABEL: Record<string, string> = Object.fromEntries(TIPOS.map((t) => [t.value, t.label]));

/** Pantalla 1 del estudio: agentes con el estado de su flujo y alta de agentes (reutiliza POST /admin/agents). */
@Component({
  selector: 'ph-desarrollo',
  imports: [FormsModule, Icon],
  templateUrl: './desarrollo.html',
  styleUrl: './desarrollo.scss',
})
export class Desarrollo implements OnInit {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);

  protected readonly tipos = TIPOS;
  protected readonly tipoLabel = TIPO_LABEL;
  protected readonly items = signal<FlowSummary[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly showForm = signal(false);
  protected readonly busy = signal(false);
  protected readonly formMsg = signal('');
  protected readonly f = signal({ name: '', code: '', description: '', type: 'AI_AGENT' });
  private codeTouched = false;

  ngOnInit() { void this.load(); }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      const r = await this.api.get<{ data: FlowSummary[] }>('/admin/desarrollo/flujos');
      this.items.set(r.data);
    } catch (e) {
      this.error.set(msgOf(e, 'No se pudo cargar la lista de agentes.'));
    } finally {
      this.loading.set(false);
    }
  }

  protected set(k: 'name' | 'code' | 'description' | 'type', v: string) {
    const next = { ...this.f(), [k]: v };
    if (k === 'code') this.codeTouched = true;
    if (k === 'name' && !this.codeTouched) next.code = slugCode(v);
    this.f.set(next);
  }

  protected toggleForm() {
    this.showForm.set(!this.showForm());
    this.formMsg.set('');
  }

  async create() {
    const v = this.f();
    if (!v.name.trim() || !/^[a-z0-9_]{2,40}$/.test(v.code)) {
      this.formMsg.set('Escribe un nombre y un código de 2 a 40 caracteres (minúsculas, números o _).');
      return;
    }
    this.busy.set(true);
    this.formMsg.set('');
    try {
      // Mismo endpoint y DTO del Catálogo (CreateAgentDto): no se duplica la lógica de alta.
      const r = await this.api.post<{ data: { id: string } }>('/admin/agents', {
        name: v.name.trim(), code: v.code, description: v.description.trim() || undefined, type: v.type, mode: 'ASSISTED',
      });
      this.f.set({ name: '', code: '', description: '', type: 'AI_AGENT' });
      this.codeTouched = false;
      this.showForm.set(false);
      void this.router.navigate(['/desarrollo', r.data.id]);
    } catch (e) {
      this.formMsg.set(msgOf(e, 'No se pudo crear el agente.'));
    } finally {
      this.busy.set(false);
    }
  }

  protected open(it: FlowSummary) {
    void this.router.navigate(['/desarrollo', it.agent.id]);
  }

  protected fecha(d: string | null) {
    return d ? new Date(d).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  }
}

export function msgOf(e: unknown, fallback: string): string {
  const m = (e as { error?: { message?: string | string[] } })?.error?.message;
  return Array.isArray(m) ? m.join(' ') : m || fallback;
}

function slugCode(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}
