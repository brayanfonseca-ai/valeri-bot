import { Component, computed, inject } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { Icon } from '../../shared/icon';
import { WelcomeTour } from '../../shared/welcome-tour';

/** Recorrido de una decisión de acceso: el punto de encuentro (Junction of Agent Networks). */
const FLOW = [
  { icon: 'agentes', title: 'Un agente', text: 'Paula, Valeri y los que vengan. Cada uno con su nombre y su identidad.' },
  { icon: 'habilidades', title: 'Sus habilidades', text: 'Lo que sabe hacer. Nacen en borrador y nadie las ve hasta que se activan.' },
  { icon: 'empresas', title: 'Una empresa', text: 'El agente llega solo a las empresas del grupo donde está habilitado.' },
  { icon: 'usuarios', title: 'Una persona', text: 'Una política decide quién lo usa. Sin política, la respuesta es no.' },
];

/** Conceptos de Nébula (solo explicación, sin accesos directos: para operar está el menú). */
const CONCEPTS = [
  { icon: 'agentes', title: 'Agente', text: 'Un asistente que atiende por un canal, como WhatsApp. Paula y Valeri son agentes.' },
  { icon: 'habilidades', title: 'Habilidad', text: 'Una acción concreta del agente: un certificado, un comprobante, una consulta.' },
  { icon: 'politicas', title: 'Política de acceso', text: 'La regla que permite o niega el uso de un agente a una empresa o a una persona.' },
  { icon: 'roles', title: 'Denegación por defecto', text: 'Si nada lo permite, no se permite. Y si algo permite y algo niega, gana la negación.' },
  { icon: 'alerta', title: 'Mantenimiento', text: 'Saca una habilidad del menú del agente por un tiempo, sin borrarla.' },
  { icon: 'archivo', title: 'Archivo', text: 'En Nébula nada se borra: lo que se retira queda archivado y se puede restaurar.' },
  { icon: 'auditoria', title: 'Auditoría', text: 'Cada cambio y cada intento de acceso queda registrado con su propio código.' },
  { icon: 'verificado', title: 'Códigos únicos', text: 'Todo tiene un código corto y legible: USR-0007, AGT-0002, POL-0008.' },
];

/** Un dato distinto cada día (rota por fecha). Solo informa. */
const TIPS = [
  'Antes de dar un acceso se puede probar: el resultado dice si se permite y por qué, sin cambiar nada.',
  'Poner una habilidad en mantenimiento la retira del menú de WhatsApp del agente en unos segundos.',
  'Si una política permite y otra niega, siempre gana la que niega.',
  'Archivar no borra: el Superadministrador puede restaurar un agente o una habilidad cuando haga falta.',
  'Cada registro tiene un código corto (USR-0007, AGT-0002…) que sirve para encontrarlo en la búsqueda.',
  'Nébula tiene tema claro y oscuro; cada persona elige el suyo y se recuerda en su navegador.',
  'Una habilidad nueva nunca se habilita sola: hay que activarla, habilitarla para la empresa y concederla a un rol.',
];

/**
 * Inicio de Nébula: netamente INFORMATIVO. Sin accesos directos ni acciones (para operar está el menú
 * lateral) y sin cifras ni contenido de las secciones, para que cada una conserve su sentido.
 */
@Component({
  selector: 'ph-dashboard',
  imports: [Icon, WelcomeTour],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss',
})
export class Dashboard {
  private readonly auth = inject(AuthService);
  protected readonly flow = FLOW;
  protected readonly concepts = CONCEPTS;

  protected readonly firstName = computed(() => (this.auth.user()?.name ?? '').trim().split(/\s+/)[0] || '');
  protected readonly greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  });
  protected readonly tip = computed(() => TIPS[Math.floor(Date.now() / 86_400_000) % TIPS.length]);
}
