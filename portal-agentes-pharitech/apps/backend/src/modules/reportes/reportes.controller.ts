import { BadRequestException, Controller, Get, Headers, Logger, OnModuleDestroy, Query, Res, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Prisma, PrismaClient } from '@prisma/client';
import { timingSafeEqual, createHash } from 'node:crypto';
import type { Response } from 'express';
import { Public } from '../auth/public.decorator';

/** Las 25 columnas del reporte, en el orden exacto del export de referencia. */
export const COLUMNAS = [
  'tipo_registro', 'fecha_hora', 'fecha_hora_texto', 'mes', 'id_sesion', 'usuario', 'nombre_whatsapp', 'nit_tercero',
  'nombre_tercero', 'quien', 'direccion', 'mensaje', 'opcion', 'actividad', 'canal_atencion', 'atendido_por',
  'anio_consultado', 'mes_consultado', 'nit_documento', 'sesion_inicio', 'sesion_fin', 'sesion_duracion_min',
  'motivo_cierre_sesion', 'sesion_total_mensajes', 'es_usuario_nuevo',
] as const;

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FILAS = 200_000;

/** CSV con todas las celdas entre comillas (igual que el export de referencia). */
export function aCsv(filas: Record<string, string | null>[]): string {
  const q = (v: string | null | undefined) => `"${(v ?? '').replace(/"/g, '""')}"`;
  return [COLUMNAS.map((c) => q(c)).join(','), ...filas.map((f) => COLUMNAS.map((c) => q(f[c])).join(','))].join('\r\n') + '\r\n';
}

/**
 * Reporte externo de conversaciones de Paula (vista `reportes.conversaciones_paula` en paula_bot).
 * No usa la sesión del portal: exige la clave REPORTES_API_KEY (cabecera `x-api-key` o `Authorization: Bearer`).
 * Lee con el rol de solo consulta `consulta_paula` (REPORTES_PAULA_DATABASE_URL), que solo puede ver esa vista.
 */
@ApiTags('Reportes')
@Public()
@Controller('reportes/paula')
export class ReportesController implements OnModuleDestroy {
  private readonly log = new Logger(ReportesController.name);
  private db?: PrismaClient;

  private cliente(): PrismaClient {
    const url = (process.env.REPORTES_PAULA_DATABASE_URL ?? '').trim();
    if (!url) throw new ServiceUnavailableException('El reporte no está configurado en el servidor (REPORTES_PAULA_DATABASE_URL).');
    this.db ??= new PrismaClient({ datasourceUrl: url });
    return this.db;
  }

  async onModuleDestroy() { await this.db?.$disconnect(); }

  private autorizar(apiKey?: string, authorization?: string) {
    const esperada = (process.env.REPORTES_API_KEY ?? '').trim();
    if (esperada.length < 32) throw new ServiceUnavailableException('El reporte no está configurado en el servidor (REPORTES_API_KEY).');
    const recibida = (apiKey ?? '').trim() || (/^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1] ?? '');
    const h = (s: string) => createHash('sha256').update(s).digest();
    if (!recibida || !timingSafeEqual(h(recibida), h(esperada))) throw new UnauthorizedException('Clave de reporte inválida.');
  }

  @Get('conversaciones')
  @ApiOperation({ summary: 'Conversaciones de Paula, un registro por mensaje (25 columnas del export de referencia).' })
  @ApiHeader({ name: 'x-api-key', required: true, description: 'Clave REPORTES_API_KEY (también vale Authorization: Bearer <clave>).' })
  @ApiQuery({ name: 'desde', required: false, description: 'Fecha inicial YYYY-MM-DD (UTC, incluida).' })
  @ApiQuery({ name: 'hasta', required: false, description: 'Fecha final YYYY-MM-DD (UTC, incluida).' })
  @ApiQuery({ name: 'formato', required: false, enum: ['csv', 'json'], description: 'csv (por defecto) o json.' })
  async conversaciones(
    @Res() res: Response,
    @Headers('x-api-key') apiKey?: string,
    @Headers('authorization') authorization?: string,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
    @Query('formato') formato?: string,
  ) {
    this.autorizar(apiKey, authorization);
    if (desde && !FECHA.test(desde)) throw new BadRequestException('desde debe tener la forma YYYY-MM-DD.');
    if (hasta && !FECHA.test(hasta)) throw new BadRequestException('hasta debe tener la forma YYYY-MM-DD.');
    const f = (formato ?? 'csv').toLowerCase();
    if (f !== 'csv' && f !== 'json') throw new BadRequestException("formato debe ser 'csv' o 'json'.");

    const filtros: Prisma.Sql[] = [];
    if (desde) filtros.push(Prisma.sql`fecha_hora_texto >= ${desde}`);
    if (hasta) filtros.push(Prisma.sql`fecha_hora_texto < (${hasta}::date + 1)::text`);
    const where = filtros.length ? Prisma.sql`WHERE ${Prisma.join(filtros, ' AND ')}` : Prisma.empty;
    let filas: Record<string, string | null>[];
    try {
      filas = await this.cliente().$queryRaw<Record<string, string | null>[]>(
        Prisma.sql`SELECT * FROM reportes.conversaciones_paula ${where} ORDER BY fecha_hora LIMIT ${MAX_FILAS}`,
      );
    } catch (e) {
      this.log.error(`Reporte Paula: ${(e as Error)?.message?.slice(0, 200)}`);
      throw new ServiceUnavailableException('No se pudo leer el reporte de Paula.');
    }
    res.setHeader('Cache-Control', 'no-store');
    if (f === 'json') { res.json({ columnas: COLUMNAS, total: filas.length, data: filas }); return; }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="conversaciones_paula.csv"');
    res.send('\uFEFF' + aCsv(filas));
  }
}
