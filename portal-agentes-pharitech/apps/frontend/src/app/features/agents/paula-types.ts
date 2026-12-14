export type PaulaMode = 'AUTOMATIC' | 'AGENT' | 'MANUAL';

export interface PaulaConversation {
  id: string; name: string; phone: string; nit: string | null; thirdPartyName: string | null;
  status: 'Activa' | 'Cerrada' | 'Pendiente'; rawStatus: string; mode: PaulaMode; modeLabel: string;
  assignedTo: string | null; assignedToName: string | null; flow: string | null;
  startedAt: string; lastActivityAt: string; closedAt: string | null; closeReason: string | null;
  messageCount: number; last: string; lastFrom: 'user' | 'bot' | 'advisor';
  version: number; reactivable: boolean; needsAdvisor: boolean;
}
