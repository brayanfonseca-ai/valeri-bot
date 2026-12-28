import { Component, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../shared/icon';

interface Guide { id: string; icon: string; title: string; path: string; summary: string; steps: string[]; }
interface Faq { id: string; q: string; a: string; tags: string; }
interface Term { term: string; def: string; }

/** Pasos para empezar (en orden). */
const QUICK: { title: string; text: string }[] = [
  { title: 'Ingresa con tu usuario', text: 'Cada persona tiene un rol y una empresa. El menú solo muestra lo que tu rol permite.' },
  { title: 'Revisa empresas y agentes', text: 'En Empresas ves qué agentes tiene habilitados cada compañía. En Agentes > Catálogo ves cada agente con sus habilidades y empresas.' },
  { title: 'Define quién entra a qué', text: 'En Políticas de acceso das o niegas un agente a una empresa completa o a una persona.' },
  { title: 'Atiende conversaciones', text: 'Si tu rol tiene acceso, en Conversaciones tomas los chats de Paula y Valeri, respondes y los cierras.' },
  { title: 'Audita', text: 'Todo cambio y todo acceso denegado queda en Auditoría con su referencia única (por ejemplo AUD-000001).' },
];

/** Un apartado por módulo del menú (ver NAV en layout/shell.ts). */
const GUIDES: Guide[] = [
  { id: 'inicio', icon: 'home', title: 'Inicio', path: '/inicio', summary: 'Resumen de la operación: agentes, empresas, usuarios y actividad reciente.',
    steps: ['Las tarjetas muestran los agentes a los que TU usuario tiene acceso.', 'La actividad reciente sale de la bitácora de auditoría.'] },
  { id: 'catalogo', icon: 'grid', title: 'Agentes · Catálogo', path: '/agentes', summary: 'Agentes disponibles (Paula, Valeri y los que se registren), con su estado, canales y habilidades.',
    steps: ['Abre un agente para ver su ficha: Resumen, Habilidades (códigos HAB-0001…), Empresas consumidoras, Administración y accesos, y Configuración.', '“Nuevo agente” lo registra en borrador; no se ofrece a nadie hasta habilitarlo.', 'Las habilidades nuevas nacen como Borrador y se habilitan por empresa y por rol dentro de la ficha. Crearlas requiere el permiso skills.manage.', 'Si no tienes acceso a un agente, el portal te devuelve con un aviso.'] },
  { id: 'conversaciones', icon: 'chat', title: 'Agentes · Conversaciones', path: '/conversaciones', summary: 'Bandejas de atención de Paula y Valeri (solo para quien tiene acceso a esos agentes).',
    steps: ['Tomar conversación: queda asignada a ti y puedes responder.', 'Enviar: escribe y pulsa Enter (Shift+Enter agrega una línea). El mensaje sale por WhatsApp al cliente.', 'Nota interna: activa la casilla “Nota interna” para dejar un comentario que el cliente no ve.', 'Devolver: regresa la conversación al agente (bot) para que siga atendiendo.', 'Cerrar: termina la conversación. Cada conversación tiene su referencia, por ejemplo CON-0001.', 'Con el buscador de la barra superior filtras la lista de la bandeja.'] },
  { id: 'plantillas', icon: 'documento', title: 'Plantillas de WhatsApp', path: '/conversaciones', summary: 'Botón “Plantillas” dentro de las consolas de conversación (requiere el permiso templates.manage).',
    steps: ['Flujo: crear la plantilla (Meta la revisa), probarla con 1 persona y, solo después, enviarla de forma masiva con un Excel.', 'Reglas que aplica el servidor: máximo 3 plantillas por persona, 1 edición por día y envío masivo solo tras una prueba exitosa de la versión actual.'] },
  { id: 'empresas', icon: 'building', title: 'Empresas', path: '/empresas', summary: 'Compañías del grupo: qué agentes consumen y cuáles administran.',
    steps: ['“Nueva empresa” requiere el permiso companies.manage (solo Superadministrador).', '«Gestionar empresa» abre su ficha: Resumen, Consumo de agentes, Administración de agentes, Usuarios y Configuración.', 'Consumo y administración son distintos: consumir no permite administrar, y administrar no habilita el consumo.', 'El consumo es el límite máximo: ninguna política puede dar más que eso.', 'Una empresa suspendida bloquea el acceso de todos sus usuarios.', 'El código EMP-0001 identifica cada empresa.'] },
  { id: 'usuarios', icon: 'users', title: 'Usuarios del portal', path: '/configuracion/usuarios', summary: 'Personas que entran al portal, su empresa, rol y estado.',
    steps: ['Todo usuario debe pertenecer a una empresa y tener un rol.', 'Suspender un usuario le corta el acceso de inmediato.', 'Al crear un usuario se define una clave temporal: compártela por un canal seguro.', 'Cada usuario tiene su código, por ejemplo USR-0001.'] },
  { id: 'whatsapp', icon: 'chat', title: 'Usuarios de WhatsApp', path: '/usuarios-autenticados', summary: 'Personas que hablan con los bots (Valeri, Paula). No son usuarios del portal.',
    steps: ['Es una consulta de solo lectura: el botón Actualizar trae los datos más recientes.', 'Requiere el permiso users.read.'] },
  { id: 'roles', icon: 'shield', title: 'Roles y matriz', path: '/configuracion/roles', summary: 'Conjuntos de permisos y la matriz rol × permiso con su nivel de riesgo.',
    steps: ['Los roles base están protegidos y no se pueden borrar.', 'Puedes crear roles personalizados y asignarles permisos.', 'En la matriz marcas o desmarcas para dar o quitar un permiso; los de riesgo alto se resaltan.'] },
  { id: 'politicas', icon: 'scale', title: 'Políticas de acceso', path: '/politicas', summary: 'Reglas ALLOW / DENY por empresa o por persona sobre cada agente.',
    steps: ['Elige el alcance: empresa completa o una persona.', 'Una política puede tener fecha de vencimiento.', 'La pestaña “Acceso efectivo” muestra el resultado final por usuario y agente.'] },
  { id: 'auditoria', icon: 'list', title: 'Auditoría', path: '/configuracion/auditoria', summary: 'Bitácora de cambios, inicios de sesión y accesos denegados.',
    steps: ['Busca por referencia (AUD-000001, USR-0001, POL-0001…) o por texto.', 'Los eventos no se pueden editar ni borrar desde el portal.'] },
  { id: 'archivo', icon: 'archive', title: 'Archivo', path: '/archivo', summary: 'Agentes y habilidades archivados (solo Superadministrador).',
    steps: ['Aquí se consultan los elementos archivados y se pueden restaurar.', 'Al restaurar, los elementos vuelven suspendidos: actívalos de nuevo cuando corresponda.'] },
  { id: 'preferencias', icon: 'gear', title: 'Preferencias', path: '/preferencias', summary: 'Tema claro u oscuro, notificaciones, comportamiento del menú y datos de tu cuenta.',
    steps: ['El botón de sol / luna en la barra superior cambia el tema al instante.', 'En “Mi cuenta” ves tu código (USR-0001) y tu UUID, que puedes copiar.', 'Las preferencias se guardan en este navegador. Se abren desde el menú de tu perfil (arriba a la derecha).'] },
  { id: 'desarrollo', icon: 'flow', title: 'Desarrollo y Conexiones', path: '/desarrollo', summary: 'Desarrollo (editor de flujos de los agentes) y Conexiones (integraciones). Solo aparecen para usuarios autorizados.',
    steps: ['Si no ves “Desarrollo” ni “Conexiones” en el menú, tu usuario no tiene ese acceso.', 'El acceso lo define el equipo de plataforma; el servidor lo vuelve a verificar en cada consulta.'] },
];

const FAQ: Faq[] = [
  { id: 'buscar', q: '¿Cómo busco un agente, empresa o usuario?', tags: 'buscar busqueda cabecera global',
    a: 'Escribe en el buscador de la barra superior. Los resultados salen agrupados (Agentes, Empresas, Habilidades, Usuarios del portal); usa las flechas, Enter para abrir y Escape para cerrar. Dentro de una bandeja de conversaciones el mismo buscador filtra esa lista.' },
  { id: 'orden', q: '¿En qué orden se evalúa el acceso a un agente?', tags: 'regla orden evaluacion acceso',
    a: '1) Usuario activo → 2) Superadministrador entra a todo → 3) empresa activa → 4) agente activo → 5) agente habilitado para la empresa → 6) un DENY explícito gana → 7) un ALLOW da acceso → 8) si nada aplica, se niega.' },
  { id: 'empresa-limite', q: '¿Por qué una persona no ve un agente aunque tenga una política que lo permite?', tags: 'empresa habilitada agente acceso denegado',
    a: 'Porque el agente no está habilitado para su empresa. La empresa es el límite máximo: ninguna política de persona puede abrir un agente que la empresa no tenga habilitado.' },
  { id: 'deny', q: 'Si hay un ALLOW y un DENY para la misma persona, ¿qué pasa?', tags: 'allow deny conflicto',
    a: 'Gana el DENY. Negar siempre tiene prioridad para que un error de configuración no abra un acceso por accidente.' },
  { id: 'borrador', q: '¿Por qué mi habilidad nueva no aparece para nadie?', tags: 'habilidad borrador skill',
    a: 'Toda habilidad nueva nace como Borrador. Hay que activarla y habilitarla por empresa y por rol desde la ficha del agente (pestaña Habilidades).' },
  { id: 'ids', q: '¿Qué son los códigos USR-0001, AUD-000001…?', tags: 'id uuid ref codigo referencia',
    a: 'Cada registro tiene un UUID único (se ve en el detalle y en tu cuenta de Preferencias) y un código legible por tipo: AGT-0001 agente, HAB-0001 habilidad, USR-0001 usuario, EMP-0001 empresa, ROL-0001 rol, PER-0001 permiso, POL-0001 política, AUD-000001 auditoría, CON-0001 conversación, NTF-000001 notificación.' },
  { id: 'recarga', q: '¿Dónde se guardan mis cambios?', tags: 'datos recargar guardar base',
    a: 'Empresas, agentes, roles, permisos, usuarios y políticas se guardan en la base de datos. Las preferencias (tema, notificaciones) se guardan solo en este navegador.' },
  { id: 'notif', q: '¿Cómo apago o filtro las notificaciones?', tags: 'notificaciones campana avisos',
    a: 'En Preferencias → Notificaciones puedes apagarlas por completo, quitar los avisos emergentes o elegir categorías (seguridad, políticas, catálogo, inicios de sesión).' },
  { id: 'tema', q: '¿Cómo cambio a tema claro?', tags: 'tema claro oscuro modo',
    a: 'Con el botón de sol / luna junto a la campana, o en Preferencias → Apariencia, donde también puedes seguir el tema del sistema operativo.' },
  { id: 'menu', q: 'No veo un módulo en el menú', tags: 'menu permiso no veo desarrollo conexiones',
    a: 'El menú se arma con los permisos de tu rol. Archivo es solo para el Superadministrador, y Desarrollo y Conexiones solo para usuarios autorizados. Pide a un administrador que revise tu rol en Usuarios del portal o en la matriz de permisos.' },
  { id: 'fechas', q: '¿Qué hora muestra el portal?', tags: 'fecha hora zona horaria bogota',
    a: 'Las fechas se muestran como día/mes/año con hora de 24 horas, en la zona horaria de Colombia (America/Bogota).' },
];

const TERMS: Term[] = [
  { term: 'ALLOW / DENY', def: 'Permitir o negar el acceso a un agente. DENY siempre gana.' },
  { term: 'Alcance empresa / persona', def: 'Una política aplica a todos los usuarios de una empresa o a un usuario puntual.' },
  { term: 'SELF / TEAM / COMPANY', def: 'Hasta dónde llega un permiso: solo lo propio, el equipo o toda la empresa.' },
  { term: 'Habilitación por empresa', def: 'Límite máximo de agentes que una empresa puede usar.' },
  { term: 'Borrador', def: 'Estado inicial de habilidades y agentes nuevos; no se ofrecen a nadie.' },
  { term: 'Nota interna', def: 'Comentario en una conversación que ve el equipo pero no el cliente.' },
  { term: 'Referencia (ref)', def: 'Código legible y único de un registro (AGT-0001, HAB-0001, USR-0001, AUD-000001, CON-0001…). El UUID va en el detalle.' },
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
        <p class="page-sub">Cómo usar Nébula · Central de agentes, preguntas frecuentes y glosario.</p>
      }

      <label class="search">
        <ph-icon name="search" [size]="16" />
        <input type="search" placeholder="Buscar en la ayuda… (ej. DENY, conversación, borrador)" aria-label="Buscar en la ayuda"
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
        <p>Equipo de plataforma Nébula (Pharitech) · <span class="mono">soporte.portal&#64;pharitech.co</span>.</p>
        <p class="muted">Al reportar un problema incluye la referencia del registro (por ejemplo AUD-000001 o USR-0001) para ubicarlo rápido.</p>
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
