import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, NotFoundException,
  Param, ParseUUIDPipe, Patch, Post, Res, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsIn, IsOptional } from 'class-validator';
import type { Response } from 'express';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';

/** Roles que pueden cambiar la imagen de un agente en el Catálogo. */
const ROLES_EDITORES = ['SUPERADMIN', 'DELEGATED_ADMIN'];
const MIMES = ['image/png', 'image/jpeg', 'image/webp']; // sin SVG: puede llevar scripts
const MAX_BYTES = 2 * 1024 * 1024;
const FITS = ['cover', 'contain'] as const;
const POSITIONS = ['top', 'center', 'bottom'] as const;

type Fit = (typeof FITS)[number];
type Position = (typeof POSITIONS)[number];
interface CoverMeta { mime: string; fit: Fit; position: Position; updatedAt: string; updatedBy: string }

class CoverAdjustDto {
  @IsOptional() @IsIn(FITS as unknown as string[]) fit?: Fit;
  @IsOptional() @IsIn(POSITIONS as unknown as string[]) position?: Position;
}

interface Archivo { buffer: Buffer; mimetype: string; size: number; originalname?: string }

/**
 * Imagen de portada de cada agente (tarjeta del Catálogo). El archivo vive en UPLOADS_DIR/agents
 * (volumen persistente) con un .json de ajuste (rellenar/ajustar y posición). Leer es abierto
 * dentro del portal; cambiar exige un usuario activo Superadministrador o Administrador delegado
 * (X-Actor-Id). PENDIENTE (B02): sesión real; hoy el actor llega por cabecera.
 */
@Controller('admin/agent-covers')
export class AgentCoversController {
  private readonly dir = resolve(process.env.UPLOADS_DIR?.trim() || resolve(process.cwd(), 'uploads'), 'agents');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Ajustes de todas las portadas: { [agentId]: { fit, position, updatedAt } }. */
  @Get()
  list() {
    const data: Record<string, Omit<CoverMeta, 'updatedBy'>> = {};
    if (existsSync(this.dir)) {
      for (const f of readdirSync(this.dir)) {
        if (!f.endsWith('.json')) continue;
        const id = f.slice(0, -5);
        const m = this.meta(id);
        if (m && existsSync(this.img(id))) data[id] = { mime: m.mime, fit: m.fit, position: m.position, updatedAt: m.updatedAt };
      }
    }
    return { data };
  }

  @Get(':agentId/image')
  image(@Param('agentId', ParseUUIDPipe) agentId: string, @Res({ passthrough: true }) res: Response) {
    const m = this.meta(agentId);
    if (!m || !existsSync(this.img(agentId))) throw new NotFoundException('El agente no tiene imagen.');
    res.setHeader('Content-Type', m.mime);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(readFileSync(this.img(agentId)));
  }

  @Post(':agentId')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: MAX_BYTES, files: 1 } }))
  async upload(
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @UploadedFile() file: Archivo | undefined,
    @Body() dto: CoverAdjustDto,
    @Headers('x-actor-id') actorId?: string,
  ) {
    const actor = await this.editor(actorId);
    const agent = await this.agent(agentId);
    if (!file) throw new BadRequestException('Adjunta una imagen (campo "image").');
    if (!MIMES.includes(file.mimetype) || !this.firmaValida(file.buffer, file.mimetype)) {
      throw new BadRequestException('Formato no permitido. Usa PNG, JPG o WebP.');
    }
    const before = this.meta(agentId);
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.img(agentId), file.buffer);
    const meta: CoverMeta = {
      mime: file.mimetype, fit: dto.fit ?? before?.fit ?? 'cover', position: dto.position ?? before?.position ?? 'center',
      updatedAt: new Date().toISOString(), updatedBy: actor.ref,
    };
    writeFileSync(this.metaPath(agentId), JSON.stringify(meta));
    await this.audit.record({ actorRef: actor.ref, eventType: 'AGENT_COVER_UPDATED', resourceRef: agent.ref, agentId, before, after: { ...meta, bytes: file.size } });
    return { data: meta };
  }

  @Patch(':agentId')
  async adjust(@Param('agentId', ParseUUIDPipe) agentId: string, @Body() dto: CoverAdjustDto, @Headers('x-actor-id') actorId?: string) {
    const actor = await this.editor(actorId);
    const agent = await this.agent(agentId);
    const before = this.meta(agentId);
    if (!before) throw new NotFoundException('El agente no tiene imagen.');
    const meta: CoverMeta = { ...before, fit: dto.fit ?? before.fit, position: dto.position ?? before.position, updatedAt: new Date().toISOString(), updatedBy: actor.ref };
    writeFileSync(this.metaPath(agentId), JSON.stringify(meta));
    await this.audit.record({ actorRef: actor.ref, eventType: 'AGENT_COVER_ADJUSTED', resourceRef: agent.ref, agentId, before, after: meta });
    return { data: meta };
  }

  @Delete(':agentId')
  async remove(@Param('agentId', ParseUUIDPipe) agentId: string, @Headers('x-actor-id') actorId?: string) {
    const actor = await this.editor(actorId);
    const agent = await this.agent(agentId);
    const before = this.meta(agentId);
    rmSync(this.img(agentId), { force: true });
    rmSync(this.metaPath(agentId), { force: true });
    await this.audit.record({ actorRef: actor.ref, eventType: 'AGENT_COVER_REMOVED', resourceRef: agent.ref, agentId, before });
    return { data: { removed: !!before } };
  }

  // ---------- apoyo ----------
  private img(id: string) { return resolve(this.dir, `${id}.img`); }
  private metaPath(id: string) { return resolve(this.dir, `${id}.json`); }
  private meta(id: string): CoverMeta | null {
    try { return JSON.parse(readFileSync(this.metaPath(id), 'utf8')) as CoverMeta; } catch { return null; }
  }

  private async agent(id: string) {
    const a = await this.prisma.agent.findUnique({ where: { id }, select: { id: true, ref: true } });
    if (!a) throw new NotFoundException('El agente no existe.');
    return a;
  }

  /** Usuario activo con rol Superadministrador o Administrador delegado. */
  private async editor(actorId?: string) {
    const u = actorId && /^[0-9a-f-]{36}$/i.test(actorId)
      ? await this.prisma.user.findUnique({ where: { id: actorId }, include: { portalRole: true } })
      : null;
    if (!u || u.status !== 'ACTIVE') throw new ForbiddenException('Inicia sesión con un usuario activo del portal.');
    if (!ROLES_EDITORES.includes(u.portalRole?.code ?? '')) {
      throw new ForbiddenException('Solo el Superadministrador o un Administrador delegado pueden cambiar la imagen del agente.');
    }
    return { id: u.id, ref: u.ref };
  }

  /** Revisa la firma real del archivo (no basta con el tipo declarado). */
  private firmaValida(b: Buffer, mime: string) {
    if (mime === 'image/png') return b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    if (mime === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    if (mime === 'image/webp') return b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP';
    return false;
  }
}
