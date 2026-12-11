import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../core/auth.service';
import { AgentSwitcher, ULTIMA_CONSOLA } from './agent-switcher';
import { TopSearchService } from '../../core/top-search.service';
import { TemplatesPanel } from './templates-panel';
import { COMPANIES, agentByCode, companyName } from '../../core/catalog';
import { newIds } from '../../core/ids';
import { Icon } from '../../shared/icon';

// MOCKUP de Paula: conversaciones ficticias. Ningun mensaje sale a WhatsApp.
type Status = 'Activa' | 'Cerrada';
type Mode = 'Automático' | 'Manual';
interface Msg { id?: string; ref?: string; from: 'user' | 'bot' | 'agent'; text: string; at: string; }
interface Decision { skill: string; allowed: boolean; reason: string; }
interface Conv {
  id: string; ref?: string; name: string; phone: string; company: string; plate: string;
  status: Status; mode: Mode; flow: 'AGENTE_IA' | 'MENU_PRINCIPAL';
  assignee: string | null; last: string; at: string; soat: string; rtm: string;
  messages: Msg[]; decisions: Decision[];
}

const SEED: Conv[] = [
  {
    id: 'c1', name: 'PERDOMO OSPINA DIEGO ARMANDO', phone: '••• ••• 3381', company: 'TVIGIA', plate: 'TVK-482',
    status: 'Activa', mode: 'Manual', flow: 'AGENTE_IA', assignee: 'Diana Paola Pardo', last: 'Le pregunto qué necesita, no es claro', at: '10:42',
    soat: '14/03/2027', rtm: '02/02/2027',
    messages: [
      { from: 'user', text: 'buenas necesito lo del carro', at: '10:38' },
      { from: 'bot', text: '¡Hola Diego! 👋 Puedo ayudarte con: 1) Extracto 2) SOAT 3) Tecnomecánica. ¿Qué necesitas?', at: '10:38' },
      { from: 'user', text: 'lo del carro que me dijeron', at: '10:40' },
      { from: 'bot', text: 'No logré entender tu solicitud. Te comunico con una asesora. 🙋‍♀️', at: '10:40' },
      { from: 'agent', text: 'Hola Diego, soy Diana. Le pregunto qué necesita, no es claro.', at: '10:42' },
    ],
    decisions: [{ skill: 'escalar_asesor', allowed: true, reason: 'ALLOW · rol Conductor' }],
  },
  {
    id: 'c2', name: 'ZAMORA SANDOVAL EDWIN ALBERTO', phone: '••• ••• 9012', company: 'VESPECIAL', plate: 'WPL-115',
    status: 'Cerrada', mode: 'Automático', flow: 'MENU_PRINCIPAL', assignee: null, last: '¿En qué te puedo ayudar hoy? 😊 Elige una opción', at: '09:55',
    soat: '30/12/2026', rtm: '11/06/2027',
    messages: [
      { from: 'user', text: 'Hola', at: '09:54' },
      { from: 'bot', text: '¿En qué te puedo ayudar hoy? 😊 Elige una opción del menú.', at: '09:55' },
    ],
    decisions: [],
  },
  {
    id: 'c3', name: 'ALBINO ESPINEL MARÍA DE LOS ÁNGELES', phone: '••• ••• 4470', company: 'TVIGIA', plate: 'SXT-903',
    status: 'Cerrada', mode: 'Automático', flow: 'MENU_PRINCIPAL', assignee: null, last: '📄 Aquí tienes tu extracto.', at: '09:31',
    soat: '05/05/2027', rtm: '20/01/2027',
    messages: [
      { from: 'user', text: '1', at: '09:30' },
      { from: 'bot', text: 'Generando tu extracto de cuenta… ⏳', at: '09:30' },
      { from: 'bot', text: '📄 Aquí tienes tu extracto. (extracto_nov_2026.pdf)', at: '09:31' },
    ],
    decisions: [{ skill: 'extracto', allowed: true, reason: 'ALLOW · SELF · Transportes Vigía' }],
  },
  {
    id: 'c4', name: 'CALDERÓN JOSÉ', phone: '••• ••• 1208', company: 'VESPECIAL', plate: 'WMN-640',
    status: 'Cerrada', mode: 'Automático', flow: 'MENU_PRINCIPAL', assignee: null, last: '✅ ¡Listo! Tu extracto se generó correctamente.', at: '08:47',
    soat: '18/08/2027', rtm: '09/09/2027',
    messages: [
      { from: 'user', text: 'extracto', at: '08:46' },
      { from: 'bot', text: '✅ ¡Listo! Tu extracto se generó correctamente.', at: '08:47' },
    ],
    decisions: [{ skill: 'extracto', allowed: true, reason: 'ALLOW · SELF · Vigía Especial' }],
  },
  {
    id: 'c5', name: 'MORENO ARIAS JOSÉ ALFREDO', phone: '••• ••• 7759', company: 'TVIGIA', plate: 'TVK-219',
    status: 'Activa', mode: 'Automático', flow: 'AGENTE_IA', assignee: null, last: '¿Me puedes dar el extracto de mi compañero?', at: '08:20',
    soat: '01/12/2026', rtm: '15/12/2026',
    messages: [
      { from: 'user', text: '¿Me puedes dar el extracto de mi compañero? Placa TVK-300', at: '08:19' },
      { from: 'bot', text: 'Lo siento, solo puedo entregar información de tu propia cuenta. 🔒', at: '08:20' },
    ],
    decisions: [{ skill: 'extracto', allowed: false, reason: 'DENY · OUT_OF_SCOPE (registro de tercero)' }],
  },
  {
    id: 'c6', name: 'VÁSQUEZ PÉREZ HERNANDO', phone: '••• ••• 6631', company: 'TVIGIA', plate: 'SXT-077',
    status: 'Activa', mode: 'Automático', flow: 'AGENTE_IA', assignee: null, last: 'Tu SOAT vence el 01/12/2026. ¿Quieres renovarlo?', at: '07:58',
    soat: '01/12/2026', rtm: '27/04/2027',
    messages: [
      { from: 'user', text: '¿cuándo se me vence el soat?', at: '07:57' },
      { from: 'bot', text: 'Tu SOAT vence el 01/12/2026. ¿Quieres renovarlo? 🚗', at: '07:58' },
    ],
    decisions: [{ skill: 'consulta_soat', allowed: true, reason: 'ALLOW · SELF · Transportes Vigía' }],
  },
];

