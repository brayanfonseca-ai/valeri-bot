import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../../infrastructure/prisma.service';

/** Correos autorizados (DESARROLLO_EMAILS, separados por comas). Vacía = nadie. Se lee en cada petición. */
export function correosDesarrollo(): string[] {
  return (process.env.DESARROLLO_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** ¿El usuario de la sesión (JWT) tiene su correo en DESARROLLO_EMAILS? Sin distinguir mayúsculas. */
@Injectable()
export class DesarrolloAccess {
  constructor(private readonly prisma: PrismaService) {}

  async permitido(userId?: string): Promise<boolean> {
    if (!userId) return false;
    const lista = correosDesarrollo();
    if (!lista.length) return false;
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, status: true } }).catch(() => null);
    if (!u?.email || u.status !== 'ACTIVE') return false;
    return lista.includes(u.email.trim().toLowerCase());
  }
}

/**
 * Guard de TODOS los endpoints /admin/desarrollo/* (salvo /acceso). El usuario sale del JWT: el guard global
 * ya validó el token y dejó el id en req.sessionUser. Si no está autorizado: 403 genérico.
 */
@Injectable()
export class DesarrolloGuard implements CanActivate {
  constructor(private readonly access: DesarrolloAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request & { sessionUser?: { id: string; ref: string } }>();
    if (!(await this.access.permitido(req.sessionUser?.id))) throw new ForbiddenException('No disponible');
    return true;
  }
}
