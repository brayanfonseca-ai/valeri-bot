import { Component, computed, input } from '@angular/core';

const PATHS: Record<string, string> = {
  home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  building: 'M4 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v17M14 9h5a1 1 0 0 1 1 1v11M8 7h2M8 11h2M8 15h2M2 21h20',
  bot: 'M12 3v3M6 8h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM9 13h.01M15 13h.01M9 17h6',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  shield: 'M12 3 4 6v6c0 5 3.4 8 8 9 4.6-1 8-4 8-9V6z',
  key: 'M15 7a4 4 0 1 1-3.4 6H9v2H7v2H4v-3l6.6-6.6A4 4 0 0 1 15 7zM16 8h.01',
  scale: 'M12 3v18M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  menu: 'M4 6h16M4 12h16M4 18h16',
  plus: 'M12 5v14M5 12h14',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  mail: 'M3 6h18v12H3zM3 7l9 7 9-7',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
  monitor: 'M3 4h18v12H3zM8 20h8M12 16v4',
  check: 'M20 6 9 17l-5-5',
  close: 'M18 6 6 18M6 6l12 12',
  book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12zM8 11h.01M12 11h.01M16 11h.01',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  flow: 'M3 5h6v4H3zM15 15h6v4h-6zM15 5h6v4h-6zM9 7h3v10h3M12 7h3',
  webhook: 'M12 3v6M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM9 15l-4 5M15 15l4 5M3 20h4M17 20h4',
  phone: 'M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM11 18h2',
  branch: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9c0 6-12 3-12 6',
  headset: 'M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v5H4zM17 14h3v5h-3zM20 19c0 2-3 3-6 3',
  flag: 'M5 21V4M5 4h12l-2 4 2 4H5',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  play: 'M6 4l14 8-14 8z',
  save: 'M5 3h12l4 4v14H3V3zM7 3v6h8V3M7 21v-7h10v7',
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
};

/** Iconografía oficial Nébula (sprite public/nebula/iconos/nebula-iconos.svg, símbolos "nebula-<nombre>"). */
const JAN_SPRITE = 'nebula/iconos/nebula-iconos.svg';
const JAN_NAMES = new Set([
  'inicio', 'agentes', 'catalogo', 'conversaciones', 'empresas', 'archivo', 'usuarios', 'roles', 'politicas',
  'auditoria', 'habilidades', 'conexiones', 'simular', 'verificado', 'buscar', 'filtros', 'agregar', 'mas',
  'cerrar', 'editar', 'eliminar', 'actualizar', 'notificaciones', 'ayuda', 'ajustes', 'tema', 'salir',
  'documento', 'panel', 'flecha-derecha', 'chevron', 'alerta', 'error', 'descargar',
]);
/** Nombres usados en el portal -> ícono JAN equivalente. Los que no están aquí conservan su trazo propio. */
const TO_JAN: Record<string, string> = {
  home: 'inicio', bot: 'agentes', grid: 'catalogo', chat: 'conversaciones', building: 'empresas',
  archive: 'archivo', users: 'usuarios', shield: 'roles', scale: 'politicas', list: 'auditoria',
  bolt: 'habilidades', search: 'buscar', bell: 'notificaciones', help: 'ayuda', gear: 'ajustes',
  logout: 'salir', close: 'cerrar', plus: 'agregar', arrow: 'flecha-derecha',
  check: 'verificado', book: 'documento', spark: 'simular',
  // sun / moon / monitor se conservan: distinguen claro, oscuro y sistema.
};

@Component({
  selector: 'ph-icon',
  template: `@if (jan(); as j) {
      <svg viewBox="0 0 24 24" [attr.width]="size()" [attr.height]="size()" aria-hidden="true" focusable="false">
        <use [attr.href]="sprite + '#nebula-' + j" /></svg>
    } @else {
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
        stroke-linecap="round" stroke-linejoin="round" [attr.width]="size()" [attr.height]="size()"
        aria-hidden="true" focusable="false"><path [attr.d]="path()" /></svg>
    }`,
  styles: ':host { display: inline-flex; line-height: 0; }',
})
export class Icon {
  readonly name = input.required<string>();
  readonly size = input(18);
  protected readonly sprite = JAN_SPRITE;
  protected readonly jan = computed(() => {
    const n = this.name();
    return JAN_NAMES.has(n) ? n : (TO_JAN[n] ?? null);
  });
  protected readonly path = computed(() => PATHS[this.name()] ?? '');
}
