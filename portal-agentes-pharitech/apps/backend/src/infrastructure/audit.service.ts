import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { currentRequestId } from '../common/request-context';
import { PrismaService } from './prisma.service';
import { RefSequenceService } from './ref-sequence.service';

export interface AuditInput {
  actorRef: string;
  eventType: string;
  resourceRef?: string;
  companyId?: string | null;
  agentId?: string | null;
  before?: unknown;
  after?: unknown;
  result?: 'OK' | 'DENEGADO';
}

type Db = PrismaService | Prisma.TransactionClient;

/**
 * Unico punto de escritura de auditoria (antes habia una copia por servicio).
 * - Registra el X-Request-Id real de la peticion (antes siempre 'n/a').
 * - Acepta el cliente de una transaccion: la mutacion y su evento se confirman o
 *   revierten juntos, nunca queda un cambio sin rastro.
 * - Normaliza before/after a JSON plano (fechas a ISO, sin undefined).
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: RefSequenceService,
  ) {}

  async record(input: AuditInput, db: Db = this.prisma) {
    const ref = await this.refs.next('AUD', db);
    return db.auditEvent.create({
      data: {
        ref,
        actorType: 'PORTAL_USER',
        actorRef: input.actorRef || 'desconocido',
        eventType: input.eventType,
        resourceRef: input.resourceRef,
        companyId: input.companyId ?? undefined,
        agentId: input.agentId ?? undefined,
        beforeJson: toJson(input.before),
        afterJson: toJson(input.after),
        result: input.result ?? 'OK',
        requestId: currentRequestId(),
      },
    });
  }
}

function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === null || value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
