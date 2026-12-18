import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { SaveFlowDto } from './dto/save-flow.dto';

export const MAX_BYTES = 512 * 1024;
export const MAX_NODOS = 200;
const MAX_CONEXIONES = 1000;

/** Nombres de campo que indican un secreto (coincidencia exacta, sin distinguir mayúsculas). */
const CLAVE_SECRETA = /^(token|secret|password|passwd|apikey|api_key|accesstoken|access_token|clientsecret|client_secret|authorization)$/i;
/** Valores con forma de credencial real (token de Meta "EAA…", JWT "eyJ….….…", clave AWS "AKIA…"). */
const VALOR_SECRETO = /^(EAA[A-Za-z0-9]{40,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}|AKIA[0-9A-Z]{16})$/;

const MENSAJE_SECRETOS =
  'Los secretos no se guardan en el flujo. Quita los campos token/secret/password y guarda solo el nombre de la variable de entorno (por ejemplo META_TOKEN_JEFE_IA); el valor se configura en el servidor.';

@Injectable()
export class DesarrolloService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Agentes vigentes con el estado de su flujo. */
  async list() {
    const agentes = await this.prisma.agent.findMany({
      where: { archivedAt: null },
      orderBy: { name: 'asc' },
      select: {
        id: true, ref: true, code: true, name: true, description: true, type: true, status: true,
        flow: { select: { version: true, estado: true, updatedAt: true, nombre: true } },
      },
    });
    return agentes.map((a) => ({
      agent: { id: a.id, ref: a.ref, code: a.code, name: a.name, description: a.description, type: a.type, status: a.status },
      hasFlow: !!a.flow,
      version: a.flow?.version ?? 0,
      estado: a.flow?.estado ?? null,
      nombre: a.flow?.nombre ?? null,
      updatedAt: a.flow?.updatedAt ?? null,
    }));
  }

  async get(agentId: string) {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { id: true, ref: true, code: true, name: true } });
    if (!agent) throw new NotFoundException('Agente no encontrado.');
    const flow = await this.prisma.agentFlow.findUnique({ where: { agentId } });
    return {
      agent,
      flow: flow
        ? { id: flow.id, nombre: flow.nombre, definicion: flow.definicion, version: flow.version, estado: flow.estado, updatedAt: flow.updatedAt, updatedBy: flow.updatedBy }
        : null,
    };
  }

  async save(agentId: string, dto: SaveFlowDto, actorRef: string) {
    this.validarDefinicion(dto.definicion);
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { id: true, ref: true } });
    if (!agent) throw new NotFoundException('Agente no encontrado.');
    const estado = dto.estado ?? 'BORRADOR';
    const definicion = dto.definicion as Prisma.InputJsonValue;
    const actor = (actorRef || 'desconocido').slice(0, 16);

    return this.prisma.$transaction(async (tx) => {
      const previo = await tx.agentFlow.findUnique({ where: { agentId }, select: { version: true } });
      const flow = previo
        ? await tx.agentFlow.update({
            where: { agentId },
            data: { nombre: dto.nombre, definicion, estado, updatedBy: actor, version: { increment: 1 } },
          })
        : await tx.agentFlow.create({
            data: { agentId, nombre: dto.nombre, definicion, estado, createdBy: actor, updatedBy: actor, version: 1 },
          });
      // Auditoría sin la definición ni valores: solo contadores.
      const nodos = (dto.definicion['nodes'] as unknown[]).length;
      await this.audit.record(
        {
          actorRef: actor,
          eventType: previo ? 'DESARROLLO_FLUJO_ACTUALIZADO' : 'DESARROLLO_FLUJO_CREADO',
          agentId,
          resourceRef: agent.ref,
          before: previo ? { version: previo.version } : undefined,
          after: { version: flow.version, estado, nodos },
        },
        tx,
      );
      return { id: flow.id, nombre: flow.nombre, version: flow.version, estado: flow.estado, updatedAt: flow.updatedAt };
    });
  }

  private validarDefinicion(def: Record<string, unknown>) {
    const nodes = def['nodes'];
    const connections = def['connections'] ?? [];
    if (!Array.isArray(nodes)) throw new BadRequestException('La definición debe incluir la lista "nodes".');
    if (!Array.isArray(connections)) throw new BadRequestException('"connections" debe ser una lista.');
    if (nodes.length > MAX_NODOS) throw new BadRequestException(`Un flujo admite hasta ${MAX_NODOS} nodos.`);
    if (connections.length > MAX_CONEXIONES) throw new BadRequestException(`Un flujo admite hasta ${MAX_CONEXIONES} conexiones.`);
    if (Buffer.byteLength(JSON.stringify(def), 'utf8') > MAX_BYTES) {
      throw new PayloadTooLargeException('El flujo supera el tope de 512 KB.');
    }
    for (const n of nodes) {
      if (!n || typeof n !== 'object' || typeof (n as { id?: unknown }).id !== 'string' || typeof (n as { type?: unknown }).type !== 'string') {
        throw new BadRequestException('Cada nodo necesita "id" y "type" de texto.');
      }
    }
    if (contieneSecreto(nodes)) throw new BadRequestException(MENSAJE_SECRETOS);
  }
}

/** Busca recursivamente claves tipo secreto o valores con forma de credencial. */
export function contieneSecreto(valor: unknown, profundidad = 0): boolean {
  if (profundidad > 12) return false;
  if (typeof valor === 'string') return VALOR_SECRETO.test(valor.trim());
  if (Array.isArray(valor)) return valor.some((v) => contieneSecreto(v, profundidad + 1));
  if (valor && typeof valor === 'object') {
    return Object.entries(valor as Record<string, unknown>).some(
      ([k, v]) => CLAVE_SECRETA.test(k) || contieneSecreto(v, profundidad + 1),
    );
  }
  return false;
}
