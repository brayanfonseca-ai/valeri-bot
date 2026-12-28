import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { RefSequenceService } from '../../infrastructure/ref-sequence.service';
import { CreateCompanyDto, UpdateCompanyDto } from './dto/create-company.dto';

/**
 * CRUD de empresas. Cada mutacion y su evento de auditoria van en la misma transaccion.
 * Eliminar solo si no hay usuarios, agentes habilitados ni politicas propias.
 */
@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: RefSequenceService,
    private readonly audit: AuditService,
  ) {}

  list() {
    return this.prisma.company.findMany({ orderBy: { ref: 'asc' } });
  }

  async get(id: string) {
    const c = await this.prisma.company.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Empresa no encontrada.');
    return c;
  }

  async create(dto: CreateCompanyDto, actorRef: string) {
    const code = dto.code.trim().toUpperCase();
    const source = dto.source?.trim() || 'PENDIENTE_FUENTE_MAESTRA';
    const externalId = dto.externalId?.trim() || code;

    // Pre-chequeo para dar un mensaje claro; la carrera concurrente la cubre el UNIQUE (P2002 -> 409).
    if (await this.prisma.company.findUnique({ where: { code } })) {
      throw new ConflictException(`Ya existe una empresa con código ${code}.`);
    }
    if (await this.prisma.company.findUnique({ where: { source_externalId: { source, externalId } } })) {
      throw new ConflictException(`El identificador externo ${externalId} ya existe para la fuente ${source}.`);
    }

    return this.prisma.$transaction(async (tx) => {
      const ref = await this.refs.next('EMP', tx);
      const company = await tx.company.create({
        data: { ref, code, name: dto.name.trim(), source, externalId, status: 'ACTIVE' },
      });
      await this.audit.record({ actorRef, eventType: 'CREATE_COMPANY', companyId: company.id, resourceRef: company.ref, after: company }, tx);
      return company;
    });
  }

  async update(id: string, dto: UpdateCompanyDto, actorRef: string) {
    const before = await this.get(id);
    return this.prisma.$transaction(async (tx) => {
      const company = await tx.company.update({
        where: { id },
        data: { ...(dto.name && { name: dto.name.trim() }), ...(dto.status && { status: dto.status }) },
      });
      await this.audit.record({ actorRef, eventType: 'UPDATE_COMPANY', companyId: id, resourceRef: company.ref, before, after: company }, tx);
      return company;
    });
  }

  /**
   * Las llaves users.home_company_id y access_policies_simple.company_id son ON DELETE SET NULL:
   * si no se valida aqui, borrar la empresa dejaria usuarios sin empresa y politicas huerfanas
   * en silencio. Antes se contaban tablas equivocadas (user_companies y policies).
   */
  async remove(id: string, actorRef: string) {
    const company = await this.get(id);

    const [homeUsers, linkedUsers, agents, policies, admins, owned] = await Promise.all([
      this.prisma.user.count({ where: { homeCompanyId: id } }),
      this.prisma.userCompany.count({ where: { companyId: id } }),
      this.prisma.agentCompany.count({ where: { companyId: id } }),
      this.prisma.accessPolicySimple.count({ where: { companyId: id } }),
      this.prisma.agentAdminCompany.count({ where: { companyId: id } }),
      this.prisma.agent.count({ where: { ownerCompanyId: id } }),
    ]);
    const users = homeUsers + linkedUsers;
    if (users > 0) throw new BadRequestException(`${company.name} tiene ${users} usuario(s) asignado(s). Reubícalos antes de eliminarla.`);
    if (agents > 0) throw new BadRequestException(`${company.name} consume ${agents} agente(s). Retira el consumo antes de eliminarla.`);
    if (admins > 0) throw new BadRequestException(`${company.name} administra ${admins} agente(s). Retira la administración antes de eliminarla.`);
    if (owned > 0) throw new BadRequestException(`${company.name} es propietaria de ${owned} agente(s). Cambia la propietaria antes de eliminarla.`);
    if (policies > 0) throw new BadRequestException(`${company.name} tiene ${policies} política(s) de acceso propias. Retíralas antes de eliminarla.`);

    await this.prisma.$transaction(async (tx) => {
      await tx.company.delete({ where: { id } });
      // companyId no se envia: el evento debe sobrevivir a la empresa borrada (va en before/resourceRef).
      await this.audit.record({ actorRef, eventType: 'DELETE_COMPANY', resourceRef: company.ref, before: company }, tx);
    });
    return { ok: true as const };
  }
}
