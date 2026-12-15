import { PaulaMode } from './paula-types';

/** Conversación de la consola de Valeri (GET /admin/valeri/conversations). */
export interface ValeriConversation {
  id: string; name: string; phone: string;
  status: 'Activa' | 'Cerrada'; rawStatus: string; mode: PaulaMode; modeLabel: string;
  assignedTo: string | null; assignedToName: string | null;
  startedAt: string; lastActivityAt: string; closedAt: string | null; closeReason: string | null;
  messageCount: number; last: string; lastFrom: 'user' | 'bot' | 'advisor';
  version: number; reactivable: boolean; needsAdvisor: boolean;
  verified: boolean; verifiedAt: string | null; phoneDeclared: string | null;
}
