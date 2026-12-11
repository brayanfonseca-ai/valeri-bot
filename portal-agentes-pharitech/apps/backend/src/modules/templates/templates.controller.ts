import {
  Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { Archivo, REGLAS, TemplatesService } from './templates.service';

class CreateTemplateDto {
  @IsString() @IsNotEmpty() @MaxLength(60) title!: string;
  @IsIn(['MARKETING', 'UTILITY']) category!: 'MARKETING' | 'UTILITY';
  @IsString() @IsNotEmpty() @MaxLength(1024) bodyText!: string;
  @IsOptional() @IsString() @MaxLength(60) footerText?: string;
}
class UpdateTemplateDto {
  @IsOptional() @IsString() @MaxLength(60) title?: string;
  @IsOptional() @IsIn(['MARKETING', 'UTILITY']) category?: 'MARKETING' | 'UTILITY';
  @IsOptional() @IsString() @MaxLength(1024) bodyText?: string;
  @IsOptional() @IsString() @MaxLength(60) footerText?: string;
  @IsOptional() @IsIn(['true', 'false']) removeImage?: string;
}
class TestDto {
  @IsString() @IsNotEmpty() @MaxLength(60) name!: string;
  @IsString() @IsNotEmpty() @MaxLength(20) phone!: string;
}
class Destino {
  @IsOptional() @IsString() @MaxLength(60) name?: string;
  @IsString() @IsNotEmpty() @MaxLength(20) phone!: string;
}
class MassSendDto {
  @IsArray() @ArrayMaxSize(REGLAS.maxDestinosPorEnvio) @ValidateNested({ each: true }) @Type(() => Destino) recipients!: Destino[];
}

const imagen = FileInterceptor('image', { limits: { fileSize: REGLAS.imagenMaxBytes, files: 1 } });
const excel = FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

/**
 * Plantillas de WhatsApp por agente (habilidad "crear_plantilla"). Exige el permiso templates.manage
 * (X-Actor-Id). PENDIENTE (B02): sesión real; hoy el actor llega por cabecera.
 */
@Controller('admin/templates')
export class TemplatesController {
  constructor(private readonly service: TemplatesService) {}

  @Get()
  async list(@Query('agent') agent: string, @Headers('x-actor-id') actorId?: string) {
    const actor = await this.service.actor(actorId);
    return this.service.list(agent || 'valeri', actor);
  }

  @Post()
  @UseInterceptors(imagen)
  async create(@Query('agent') agent: string, @Body() dto: CreateTemplateDto, @UploadedFile() file: Archivo | undefined, @Headers('x-actor-id') actorId?: string) {
    const actor = await this.service.actor(actorId);
    return { data: await this.service.create(agent || 'valeri', dto, file, actor) };
  }

  @Post('recipients/validate')
  @HttpCode(200)
  @UseInterceptors(excel)
  async validate(@UploadedFile() file: Archivo | undefined, @Headers('x-actor-id') actorId?: string) {
    await this.service.actor(actorId);
    return { data: await this.service.validateRecipients(file) };
  }

  @Get('batches/:batchId')
  async batch(@Param('batchId', ParseUUIDPipe) batchId: string, @Headers('x-actor-id') actorId?: string) {
    await this.service.actor(actorId);
    return { data: await this.service.batch(batchId) };
  }

  @Patch(':id')
  @UseInterceptors(imagen)
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTemplateDto, @UploadedFile() file: Archivo | undefined, @Headers('x-actor-id') actorId?: string) {
    const actor = await this.service.actor(actorId);
    return { data: await this.service.update(id, dto, file, actor) };
  }

  @Post(':id/sync')
  @HttpCode(200)
  async sync(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') actorId?: string) {
    await this.service.actor(actorId);
    return { data: await this.service.sync(id) };
  }

  @Post(':id/test')
  @HttpCode(200)
  async test(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TestDto, @Headers('x-actor-id') actorId?: string) {
    const actor = await this.service.actor(actorId);
    return { data: await this.service.test(id, dto, actor) };
  }

  @Post(':id/send')
  @HttpCode(202)
  async send(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MassSendDto, @Headers('x-actor-id') actorId?: string) {
    const actor = await this.service.actor(actorId);
    return { data: await this.service.massSend(id, dto.recipients, actor) };
  }

  @Get(':id/sends')
  async sends(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') actorId?: string) {
    await this.service.actor(actorId);
    return { data: await this.service.sends(id) };
  }

  @Post(':id/archive')
  @HttpCode(200)
  async archive(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') actorId?: string) {
    const actor = await this.service.actor(actorId);
    return { data: await this.service.archive(id, actor) };
  }

  /** Imagen del encabezado (vista previa). Público dentro de la red: no contiene datos personales. */
  @Get(':id/image')
  async image(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const img = await this.service.image(id);
    res.setHeader('Content-Type', img.mime);
    res.setHeader('Cache-Control', 'private, max-age=300');
    return new StreamableFile(img.buffer);
  }
}
