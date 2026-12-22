import { Controller, ForbiddenException, Get, Headers, Injectable, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { EVENT_LABEL, RefNamesService, eventLabel } from '../../infrastructure/ref-names.service';

/** Fecha YYYY-MM-DD (dia en America/Bogota) o ISO 8601 completo. */
const FECHA = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

export class AuditQueryDto {
  @IsOptional() @Matches(FECHA, { message: 'La fecha «desde» debe tener el formato AAAA-MM-DD.' })
  desde?: string;
  @IsOptional() @Matches(FECHA, { message: 'La fecha «hasta» debe tener el formato AAAA-MM-DD.' })
  hasta?: string;
  /** USR-0001, correo o parte del nombre del actor. */
  @IsOptional() @IsString() @MaxLength(120)
  actor?: string;
  /** Uno o varios tipos separados por coma; admite prefijo con * (p. ej. PAULA_*). */
  @IsOptional() @IsString() @MaxLength(400)
  tipo?: string;
  @IsOptional() @IsIn(['OK', 'DENEGADO'])
  resultado?: 'OK' | 'DENEGADO';
  /** Texto libre: id del evento, objeto, actor, tipo o accion. */
  @IsOptional() @IsString() @MaxLength(120)
  q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  pageSize?: number;
}

/** Inicio/fin de dia en Bogota (UTC-5, sin horario de verano) o el instante ISO tal cual. */
function parseDate(v: string, end: boolean): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T${end ? '23:59:59.999' : '00:00:00.000'}-05:00`);
  return new Date(v);
}

@Injectable()
export class AuditReadService {
  constructor(private readonly prisma: PrismaService, private readonly names: RefNamesService) {}

  /** SUPERADMIN o un rol con el permiso audit.read (mismo permiso que protege la pantalla). */
  async assertCanRead(actorId?: string) {
    const u = actorId
      ? await this.prisma.user.findUnique({
          where: { id: actorId },
          select: { status: true, portalRole: { select: { code: true, permissions: { select: { permission: { select: { code: true } } } } } } },
        }).catch(() => null)
      : null;
    const ok = u?.status === 'ACTIVE' && (u.portalRole?.code === 'SUPERADMIN' || !!u.portalRole?.permissions.some((p) => p.permission?.code === 'audit.read'));
    if (!ok) throw new ForbiddenException('No tienes permiso para ver la auditoría.');
  }

  async list(q: AuditQueryDto) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const and: Prisma.AuditEventWhereInput[] = [];

    if (q.desde || q.hasta) {
      and.push({ createdAt: { ...(q.desde && { gte: parseDate(q.desde, false) }), ...(q.hasta && { lte: parseDate(q.hasta, true) }) } });
    }
    if (q.resultado) and.push({ result: q.resultado });
    if (q.tipo?.trim()) {
      const tipos = q.tipo.split(',').map((t) => t.trim().toUpperCase()).filter(Boolean);
      and.push({ OR: tipos.map((t) => (t.endsWith('*') ? { eventType: { startsWith: t.slice(0, -1) } } : { eventType: t })) });
    }
    if (q.actor?.trim()) {
      const a = q.actor.trim();
      const refs = await this.userRefsMatching(a);
      and.push({ OR: [{ actorRef: { equals: a, mode: 'insensitive' } }, { actorRef: { contains: a, mode: 'insensitive' } }, ...(refs.length ? [{ actorRef: { in: refs } }] : [])] });
    }
    if (q.q?.trim()) {
      const t = q.q.trim();
      const [userRefs, objRefs] = await Promise.all([this.userRefsMatching(t), this.objectRefsMatching(t)]);
      const lower = t.toLowerCase();
      const tiposPorEtiqueta = Object.entries(EVENT_LABEL).filter(([, l]) => l.toLowerCase().includes(lower)).map(([k]) => k);
      const or: Prisma.AuditEventWhereInput[] = [
        { ref: { contains: t, mode: 'insensitive' } },
        { eventType: { contains: t, mode: 'insensitive' } },
        { resourceRef: { contains: t, mode: 'insensitive' } },
        { actorRef: { contains: t, mode: 'insensitive' } },
      ];
      if (userRefs.length) or.push({ actorRef: { in: userRefs } }, { resourceRef: { in: userRefs } });
      if (objRefs.length) or.push({ resourceRef: { in: objRefs } });
      if (tiposPorEtiqueta.length) or.push({ eventType: { in: tiposPorEtiqueta } });
      if (/^paula/i.test(t)) or.push({ eventType: { startsWith: 'PAULA_' } });
      if (/^valeri/i.test(t)) or.push({ eventType: { startsWith: 'VALERI_' } });
      and.push({ OR: or });
    }

    const where: Prisma.AuditEventWhereInput = and.length ? { AND: and } : {};
    const [total, rows] = await Promise.all([
      this.prisma.auditEvent.count({ where }),
      this.prisma.auditEvent.findMany({ where, orderBy: [{ createdAt: 'desc' }, { ref: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    ]);

    const companyIds = [...new Set(rows.map((r) => r.companyId).filter((x): x is string => !!x))];
    const agentIds = [...new Set(rows.map((r) => r.agentId).filter((x): x is string => !!x))];
    const [names, companies, agents] = await Promise.all([
      this.names.resolve(rows.flatMap((r) => [r.actorRef, r.resourceRef])),
      companyIds.length ? this.prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, ref: true, name: true } }) : [],
      agentIds.length ? this.prisma.agent.findMany({ where: { id: { in: agentIds } }, select: { id: true, ref: true, name: true } }) : [],
    ]);
    const cMap = new Map(companies.map((c) => [c.id, c]));
    const aMap = new Map(agents.map((a) => [a.id, a]));

    const data = rows.map((r) => {
      const actor = names.get(r.actorRef) ?? (r.actorRef ? names.get(r.actorRef.toLowerCase()) : undefined);
      const obj = r.resourceRef ? names.get(r.resourceRef) : undefined;
      const conv = /^(PAULA|VALERI)_/.test(r.eventType);
      const agent = r.agentId ? aMap.get(r.agentId) : undefined;
      const company = r.companyId ? cMap.get(r.companyId) : undefined;
      return {
        id: r.id,
        ref: r.ref,
        createdAt: r.createdAt.toISOString(),
        eventType: r.eventType,
        action: eventLabel(r.eventType),
        result: r.result,
        actorRef: r.actorRef,
        actorName: actor?.name ?? actorFallback(r.actorRef),
        actorKnown: !!actor,
        resourceRef: r.resourceRef,
        resourceName: obj?.name ?? (r.resourceRef === 'portal' ? 'Portal' : null),
        resourceKind: obj?.kind ?? (conv ? 'Conversación' : r.eventType === 'PERMISSION_DENIED' ? 'Ruta' : null),
        agentRef: agent?.ref ?? null,
        agentName: agent?.name ?? null,
        companyRef: company?.ref ?? null,
        companyName: company?.name ?? null,
        requestId: r.requestId,
        before: r.beforeJson ?? null,
        after: r.afterJson ?? null,
      };
    });
    return { data, meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
  }

  /** Tipos presentes en la bitacora con su etiqueta (para el filtro de la pantalla). */
  async types() {
    const g = await this.prisma.auditEvent.groupBy({ by: ['eventType'], _count: { _all: true } });
    return g
      .map((x) => ({ eventType: x.eventType, action: eventLabel(x.eventType), total: x._count._all }))
      .sort((a, b) => a.action.localeCompare(b.action, 'es'));
  }

  private async userRefsMatching(t: string) {
    const rows = await this.prisma.user.findMany({
      where: { OR: [{ displayName: { contains: t, mode: 'insensitive' } }, { email: { contains: t, mode: 'insensitive' } }, { ref: { equals: t.toUpperCase() } }] },
      select: { ref: true, email: true }, take: 50,
    });
    return rows.flatMap((r) => [r.ref, ...(r.email ? [r.email] : [])]);
  }

  private async objectRefsMatching(t: string) {
    const c = { contains: t, mode: 'insensitive' as const };
    const [a, e, s, r, p] = await Promise.all([
      this.prisma.agent.findMany({ where: { OR: [{ name: c }, { code: c }] }, select: { ref: true }, take: 50 }),
      this.prisma.company.findMany({ where: { OR: [{ name: c }, { code: c }] }, select: { ref: true }, take: 50 }),
      this.prisma.skill.findMany({ where: { OR: [{ name: c }, { code: c }] }, select: { ref: true }, take: 50 }),
      this.prisma.role.findMany({ where: { OR: [{ name: c }, { code: c }] }, select: { ref: true }, take: 50 }),
      this.prisma.accessPolicySimple.findMany({ where: { name: c }, select: { ref: true }, take: 50 }),
    ]);
    return [...a, ...e, ...s, ...r, ...p].map((x) => x.ref);
  }
}

function actorFallback(ref: string): string {
  if (!ref || ref === 'desconocido') return 'Desconocido';
  if (ref.includes('@')) return `${ref} (no registrado)`;
  return ref;
}

/**
 * Bitacora de auditoria del portal (tabla audit_events), solo lectura. Paginada y con filtros.
 * Exige SUPERADMIN o el permiso audit.read.
 */
@Controller('admin/audit')
export class AuditController {
  constructor(private readonly service: AuditReadService) {}

  @Get()
  async list(@Query() q: AuditQueryDto, @Headers('x-actor-id') actorId?: string) {
    await this.service.assertCanRead(actorId);
    return this.service.list(q);
  }

  @Get('tipos')
  async types(@Headers('x-actor-id') actorId?: string) {
    await this.service.assertCanRead(actorId);
    return { data: await this.service.types() };
  }
}
