import { HttpException, HttpStatus, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../infrastructure/prisma.service';
import { UsersService } from '../users/users.service';

export const TOKEN_TTL_SECONDS = 8 * 60 * 60;
const MAX_FALLOS = 10;
const VENTANA_MS = 15 * 60 * 1000;
const CACHE_USUARIO_MS = 45 * 1000;

export interface TokenPayload { sub: string; ref: string; iat: number; exp: number }
export interface SessionUser { id: string; ref: string }

/**
 * Emision y validacion de tokens de sesion (JWT HS256, 8 h). El secreto sale de JWT_SECRET (>= 32
 * caracteres) o, si falta, se genera al arrancar: los tokens dejan de valer al reiniciar el backend.
 * Nunca se registran ni el secreto ni los tokens.
 */
@Injectable()
export class AuthService {
  private readonly log = new Logger('Auth');
  private readonly jwt: JwtService;
  private readonly fallos = new Map<string, { n: number; desde: number }>();
  private readonly cacheUsuarios = new Map<string, { hasta: number; ok: boolean }>();

  constructor(
    private readonly users: UsersService,
    private readonly prisma: PrismaService,
  ) {
    const env = process.env.JWT_SECRET?.trim();
    let secret: string;
    if (env && env.length >= 32) {
      secret = env;
    } else {
      secret = randomBytes(48).toString('base64url');
      this.log.warn(
        env
          ? 'JWT_SECRET tiene menos de 32 caracteres: se ignora y se usa un secreto aleatorio. Las sesiones se cierran al reiniciar.'
          : 'JWT_SECRET no esta definido: se usa un secreto aleatorio. Las sesiones se cierran al reiniciar el backend.',
      );
    }
    this.jwt = new JwtService({ secret, signOptions: { algorithm: 'HS256' }, verifyOptions: { algorithms: ['HS256'] } });
  }

  async login(email: string, password: string, ip: string) {
    const clave = `${ip}|${email.trim().toLowerCase()}`;
    this.revisarLimite(clave);
    let user;
    try {
      user = await this.users.login(email, password);
    } catch (e) {
      if (e instanceof UnauthorizedException) this.registrarFallo(clave);
      throw e;
    }
    this.fallos.delete(clave);
    const token = await this.jwt.signAsync({ sub: user.id, ref: user.ref }, { expiresIn: TOKEN_TTL_SECONDS });
    const { exp } = this.jwt.decode(token) as TokenPayload;
    return { token, expiresAt: new Date(exp * 1000).toISOString(), user };
  }

  /** Valida firma, caducidad y que el usuario siga ACTIVE (cache corta). Lanza 401 si algo falla. */
  async authenticate(token: string): Promise<SessionUser> {
    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(token);
    } catch {
      throw new UnauthorizedException('Tu sesión venció, inicia sesión de nuevo.');
    }
    if (!payload?.sub || !payload.ref) throw new UnauthorizedException('Tu sesión venció, inicia sesión de nuevo.');
    if (!(await this.estaActivo(payload.sub))) throw new UnauthorizedException('Tu sesión venció, inicia sesión de nuevo.');
    return { id: payload.sub, ref: payload.ref };
  }

  me(userId: string) {
    return this.users.get(userId);
  }

  private async estaActivo(id: string): Promise<boolean> {
    const ahora = Date.now();
    const c = this.cacheUsuarios.get(id);
    if (c && c.hasta > ahora) return c.ok;
    const u = await this.prisma.user.findUnique({ where: { id }, select: { status: true } });
    const ok = u?.status === 'ACTIVE';
    if (this.cacheUsuarios.size > 2000) this.cacheUsuarios.clear();
    this.cacheUsuarios.set(id, { hasta: ahora + CACHE_USUARIO_MS, ok });
    return ok;
  }

  private revisarLimite(clave: string) {
    const f = this.fallos.get(clave);
    if (!f) return;
    if (Date.now() - f.desde > VENTANA_MS) { this.fallos.delete(clave); return; }
    if (f.n >= MAX_FALLOS) {
      throw new HttpException('Demasiados intentos fallidos. Espera unos minutos e inténtalo de nuevo.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private registrarFallo(clave: string) {
    const ahora = Date.now();
    if (this.fallos.size > 5000) {
      for (const [k, v] of this.fallos) if (ahora - v.desde > VENTANA_MS) this.fallos.delete(k);
    }
    const f = this.fallos.get(clave);
    if (!f || ahora - f.desde > VENTANA_MS) this.fallos.set(clave, { n: 1, desde: ahora });
    else f.n += 1;
  }
}
