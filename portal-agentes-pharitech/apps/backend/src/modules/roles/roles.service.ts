import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { RefSequenceService } from '../../infrastructure/ref-sequence.service';
import { CreateRoleDto, UpdateRoleDto } from './dto/role.dto';

/** CRUD de roles. Protege los roles base (code de fabrica) de edicion y eliminacion, igual que el frontend. */
const PROTECTED_CODES = ['SUPERADMIN'];
const BASE_CODES = [
  'SUPERADMIN', 'DELEGATED_ADMIN', 'SUPERVISOR', 'OPERATOR', 'AUDITOR', 'CONSULTANT', 'DEVELOPER',
  'BOT_EMPLOYEE', 'BOT_TEAM_LEAD', 'BOT_DRIVER',
];

const WITH_PERMS = { permissions: { include: { permission: true } }, _count: { select: { users: true } } } as const;

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: RefSequenceService,
    private readonly audit: AuditService,
  ) {}

  list() {
    return this.prisma.role.findMany({ orderBy: { ref: 'asc' }, include: WITH_PERMS });
  }

  async get(id: string) {
    const r = await this.prisma.role.findUnique({ where: { id }, include: WITH_PERMS });
    if (!r) throw new NotFoundException('Rol no encontrado.');
    return r;
  }

  async create(dto: CreateRoleDto, actorRef: string) {
    const code = dto.code.trim().toUpperCase();
    if (await this.prisma.role.findUnique({ where: { code } })) throw new ConflictException(`Ya existe un rol con código ${code}.`);

    return this.prisma.$transaction(async (tx) => {
      const ref = await this.refs.next('ROL', tx);
      const role = await tx.role.create({ data: { ref, code, name: dto.name.trim(), roleType: dto.roleType, status: 'ACTIVE' } });
      await this.audit.record({ actorRef, eventType: 'CREATE_ROLE', resourceRef: role.ref, after: role }, tx);
      return role;
    });
  }

  /** Duplica un rol existente (mismos permisos) con un code nuevo generado. */
  async duplicate(id: string, actorRef: string) {
    const src = await this.get(id);
    return this.prisma.$transaction(async (tx) => {
      const ref = await this.refs.next('ROL', tx);
      const copy = await tx.role.create({
        data: {
          ref,
          code: `${src.code}_${ref.replace('-', '')}`,
          name: `${src.name} (copia)`,
          roleType: src.roleType,
          status: 'ACTIVE',
          permissions: { create: src.permissions.map((p) => ({ permissionId: p.permissionId })) },
        },
        include: WITH_PERMS,
      });
      await this.audit.record({ actorRef, eventType: 'DUPLICATE_ROLE', resourceRef: copy.ref, before: { from: src.ref }, after: copy }, tx);
      return copy;
    });
  }

  async update(id: string, dto: UpdateRoleDto, actorRef: string) {
    const before = await this.get(id);
    if (PROTECTED_CODES.includes(before.code)) throw new BadRequestException('Este rol es protegido y no se puede modificar.');
    return this.prisma.$transaction(async (tx) => {
      const role = await tx.role.update({
        where: { id },
        data: { ...(dto.name && { name: dto.name.trim() }), ...(dto.status && { status: dto.status }) },
      });
      await this.audit.record({ actorRef, eventType: 'UPDATE_ROLE', resourceRef: role.ref, before, after: role }, tx);
      return role;
    });
  }

  /**
   * Reemplaza el conjunto de permisos del rol (solo roles PORTAL). Valida que todos los ids
   * existan: antes un id inexistente rompia con un 500 de llave foranea.
   */
  async setPermissions(id: string, permissionIds: string[], actorRef: string) {
    const role = await this.get(id);
    if (PROTECTED_CODES.includes(role.code)) throw new BadRequestException('Este rol es protegido y no se puede modificar.');
    if (role.roleType !== 'PORTAL') throw new BadRequestException('Solo los roles de portal reciben permisos.');

    const unique = [...new Set(permissionIds)];
    const found = await this.prisma.permission.count({ where: { id: { in: unique } } });
    if (found !== unique.length) throw new BadRequestException('Uno o más permisos no existen.');

    await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      if (unique.length) await tx.rolePermission.createMany({ data: unique.map((permissionId) => ({ roleId: id, permissionId })) });
      await this.audit.record({
        actorRef, eventType: 'SET_ROLE_PERMISSIONS', resourceRef: role.ref,
        before: role.permissions.map((p) => p.permission.code), after: { permissionIds: unique },
      }, tx);
    });
    return this.get(id);
  }

  /** Elimina un rol. Solo roles personalizados (no de fabrica), sin usuarios ni habilidades concedidas. */
  async remove(id: string, actorRef: string) {
    const role = await this.get(id);
    if (BASE_CODES.includes(role.code)) throw new BadRequestException('Los roles de fábrica no se pueden eliminar.');
    if (role._count.users > 0) throw new BadRequestException(`Hay ${role._count.users} persona(s) con este rol. Reasígnalas antes de eliminarlo.`);
    const [skillGrants, assignments] = await Promise.all([
      this.prisma.roleSkill.count({ where: { roleId: id } }),
      this.prisma.accessAssignment.count({ where: { roleId: id } }),
    ]);
    if (skillGrants > 0) throw new BadRequestException('Este rol tiene habilidades concedidas. Retíralas antes de eliminarlo.');
    if (assignments > 0) throw new BadRequestException('Este rol tiene asignaciones de acceso. Revócalas antes de eliminarlo.');

    await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      await tx.role.delete({ where: { id } });
      await this.audit.record({ actorRef, eventType: 'DELETE_ROLE', resourceRef: role.ref, before: role }, tx);
    });
    return { ok: true as const };
  }
}
