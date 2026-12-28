import {
  BadRequestException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException,
  Param, ParseUUIDPipe, Post, Req, Res, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuditService } from '../../infrastructure/audit.service';
import { PrismaService } from '../../infrastructure/prisma.service';

/** Roles que pueden cambiar el logo de una empresa. */
const ROLES_EDITORES = ['SUPERADMIN', 'DELEGATED_ADMIN'];
const MIMES = ['image/png', 'image/jpeg', 'image/webp']; // sin SVG: puede llevar scripts
const MAX_BYTES = 2 * 1024 * 1024;

interface LogoMeta { mime: string; updatedAt: string; updatedBy: string }
interface Archivo { buffer: Buffer; mimetype: string; size: number }

/**
 * Logo de cada empresa (tarjeta y ficha de Empresas). Mismo esquema que las portadas de agentes:
 * archivo en UPLOADS_DIR/companies (volumen persistente) + .json con tipo y fecha.
 * Leer: cualquier sesión del portal. Cambiar: usuario activo SUPERADMIN o DELEGATED_ADMIN (desde la sesión).
 */
@Controller('admin/company-logos')
export class CompanyLogosController {
  private readonly dir = resolve(process.env.UPLOADS_DIR?.trim() || resolve(process.cwd(), 'uploads'), 'companies');

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get()
  list() {
    const data: Record<string, { mime: string; updatedAt: string }> = {};
    if (existsSync(this.dir)) {
      for (const f of readdirSync(this.dir)) {
        if (!f.endsWith('.json')) continue;
        const id = f.slice(0, -5);
        const m = this.meta(id);
        if (m && existsSync(this.img(id))) data[id] = { mime: m.mime, updatedAt: m.updatedAt };
      }
    }
    return { data };
  }

  @Get(':companyId/image')
  image(@Param('companyId', ParseUUIDPipe) companyId: string, @Res({ passthrough: true }) res: Response) {
    const m = this.meta(companyId);
    if (!m || !existsSync(this.img(companyId))) throw new NotFoundException('La empresa no tiene logo.');
    res.setHeader('Content-Type', m.mime);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(readFileSync(this.img(companyId)));
  }

  @Post(':companyId')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: MAX_BYTES, files: 1 } }))
  async upload(@Param('companyId', ParseUUIDPipe) companyId: string, @UploadedFile() file: Archivo | undefined, @Req() req: Request & { sessionUser?: { id: string } }) {
    const actor = await this.editor(req.sessionUser?.id);
    const company = await this.company(companyId);
    if (!file) throw new BadRequestException('Adjunta una imagen (campo "image").');
    if (!MIMES.includes(file.mimetype) || !this.firmaValida(file.buffer, file.mimetype)) {
      throw new BadRequestException('Formato no permitido. Usa PNG, JPG o WebP.');
    }
    const before = this.meta(companyId);
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.img(companyId), file.buffer);
    const meta: LogoMeta = { mime: file.mimetype, updatedAt: new Date().toISOString(), updatedBy: actor.ref };
    writeFileSync(this.metaPath(companyId), JSON.stringify(meta));
    await this.audit.record({ actorRef: actor.ref, eventType: 'COMPANY_LOGO_UPDATED', resourceRef: company.ref, companyId, before, after: { ...meta, bytes: file.size } });
    return { data: { mime: meta.mime, updatedAt: meta.updatedAt } };
  }

  @Delete(':companyId')
  async remove(@Param('companyId', ParseUUIDPipe) companyId: string, @Req() req: Request & { sessionUser?: { id: string } }) {
    const actor = await this.editor(req.sessionUser?.id);
    const company = await this.company(companyId);
    const before = this.meta(companyId);
    rmSync(this.img(companyId), { force: true });
    rmSync(this.metaPath(companyId), { force: true });
    await this.audit.record({ actorRef: actor.ref, eventType: 'COMPANY_LOGO_REMOVED', resourceRef: company.ref, companyId, before });
    return { data: { removed: !!before } };
  }

  private img(id: string) { return resolve(this.dir, `${id}.img`); }
  private metaPath(id: string) { return resolve(this.dir, `${id}.json`); }
  private meta(id: string): LogoMeta | null {
    try { return JSON.parse(readFileSync(this.metaPath(id), 'utf8')) as LogoMeta; } catch { return null; }
  }

  private async company(id: string) {
    const c = await this.prisma.company.findUnique({ where: { id }, select: { id: true, ref: true } });
    if (!c) throw new NotFoundException('La empresa no existe.');
    return c;
  }

  private async editor(userId?: string) {
    const u = userId ? await this.prisma.user.findUnique({ where: { id: userId }, include: { portalRole: true } }) : null;
    if (!u || u.status !== 'ACTIVE') throw new ForbiddenException('Inicia sesión con un usuario activo del portal.');
    if (!ROLES_EDITORES.includes(u.portalRole?.code ?? '')) {
      throw new ForbiddenException('Solo el Superadministrador o un Administrador delegado pueden cambiar el logo de la empresa.');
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