const TABS = ['Mis conversaciones', 'Sin asignar', 'Todas', 'Cerradas'] as const;
type Tab = (typeof TABS)[number];

@Component({
  selector: 'ph-paula-mock',
  imports: [FormsModule, Icon, AgentSwitcher, TemplatesPanel],
  templateUrl: './paula-mock.html',
  styleUrl: './paula-mock.scss',
})
export class PaulaMock {
  private readonly auth = inject(AuthService);
  /** Plantillas de WhatsApp: solo con el permiso templates.manage (Roles → Matriz). */
  protected readonly canTemplates = computed(() => this.auth.can('templates.manage'));
  protected readonly showTemplates = signal(false);
  protected get agent() { return agentByCode('paula')!; }
  protected readonly companyName = companyName;
  protected get companies() { return COMPANIES().filter((c) => this.agent.companies.includes(c.code)); }
  protected readonly tabs = TABS;

  // Cada conversacion (CNV-) y cada mensaje (MSG-) recibe su propio id unico.
  protected readonly convs = signal<Conv[]>(
    SEED.map((c) => ({ ...c, ...newIds('conversation'), messages: c.messages.map((m) => ({ ...m, ...newIds('message') })) })),
  );
  protected readonly tab = signal<Tab>('Todas');
  /** La búsqueda de conversaciones usa el buscador de la barra superior del portal. */
  private readonly search = inject(TopSearchService);
  protected readonly q = this.search.q;
  protected readonly status = signal('');
  protected readonly mode = signal('');
  protected readonly selectedId = signal<string | null>(null);
  protected readonly draft = signal('');

  protected readonly me = computed(() => this.auth.user()?.name ?? 'Asesor');

  protected readonly list = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.convs().filter((c) => {
      if (this.tab() === 'Mis conversaciones' && c.assignee !== this.me()) return false;
      if (this.tab() === 'Sin asignar' && c.assignee) return false;
      if (this.tab() === 'Cerradas' && c.status !== 'Cerrada') return false;
      if (this.status() && c.status !== this.status()) return false;
      if (this.mode() && c.mode !== this.mode()) return false;
      return !q || c.name.toLowerCase().includes(q) || c.plate.toLowerCase().includes(q) || c.phone.includes(q);
    });
  });

  protected readonly selected = computed(() => this.convs().find((c) => c.id === this.selectedId()) ?? null);
  protected readonly counts = computed(() => ({
    active: this.convs().filter((c) => c.status === 'Activa').length,
    unassigned: this.convs().filter((c) => !c.assignee && c.status === 'Activa').length,
  }));

  constructor() {
    localStorage.setItem(ULTIMA_CONSOLA, 'paula');
    this.search.claim('Buscar conversación por nombre, placa o teléfono…');
    inject(DestroyRef).onDestroy(() => this.search.release());
  }
  protected count(t: Tab) {
    if (t === 'Mis conversaciones') return this.convs().filter((c) => c.assignee === this.me()).length;
    if (t === 'Sin asignar') return this.convs().filter((c) => !c.assignee).length;
    if (t === 'Cerradas') return this.convs().filter((c) => c.status === 'Cerrada').length;
    return this.convs().length;
  }

  protected clear() {
    this.q.set(''); this.status.set(''); this.mode.set('');
  }

  /** Simula la toma de la conversacion por una persona (pasa a modo Manual). */
  protected take() {
    this.patch((c) => ({ ...c, assignee: this.me(), mode: 'Manual', status: 'Activa' }));
    this.addMsg('agent', `Hola, soy ${this.me()}. Desde ahora te atiendo yo.`);
  }

  protected release() {
    this.patch((c) => ({ ...c, assignee: null, mode: 'Automático' }));
    this.addMsg('bot', 'Volviste a la atención automática de Paula. 🤖');
  }

  protected close() {
    this.patch((c) => ({ ...c, status: 'Cerrada' }));
  }

  protected send() {
    const t = this.draft().trim();
    if (!t) return;
    this.addMsg('agent', t);
    this.draft.set('');
  }

  private now() {
    return new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  private addMsg(from: Msg['from'], text: string) {
    const at = this.now();
    this.patch((c) => ({ ...c, last: text, at, messages: [...c.messages, { ...newIds('message'), from, text, at }] }));
  }

  private patch(fn: (c: Conv) => Conv) {
    const id = this.selectedId();
    this.convs.update((cs) => cs.map((c) => (c.id === id ? fn(c) : c)));
  }
}
