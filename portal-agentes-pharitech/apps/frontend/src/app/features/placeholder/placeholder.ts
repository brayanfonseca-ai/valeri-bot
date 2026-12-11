import { Component, input } from '@angular/core';

const TITLES: Record<string, string> = {
  empresas: 'Empresas',
  agentes: 'Agentes y bots',
  habilidades: 'Habilidades',
  usuarios: 'Usuarios',
  roles: 'Roles',
  permisos: 'Permisos',
  politicas: 'Políticas de acceso',
  auditoria: 'Auditoría',
  configuracion: 'Configuración',
};

// Pantalla provisional hasta implementar cada bloque (ver .kiro/specs/.../tasks.md).
@Component({
  selector: 'ph-placeholder',
  template: `
    <h1>{{ title() }}</h1>
    <div class="empty">
      <p>Esta sección se construye en un bloque posterior del plan.</p>
      <small>Consulta <span class="mono">tasks.md</span> para ver su orden.</small>
    </div>
  `,
  styles: `
    h1 { margin: 0 0 18px; font-size: 26px; }
    .empty { padding: 48px; text-align: center; border: 1px dashed var(--line); border-radius: 14px; color: var(--muted); }
    .empty p { margin: 0 0 6px; color: var(--text); }
  `,
})
export class Placeholder {
  readonly section = input<string>('');
  protected title() {
    return TITLES[this.section()] ?? 'Sección';
  }
}
