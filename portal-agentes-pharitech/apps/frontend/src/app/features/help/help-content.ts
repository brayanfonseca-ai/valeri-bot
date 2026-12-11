import { Component, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../shared/icon';

interface Guide { id: string; icon: string; title: string; path: string; summary: string; steps: string[]; }
interface Faq { id: string; q: string; a: string; tags: string; }
interface Term { term: string; def: string; }

/** Pasos para empezar (en orden). */
const QUICK: { title: string; text: string }[] = [
  { title: 'Ingresa con tu usuario', text: 'Cada persona tiene un rol y una empresa. El menú solo muestra lo que tu rol permite.' },
  { title: 'Revisa empresas y agentes', text: 'En Empresas ves qué agentes tiene habilitados cada compañía. En Agentes y bots ves Paula, Valeri y sus habilidades.' },
  { title: 'Define quién entra a qué', text: 'En Políticas de acceso das o niegas un agente a una empresa completa o a una persona.' },
  { title: 'Comprueba el resultado', text: 'Usa “Probar acceso” para ver si un usuario puede entrar a un agente y por qué regla.' },
  { title: 'Audita', text: 'Todo cambio y todo acceso denegado queda en Auditoría con su ID único.' },
];

const GUIDES: Guide[] = [
  { id: 'inicio', icon: 'home', title: 'Inicio', path: '/inicio', summary: 'Resumen de la operación: agentes, empresas, usuarios y actividad reciente.',
    steps: ['Las tarjetas muestran los agentes a los que TU usuario tiene acceso.', 'La actividad reciente sale de la bitácora de auditoría.'] },
  { id: 'empresas', icon: 'building', title: 'Empresas', path: '/empresas', summary: 'Compañías del grupo (Transportes Vigía, Vilogic, Vigía Especial, Energik) y los agentes habilitados para cada una.',
    steps: ['“Nueva empresa” requiere el permiso companies.manage (solo Superadministrador).', 'Habilitar un agente para una empresa es el límite máximo: ninguna política puede dar más que eso.', 'Una empresa inactiva bloquea el acceso de todos sus usuarios.'] },
  { id: 'agentes', icon: 'bot', title: 'Agentes y bots', path: '/agentes', summary: 'Catálogo de agentes (Paula, Valeri) con su estado, canales y habilidades.',
    steps: ['Abre un agente para ver su ficha, habilidades y empresas habilitadas.', '“Nuevo agente” lo registra en estado borrador; no queda disponible hasta habilitarlo.', 'Si no tienes acceso a un agente, el portal te devuelve con un aviso.'] },
  { id: 'habilidades', icon: 'bolt', title: 'Habilidades', path: '/habilidades', summary: 'Lo que cada agente sabe hacer, y para qué empresa y rol está habilitado.',
    steps: ['Las habilidades nuevas se crean como Borrador.', 'Usa las matrices por empresa y por rol para habilitarlas.', 'Crear habilidades requiere skills.manage.'] },
  { id: 'usuarios', icon: 'users', title: 'Usuarios', path: '/configuracion/usuarios', summary: 'Personas del portal, su empresa, rol y estado.',
    steps: ['Todo usuario debe pertenecer a una empresa.', 'Suspender un usuario le corta el acceso de inmediato.', 'Los usuarios nuevos reciben la clave temporal Faro#Nuevo26.'] },
  { id: 'roles', icon: 'shield', title: 'Roles', path: '/configuracion/roles', summary: 'Conjuntos de permisos (Superadministrador, Administrador delegado, Auditor…).',
    steps: ['Los roles base están protegidos y no se pueden borrar.', 'Puedes crear roles personalizados y asignarles permisos.'] },
  { id: 'matriz', icon: 'key', title: 'Permisos', path: '/configuracion/matriz', summary: 'Matriz rol × permiso con su nivel de riesgo.',
    steps: ['Marca o desmarca para dar o quitar un permiso a un rol.', 'Los permisos de riesgo alto se resaltan.'] },
  { id: 'politicas', icon: 'scale', title: 'Políticas de acceso', path: '/politicas', summary: 'Reglas ALLOW / DENY por empresa o por persona sobre cada agente.',
    steps: ['Elige el alcance: empresa completa o una persona.', 'Una política puede tener fecha de vencimiento.', 'La pestaña “Acceso efectivo” muestra el resultado final por usuario y agente.'] },
  { id: 'auditoria', icon: 'list', title: 'Auditoría', path: '/configuracion/auditoria', summary: 'Bitácora de cambios, inicios de sesión y accesos denegados.',
    steps: ['Busca por ID (AUD-, USR-, POL-…) o por texto.', 'Los eventos no se pueden editar ni borrar desde el portal.'] },
  { id: 'preferencias', icon: 'gear', title: 'Preferencias', path: '/preferencias', summary: 'Tema claro u oscuro, notificaciones y comportamiento del menú.',
    steps: ['El botón de sol / luna en la barra superior cambia el tema al instante.', 'Las preferencias se guardan en este navegador.'] },
];

const FAQ: Faq[] = [
  { id: 'julian', q: '¿Por qué Julián (Energik) no ve a Valeri?', tags: 'energik valeri acceso denegado julian',
    a: 'Valeri no está habilitado para Energik. Como la empresa es el límite máximo, ninguna política de persona puede abrirle el agente mientras la empresa no lo tenga habilitado.' },
  { id: 'orden', q: '¿En qué orden se evalúa el acceso a un agente?', tags: 'regla orden evaluacion acceso',
    a: '1) Usuario activo → 2) Superadministrador entra a todo → 3) empresa activa → 4) agente activo → 5) agente habilitado para la empresa → 6) un DENY explícito gana → 7) un ALLOW da acceso → 8) si nada aplica, se niega.' },
  { id: 'deny', q: 'Si hay un ALLOW y un DENY para la misma persona, ¿qué pasa?', tags: 'allow deny conflicto',
    a: 'Gana el DENY. Negar siempre tiene prioridad para que un error de configuración no abra un acceso por accidente.' },
  { id: 'borrador', q: '¿Por qué mi habilidad nueva no aparece para nadie?', tags: 'habilidad borrador skill',
    a: 'Toda habilidad nueva nace como Borrador. Hay que activarla y habilitarla por empresa y por rol en las matrices de Habilidades.' },
  { id: 'ids', q: '¿Qué son los códigos USR-0001, POL-0003…?', tags: 'id uuid ref codigo',
    a: 'Cada registro tiene un UUID único (pasa el mouse sobre el código para verlo) y un código legible por tipo: USR usuario, EMP empresa, AGT agente, HAB habilidad, ROL rol, PER permiso, POL política, AUD auditoría, NTF notificación.' },
  { id: 'recarga', q: '¿Dónde se guardan mis cambios?', tags: 'datos recargar guardar base',
    a: 'Roles, permisos y políticas se guardan en la base de datos. Las preferencias (tema, notificaciones) se guardan en este navegador.' },
  { id: 'url', q: '¿Cómo entra otra persona de la oficina?', tags: 'url red lan docker compartir',
    a: 'Desde un equipo en la misma red, abre http://192.168.0.221:8090. Fuera de la red de la oficina no está disponible.' },
  { id: 'notif', q: '¿Cómo apago o filtro las notificaciones?', tags: 'notificaciones campana avisos',
    a: 'En Preferencias → Notificaciones puedes apagarlas por completo, quitar los avisos emergentes o elegir categorías (seguridad, políticas, catálogo, inicios de sesión).' },
  { id: 'tema', q: '¿Cómo cambio a tema claro?', tags: 'tema claro oscuro modo',
    a: 'Con el botón de sol / luna junto a la campana, o en Preferencias → Apariencia, donde también puedes seguir el tema del sistema operativo.' },
  { id: 'menu', q: 'No veo un módulo en el menú', tags: 'menu permiso no veo',
    a: 'El menú se arma con los permisos de tu rol. Pide a un administrador que revise tu rol en Usuarios o en la matriz de Permisos.' },
  { id: 'paula', q: '¿Paula y Valeri están conectados de verdad?', tags: 'paula valeri integracion real api',
    a: 'Todavía no. Las pantallas de Paula y Valeri son simulaciones de su operación. La integración con las APIs reales es una fase posterior y requiere proteger primero el endpoint /chat de Paula.' },
];

const TERMS: Term[] = [
  { term: 'ALLOW / DENY', def: 'Permitir o negar el acceso a un agente. DENY siempre gana.' },
  { term: 'Alcance empresa / persona', def: 'Una política aplica a todos los usuarios de una empresa o a un usuario puntual.' },
  { term: 'SELF / TEAM / COMPANY', def: 'Hasta dónde llega un permiso: solo lo propio, el equipo o toda la empresa.' },
  { term: 'Habilitación por empresa', def: 'Límite máximo de agentes que una empresa puede usar.' },
  { term: 'Borrador', def: 'Estado inicial de habilidades y agentes nuevos; no se ofrecen a nadie.' },
  { term: 'Ref', def: 'Código legible y único de un registro (USR-, POL-, AUD-…). El UUID va en el detalle.' },
];

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Centro de ayuda: se usa en el cajón del "?" (compact) y en la página /ayuda. */
@Component({
  selector: 'ph-help-content',
  imports: [RouterLink, Icon],
  template: `
    <div class="help" [class.compact]="compact()">
      @if (!compact()) {
        <h1 class="page-title">Centro de ayuda</h1>
        <p class="page-sub">Cómo usar JAN · Central de agentes, preguntas frecuentes y glosario.</p>
      }

      <label class="search">
        <ph-icon name="search" [size]="16" />
        <input type="search" placeholder="Buscar en la ayuda… (ej. DENY, Valeri, borrador)" aria-label="Buscar en la ayuda"
          [value]="q()" (input)="q.set($any($event.target).value)" />
      </label>

      @if (!q()) {
        <section>
          <h2>Primeros pasos</h2>
          <ol class="quick">
            @for (s of quick; track s.title; let i = $index) {
              <li><span class="n">{{ i + 1 }}</span><div><b>{{ s.title }}</b><p>{{ s.text }}</p></div></li>
            }
          </ol>
        </section>
      }

      @if (guides().length) {
        <section>
          <h2>Manejo de la plataforma</h2>
          <div class="guides">
            @for (g of guides(); track g.id) {
              <details class="guide" [open]="!!q()">
                <summary><ph-icon [name]="g.icon" [size]="16" /><b>{{ g.title }}</b><span>{{ g.summary }}</span></summary>
                <ul>@for (s of g.steps; track s) { <li>{{ s }}</li> }</ul>
                <a class="go" [routerLink]="g.path" (click)="navigate.emit()">Ir a {{ g.title }} →</a>
              </details>
            }
          </div>
        </section>
      }

      @if (faqs().length) {
        <section>
          <h2>Preguntas frecuentes</h2>
          <div class="faq">
            @for (f of faqs(); track f.id) {
              <details [open]="!!q()"><summary>{{ f.q }}</summary><p>{{ f.a }}</p></details>
            }
          </div>
        </section>
      }

      @if (terms().length) {
        <section>
          <h2>Glosario</h2>
          <dl class="terms">
            @for (t of terms(); track t.term) { <dt>{{ t.term }}</dt><dd>{{ t.def }}</dd> }
          </dl>
        </section>
      }

      @if (q() && !guides().length && !faqs().length && !terms().length) {
        <p class="none">No encontramos nada para “{{ q() }}”. Prueba con otra palabra o escribe a soporte.</p>
      }

      <section class="support">
        <h2>Soporte</h2>
        <p>Equipo de plataforma JAN (Pharitech) · <span class="mono">soporte.portal&#64;pharitech.co</span>.</p>
        <p class="muted">Al reportar un problema incluye el ID del registro (por ejemplo AUD-0012) para ubicarlo rápido.</p>
      </section>
    </div>
  `,
  styles: `
    .help { display: flex; flex-direction: column; gap: 18px; max-width: 920px; }
    h2 { margin: 0 0 10px; font-size: 13px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
    .search { display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 12px; border-radius: 6px; background: var(--bg-0); border: 1px solid var(--line-strong); color: var(--muted); }
    .search:focus-within { border-color: var(--accent); }
    .search input { flex: 1; border: 0; outline: 0; background: transparent; color: var(--text); }
    .quick { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
    .quick li { display: flex; gap: 12px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); }
    .quick .n { flex: none; width: 24px; height: 24px; border-radius: 6px; display: grid; place-items: center; font-weight: 700; font-size: 12px; color: var(--jan-on-gold); background: var(--accent); }
    .quick b { font-size: 13.5px; }
    .quick p { margin: 2px 0 0; font-size: 12.5px; color: var(--text-2); }
    .guides { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); }
    .compact .guides { grid-template-columns: 1fr; }
    .guide, .faq details { border: 1px solid var(--line); border-radius: 8px; background: var(--panel); }
    summary { cursor: pointer; list-style: none; padding: 10px 12px; }
    summary::-webkit-details-marker { display: none; }
    .guide summary { display: grid; grid-template-columns: auto 1fr; column-gap: 10px; align-items: center; }
    .guide summary ph-icon { color: var(--accent-text); grid-row: span 2; }
    .guide summary b { font-size: 13.5px; }
    .guide summary span { grid-column: 2; font-size: 12px; color: var(--muted); }
    .guide ul { margin: 0; padding: 0 14px 6px 40px; font-size: 12.5px; color: var(--text-2); line-height: 1.5; }
    .go { display: inline-block; margin: 0 0 10px 40px; font-size: 12px; color: var(--accent-text); }
    .go:hover { text-decoration: underline; }
    .faq { display: grid; gap: 6px; }
    .faq summary { font-size: 13.5px; font-weight: 600; position: relative; padding-right: 30px; }
    .faq summary::after { content: '+'; position: absolute; right: 12px; top: 8px; color: var(--muted); font-weight: 400; font-size: 16px; }
    .faq details[open] summary::after { content: '–'; }
    .faq p { margin: 0; padding: 0 12px 12px; font-size: 13px; color: var(--text-2); line-height: 1.5; }
    .terms { margin: 0; display: grid; grid-template-columns: max-content 1fr; gap: 6px 14px; font-size: 13px; }
    .compact .terms { grid-template-columns: 1fr; gap: 2px; }
    .compact .terms dd { margin-bottom: 8px; }
    dt { font-weight: 600; color: var(--accent-text); }
    dd { margin: 0; color: var(--text-2); }
    .none { color: var(--muted); font-size: 13px; }
    .support p { margin: 0 0 4px; font-size: 13px; color: var(--text-2); }
    .support .muted { color: var(--muted); font-size: 12px; }
  `,
})
export class HelpContent {
  readonly compact = input(false);
  readonly navigate = output<void>();

  protected readonly q = signal('');
  protected readonly quick = QUICK;

  private readonly needle = computed(() => norm(this.q().trim()));
  protected readonly guides = computed(() => {
    const n = this.needle();
    return n ? GUIDES.filter((g) => norm(`${g.title} ${g.summary} ${g.steps.join(' ')}`).includes(n)) : GUIDES;
  });
  protected readonly faqs = computed(() => {
    const n = this.needle();
    return n ? FAQ.filter((f) => norm(`${f.q} ${f.a} ${f.tags}`).includes(n)) : FAQ;
  });
  protected readonly terms = computed(() => {
    const n = this.needle();
    return n ? TERMS.filter((t) => norm(`${t.term} ${t.def}`).includes(n)) : TERMS;
  });
}
