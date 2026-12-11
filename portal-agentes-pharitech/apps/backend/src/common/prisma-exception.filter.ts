import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { currentRequestId } from './request-context';

/**
 * Traduce errores conocidos de Prisma a respuestas HTTP coherentes en lugar de un 500 generico.
 * Cubre las condiciones de carrera de "verificar y luego crear" (P2002 -> 409) y los borrados
 * bloqueados por llaves foraneas (P2003 -> 409). No expone SQL ni metadatos internos.
 */
const MAP: Record<string, { status: number; message: string }> = {
  P2002: { status: HttpStatus.CONFLICT, message: 'Ya existe un registro con ese valor único.' },
  P2003: { status: HttpStatus.CONFLICT, message: 'El registro tiene dependencias: retíralas antes de continuar.' },
  P2014: { status: HttpStatus.CONFLICT, message: 'La operación rompe una relación obligatoria.' },
  P2025: { status: HttpStatus.NOT_FOUND, message: 'Registro no encontrado.' },
};

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Prisma');

  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const known = MAP[error.code];
    const requestId = currentRequestId();
    if (!known) this.logger.error(`[${requestId}] ${error.code}: ${error.message}`);
    const status = known?.status ?? HttpStatus.INTERNAL_SERVER_ERROR;
    res.status(status).json({
      statusCode: status,
      message: known?.message ?? 'Error interno de base de datos.',
      code: error.code,
      requestId,
    });
  }
}
