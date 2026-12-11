import { Component, computed, inject, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { Icon } from '../../shared/icon';
import { WelcomeTour } from '../../shared/welcome-tour';
import { CONSOLAS } from '../agents/agent-switcher';

/** Puerta de entrada a una sección: dice PARA QUÉ sirve, nunca muestra su contenido. */
interface Door {
  icon: string; title: string; text: string; path: string;
  perm?: string | string[]; superadmin?: boolean; consoles?: boolean;
}

/** Verbos directos con objeto (Textos de marca JAN). El orden sigue el menú. */
const DOORS: Door[] = [
  { icon: 'agentes', title: 'Conocer los agentes', text: 'Mira quién es cada agente, qué sabe hacer y en qué empresas está disponible.', path: '/agentes', perm: 'agents.read' },
  { icon: 'conversaciones', title: 'Ver conversaciones', text: 'Entra a la bandeja de un agente y sigue lo que pasa en WhatsApp.', path: '/conversaciones', consoles: true },
  { icon: 'empresas', title: 'Habilitar un agente', text: 'Decide qué empresas del grupo pueden contar con cada agente.', path: '/empresas', perm: 'agents.read' },
  { icon: 'politicas', title: 'Decidir quién lo usa', text: 'Da o niega el acceso a una empresa completa o a una persona, y pruébalo antes.', path: '/politicas', perm: ['policies.manage', 'audit.read'] },
  { icon: 'usuarios', title: 'Dar acceso al portal', text: 'Invita a alguien, asígnale su rol y su empresa.', path: '/configuracion/usuarios', perm: 'users.read' },
  { icon: 'roles', title: 'Ajustar permisos', text: 'Arma paquetes de permisos y revisa qué puede hacer cada rol.', path: '/configuracion/roles', perm: 'roles.read' },
  { icon: 'auditoria', title: 'Revisar quién hizo qué', text: 'Cada cambio y cada intento de acceso queda con su código único.', path: '/configuracion/auditoria', perm: 'audit.read' },
  { icon: 'archivo', title: 'Recuperar algo archivado', text: 'Nada se borra: aquí vuelves a traer un agente o una habilidad.', path: '/archivo', superadmin: true },
];

/** Recorrido de una decisión de acceso: el punto de encuentro (Junction of Agent Networks). */
const FLOW = [
  { icon: 'agentes', title: 'Un agente', text: 'Paula, Valeri y los que vengan. Cada uno con su identidad.' },
  { icon: 'habilidades', title: 'Sus habilidades', text: 'Lo que sabe hacer. Nacen en borrador y nadie las ve hasta activarlas.' },
  { icon: 'empresas', title: 'Una empresa', text: 'El agente llega solo a las empresas donde lo habilitas.' },
  { icon: 'usuarios', title: 'Una persona', text: 'Una política decide quién lo usa. Sin política, la respuesta es no.' },
];

/** Un consejo distinto cada día (rota por fecha). */
const TIPS = [
  { text: 'Antes de dar acceso, usa «Probar acceso» en Políticas: te dice si se permite y por qué, sin cambiar nada.', link: '/politicas', label: 'Ir a Políticas' },
  { text: 'Poner una habilidad en «Mantenimiento» la saca del menú de WhatsApp del agente en unos segundos, sin borrarla.', link: '/agentes', label: 'Ir al Catálogo' },
  { text: 'Si hay una política que permite y otra que niega, siempre gana la que niega.', link: '/politicas', label: 'Ver políticas' },
  { text: 'Archivar no borra: el Superadministrador puede restaurar un agente o una habilidad desde Archivo.', link: '/ayuda', label: 'Leer más' },
  { text: 'Cada registro tiene un código corto (USR-0007, AGT-0002…). Úsalo para buscarlo en la barra superior.', link: '/ayuda', label: 'Ver ayuda' },
  { text: 'Cambia entre tema claro y oscuro con el botón de la luna en la barra superior o desde Preferencias.', link: '/preferencias', label: 'Abrir Preferencias' },
  { text: 'Una habilidad nueva nunca se habilita sola: actívala, habilítala para la empresa y concédela a un rol.', link: '/agentes', label: 'Ir al Catálogo' },
];

/**
 * Inicio de JAN: bienvenida y puntos de partida para explorar. No muestra cifras ni el contenido de
 * las secciones (cada una conserva su sentido). Solo aparecen las puertas que el rol puede abrir.
 */
@Component({
  selector: 'ph-dashboard',
  imports: [RouterLink, Icon, WelcomeTour],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
})
export class Dashboard {
  private readonly auth = inject(AuthService);
  private readonly tour = viewChild(WelcomeTour);
  protected readonly user = this.auth.user;
  protected readonly flow = FLOW;

  protected readonly firstName = computed(() => (this.user()?.name ?? '').trim().split(/\s+/)[0] || 'de nuevo');
  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  });

  protected readonly doors = computed(() => DOORS.filter((d) => this.allowed(d)));
  protected readonly canCatalog = computed(() => this.auth.can('agents.read'));
  protected readonly tip = computed(() => {
    const day = Math.floor(Date.now() / 86_400_000);
    return TIPS[day % TIPS.length];
  });

  protected startTour() {
    this.tour()?.open();
  }

  private allowed(d: Door) {
    if (d.superadmin) return this.auth.user()?.role === 'SUPERADMIN';
    if (d.consoles) return [...CONSOLAS].some((c) => this.auth.agentAccess(c).allowed);
    return this.auth.can(d.perm);
  }
}
