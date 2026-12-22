import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';
import { RefSequenceService } from '../../infrastructure/ref-sequence.service';
import { PasswordService } from '../../infrastructure/password.service';
import { CreateUserDto, UpdateUserDto } from './dto/user.dto';
import { assertStrongPassword } from '../../common/password-policy';

const SAFE_SELECT = {
  id: true, ref: true, displayName: true, email: true, status: true, createdAt: true, lastLoginAt: true,
  portalRoleId: true, homeCompanyId: true,
  portalRole: { select: { id: true, ref: true, code: true, name: true, roleType: true } },
  homeCompany: { select: { id: true, ref: true, code: true, name: true } },
};

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: RefSequenceService,
    private readonly passwords: PasswordService,
    private readonly auditor: AuditService,
  ) {}

  list() {
    return this.prisma.user.findMany({ orderBy: { ref: 'asc' }, select: SAFE_SELECT });
  }

  async get(id: string) {
    const u = await this.prisma.user.findUnique({ where: { id }, select: SAFE_SELECT });
    if (!u) throw new NotFoundException('Usuario no encontrado.');
    return u;
  }

  /** Crea el usuario con contrasena temporal (demostracion). En produccion: alta vía OIDC, sin contrasenas aquí. */
  async create(dto: CreateUserDto, actorRef: string) {
    const email = dto.email.trim().toLowerCase();
    const exists = await this.prisma.user.findUnique({ where: { email } });
    if (exists) throw new ConflictException('Ya existe un usuario con ese correo.');

    const company = await this.prisma.company.findUnique({ where: { id: dto.companyId } });
    if (!company) throw new BadRequestException('Empresa no encontrada.');
    const role = await this.prisma.role.findUnique({ where: { id: dto.roleId } });
    if (!role) throw new BadRequestException('Rol no encontrado.');
    if (role.roleType !== 'PORTAL') throw new BadRequestException('Solo roles de portal pueden asignarse a un usuario del portal.');

    // Contraseña elegida por el administrador (validada con la política) o, si no se envía, una temporal.
    let tempPassword: string | undefined;
    if (dto.password !== undefined) assertStrongPassword(dto.password, email);
    else tempPassword = `Faro#${randomBytes(4).toString('hex')}A1`;
    const passwordHash = this.passwords.hash(dto.password ?? tempPassword!);
    const user = await this.prisma.$transaction(async (tx) => {
      const ref = await this.refs.next('USR', tx);
      const created = await tx.user.create({
        data: {
          ref, displayName: dto.name.trim(), email, status: 'ACTIVE',
          passwordHash, portalRoleId: dto.roleId, homeCompanyId: dto.companyId,
        },
        select: SAFE_SELECT,
      });
      await this.auditor.record({ actorRef, eventType: 'CREATE_USER', companyId: dto.companyId, resourceRef: created.ref, after: created }, tx);
      return created;
    });
    return tempPassword ? { user, tempPassword } : { user };
  }

  /**
   * Edita nombre, correo, empresa y/o rol. Reglas: el rol debe ser PORTAL; no se puede dejar el
   * sistema sin superadministrador; nadie se cambia su propio rol (evita escalar o perder privilegios).
   */
  async update(id: string, dto: UpdateUserDto, actorRef: string, actorUserId?: string) {
    const before = await this.get(id);
    if (dto.name === undefined && dto.email === undefined && dto.companyId === undefined && dto.roleId === undefined) {
      throw new BadRequestException('Envía al menos un campo para actualizar.');
    }
    const data: { displayName?: string; email?: string; homeCompanyId?: string; portalRoleId?: string } = {};
    if (dto.name !== undefined) data.displayName = dto.name.trim();
    if (dto.email !== undefined) {
      const email = dto.email.trim().toLowerCase();
      if (email !== before.email) {
        const other = await this.prisma.user.findUnique({ where: { email } });
        if (other) throw new ConflictException('Ya existe un usuario con ese correo.');
        data.email = email;
      }
    }
    if (dto.companyId !== undefined && dto.companyId !== before.homeCompanyId) {
      const company = await this.prisma.company.findUnique({ where: { id: dto.companyId } });
      if (!company) throw new BadRequestException('Empresa no encontrada.');
      data.homeCompanyId = dto.companyId;
    }
    if (dto.roleId !== undefined && dto.roleId !== before.portalRoleId) {
      if (actorUserId && actorUserId === id) throw new BadRequestException('No puedes cambiar tu propio rol.');
      const role = await this.prisma.role.findUnique({ where: { id: dto.roleId } });
      if (!role) throw new BadRequestException('Rol no encontrado.');
      if (role.roleType !== 'PORTAL') throw new BadRequestException('Solo roles de portal pueden asignarse a un usuario del portal.');
      if (before.portalRole?.code === 'SUPERADMIN' && role.code !== 'SUPERADMIN') {
        const others = await this.prisma.user.count({ where: { portalRole: { code: 'SUPERADMIN' }, id: { not: id } } });
        if (others === 0) throw new BadRequestException('Debe quedar al menos un superadministrador.');
      }
      data.portalRoleId = dto.roleId;
    }
    if (!Object.keys(data).length) return before;

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id }, data, select: SAFE_SELECT });
      await this.auditor.record({
        actorRef, eventType: 'UPDATE_USER', companyId: user.homeCompanyId, resourceRef: user.ref,
        before: { name: before.displayName, email: before.email, company: before.homeCompany?.code, role: before.portalRole?.code },
        after: { name: user.displayName, email: user.email, company: user.homeCompany?.code, role: user.portalRole?.code },
      }, tx);
      return user;
    });
  }

  /** Cambia (restablece) la contraseña. La contraseña nunca se guarda ni se audita en claro. */
  async setPassword(id: string, password: string, actorRef: string) {
    const user = await this.get(id);
    assertStrongPassword(password, user.email ?? undefined);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { passwordHash: this.passwords.hash(password) } });
      await this.auditor.record({ actorRef, eventType: 'RESET_PASSWORD', companyId: user.homeCompanyId, resourceRef: user.ref, after: { detail: 'Contraseña cambiada' } }, tx);
    });
    return { ok: true as const, ref: user.ref };
  }

  async setStatus(id: string, status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'INACTIVE', actorRef: string, actorUserId?: string) {
    const before = await this.get(id);
    if (actorUserId && actorUserId === id) throw new BadRequestException('No puedes cambiar el estado de tu propia cuenta.');
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id }, data: { status }, select: SAFE_SELECT });
      await this.auditor.record({
        actorRef, eventType: status === 'SUSPENDED' ? 'SUSPEND_USER' : 'ACTIVATE_USER',
        companyId: user.homeCompanyId, resourceRef: user.ref, before: { status: before.status }, after: { status },
      }, tx);
      return user;
    });
  }

  /** Elimina un usuario. No el ultimo superadmin, no la propia cuenta, no si tiene politicas personales. */
  async remove(id: string, actorRef: string, actorUserId?: string) {
    const user = await this.get(id);
    if (actorUserId && actorUserId === id) throw new BadRequestException('No puedes eliminar tu propia cuenta.');
    if (user.portalRole?.code === 'SUPERADMIN') {
      const otherSuperadmins = await this.prisma.user.count({ where: { portalRole: { code: 'SUPERADMIN' }, id: { not: id } } });
      if (otherSuperadmins === 0) throw new BadRequestException('Debe quedar al menos un superadministrador.');
    }
    const policyCount = await this.prisma.accessPolicySimple.count({ where: { userId: id } });
    if (policyCount > 0) throw new BadRequestException(`${user.displayName} tiene políticas de acceso personales. Retíralas antes de eliminarlo.`);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.delete({ where: { id } });
      await this.auditor.record({ actorRef, eventType: 'DELETE_USER', companyId: user.homeCompanyId, resourceRef: user.ref, before: user }, tx);
    });
    return { ok: true as const };
  }

  /** Login real: verifica credenciales contra Postgres. Reemplaza la verificacion en el navegador. */
  async login(email: string, password: string) {
    const key = email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email: key }, select: { ...SAFE_SELECT, passwordHash: true } });
    const fail = (motivo: string) => {
      // Con usuario conocido se audita con su USR- (el visor resuelve el nombre); si no, con el correo intentado.
      void this.auditLogin(user?.ref ?? key, false, motivo).catch(() => undefined);
      throw new UnauthorizedException('Usuario o contraseña incorrectos.');
    };
    if (!user || !user.passwordHash) return fail('Usuario no registrado o sin contraseña');
    if (!this.passwords.verify(password, user.passwordHash)) return fail('Contraseña incorrecta');
    if (user.status === 'SUSPENDED') return fail('Usuario suspendido');
    if (user.status !== 'ACTIVE') return fail(`Usuario no activo (${user.status})`);

    // H-004: ultimo acceso. Se guarda junto con el evento LOGIN (misma transaccion).
    const lastLoginAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { lastLoginAt } });
      await this.auditLogin(user.ref, true, 'Portal', tx);
    });
    const { passwordHash: _omit, ...safe } = user;
    return { ...safe, lastLoginAt };
  }

  /**
   * Login correcto (actor = USR-) o fallido (actor = correo intentado, en minusculas). Nunca se
   * guarda la contrasena. En el fallido, `after.motivo` distingue la causa SOLO para la auditoria
   * (el cliente siempre recibe el mismo mensaje generico).
   */
  private auditLogin(actorRef: string, ok: boolean, detail: string, db?: Parameters<AuditService['record']>[1]) {
    return this.auditor.record({
      actorRef: actorRef.slice(0, 160), eventType: ok ? 'LOGIN' : 'LOGIN_DENIED', resourceRef: 'portal',
      result: ok ? 'OK' : 'DENEGADO', after: { detail },
    }, db);
  }
}
