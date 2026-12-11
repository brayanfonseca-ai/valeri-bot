import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

/** Ancho del consecutivo por prefijo. Los eventos (auditoria) crecen mas rapido que los catalogos. */
const WIDTH: Record<string, number> = { AUD: 6, DEC: 6, MSG: 6 };

type Db = PrismaService | Prisma.TransactionClient;

/**
 * Emite refs legibles unicas (EMP-0001, AGT-0001...) desde una secuencia de PostgreSQL por entidad.
 * Atomico: UPSERT con incremento en una sola sentencia. Si se llama dentro de una transaccion
 * (parametro db), el incremento se revierte junto con ella: no quedan huecos por fallos.
 */
@Injectable()
export class RefSequenceService {
  constructor(private readonly prisma: PrismaService) {}

  async next(prefix: string, db: Db = this.prisma): Promise<string> {
    const rows = await db.$queryRaw<{ value: number }[]>`
      INSERT INTO ref_counters (prefix, value) VALUES (${prefix}, 1)
      ON CONFLICT (prefix) DO UPDATE SET value = ref_counters.value + 1
      RETURNING value;
    `;
    const width = WIDTH[prefix] ?? 4;
    return `${prefix}-${String(rows[0].value).padStart(width, '0')}`;
  }
}
