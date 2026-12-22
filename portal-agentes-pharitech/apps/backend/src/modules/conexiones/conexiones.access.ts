import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../../infrastructure/prisma.service';
import { DesarrolloAccess } from '../desarrollo/desarrollo.guard';

/** Correos administradores de Conexiones (CONEXIONES_ADMIN_EMAILS, separados por comas). Vacía = nadie. Se lee en cada petición. */
export function correosAdminConexiones(): string[] {
  return (process.env.CONEXIONES_ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Ver el módulo = estar en DESARROLLO_EMAILS (mismo criterio que Desarrollo).
 * Administrar = además estar en CONEXIONES_ADMIN_EMAILS.
 */
@Injectable()
export class ConexionesAccess {
  constructor(private readonly prisma: PrismaService, private readonly desarrollo: DesarrolloAccess) {}

  async acceso(userId?: string): Promise<{ allowed: boolean; admin: boolean }> {
    const allowed = await this.desarrollo.permitido(userId);
    if (!allowed || !userId) return { allowed: false, admin: false };
    const admins = correosAdminConexiones();
    if (!admins.length) return { allowed, admin: false };
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    return { allowed, admin: !!u?.email && admins.includes(u.email.trim().toLowerCase()) };
  }

  async esAdmin(userId?: string): Promise<boolean> {
    return (await this.acceso(userId)).admin;
  }
}

/** Solo administradores de Conexiones (se usa junto con DesarrolloGuard). 403 si no. */
@Injectable()
export class ConexionesAdminGuard implements CanActivate {
  constructor(private readonly access: ConexionesAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { sessionUser?: { id: string } }>();
    if (!(await this.access.esAdmin(req.sessionUser?.id))) throw new ForbiddenException('Solo el administrador de Conexiones puede hacer esto.');
    return true;
  }
}
