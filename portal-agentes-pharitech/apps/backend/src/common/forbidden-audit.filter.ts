import { ArgumentsHost, Catch, ExceptionFilter, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuditService } from '../infrastructure/audit.service';

const VENTANA_MS = 10 * 60 * 1000;

/**
 * Toda denegacion de permiso (403) queda en auditoria como PERMISSION_DENIED (resultado DENEGADO), con
 * el actor de la sesion y la ruta. Para no inundar la bitacora con sondeos repetidos, la misma
 * combinacion actor + metodo + ruta se registra como maximo una vez cada 10 minutos.
 * El mensaje generico de Nest («Forbidden resource») sale en español.
 */
@Catch(ForbiddenException)
@Injectable()
export class ForbiddenAuditFilter implements ExceptionFilter {
  private readonly recientes = new Map<string, number>();

  constructor(private readonly audit: AuditService) {}

  catch(error: ForbiddenException, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const body = error.getResponse();
    let message = typeof body === 'string' ? body : ((body as { message?: string | string[] }).message ?? error.message);
    if (message === 'Forbidden resource' || message === 'Forbidden') message = 'No tienes permiso para realizar esta acción.';

    const actorRef = String(req.headers['x-actor-ref'] ?? '') || 'desconocido';
    const ruta = `${req.method} ${(req.originalUrl ?? req.url ?? '').split('?')[0]}`.slice(0, 160);
    const clave = `${actorRef}|${ruta}`;
    const ahora = Date.now();
    const previo = this.recientes.get(clave);
    if (!previo || ahora - previo > VENTANA_MS) {
      this.recientes.set(clave, ahora);
      if (this.recientes.size > 5000) for (const [k, t] of this.recientes) if (ahora - t > VENTANA_MS) this.recientes.delete(k);
      void this.audit
        .record({ actorRef, eventType: 'PERMISSION_DENIED', resourceRef: ruta, result: 'DENEGADO', after: { motivo: Array.isArray(message) ? message.join(' · ') : message } })
        .catch(() => undefined);
    }
    res.status(403).json({ statusCode: 403, message, error: 'Prohibido' });
  }
}
