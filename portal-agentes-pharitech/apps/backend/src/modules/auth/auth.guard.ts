import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { IS_PUBLIC_KEY } from './public.decorator';

/**
 * Guard GLOBAL: exige "Authorization: Bearer <jwt>" salvo en rutas @Public(). Tras validar, sobrescribe
 * X-Actor-Id / X-Actor-Ref con los del token, de modo que el codigo existente (que lee esas cabeceras)
 * ya no puede ser enganado por el cliente para suplantar a otro usuario.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const publica = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    const req = context.switchToHttp().getRequest<Request & { sessionUser?: { id: string; ref: string } }>();
    if (publica) {
      // En rutas publicas nadie puede hacerse pasar por un actor.
      delete req.headers['x-actor-id'];
      delete req.headers['x-actor-ref'];
      return true;
    }
    const header = req.headers.authorization ?? '';
    const m = /^Bearer\s+(\S+)$/i.exec(header);
    if (!m) throw new UnauthorizedException('Debes iniciar sesión.');
    const user = await this.auth.authenticate(m[1]);
    req.headers['x-actor-id'] = user.id;
    req.headers['x-actor-ref'] = user.ref;
    req.sessionUser = user;
    return true;
  }
}
