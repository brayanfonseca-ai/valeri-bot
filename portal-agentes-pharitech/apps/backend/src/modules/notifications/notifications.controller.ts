import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, UnauthorizedException } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { NOTIF_NIVELES, NOTIF_TIPOS, NotifNivel, NotifTipo, NotificationsService } from '../../infrastructure/notifications.service';

export class NotificationsQueryDto {
  @IsOptional() @Transform(({ value }) => value === true || value === 'true' || value === '1') @IsBoolean()
  soloNoLeidas?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limite?: number;
}

/** Aviso propio (solo para quien lo crea). Hoy: «Solicitud de asesor» de Paula/Valeri. */
export class CreateOwnNotificationDto {
  @IsIn(NOTIF_TIPOS)
  tipo!: NotifTipo;
  @IsOptional() @IsIn(NOTIF_NIVELES)
  nivel?: NotifNivel;
  @IsString() @IsNotEmpty() @MaxLength(200)
  titulo!: string;
  @IsOptional() @IsString() @MaxLength(1000)
  texto?: string;
  /** Ruta interna del portal (empieza por /). */
  @IsOptional() @IsString() @MaxLength(300) @Matches(/^\/(?!\/)/, { message: 'El enlace debe ser una ruta interna del portal (empieza por /).' })
  enlace?: string;
  @IsOptional() @IsString() @MaxLength(64)
  origenRef?: string;
  /** Deduplicacion: la misma clave para el mismo usuario no crea un segundo aviso. */
  @IsOptional() @IsString() @MaxLength(160)
  clave?: string;
}

/**
 * Notificaciones de la campana. Todo opera sobre el usuario de la SESION (x-actor-id lo pone el guard
 * a partir del token): nadie puede leer ni marcar las de otro.
 */
@Controller('admin/notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  async list(@Query() q: NotificationsQueryDto, @Headers('x-actor-id') userId?: string) {
    const { items, noLeidas } = await this.service.list(me(userId), { soloNoLeidas: q.soloNoLeidas, limite: q.limite });
    return { data: items, meta: { noLeidas } };
  }

  @Post()
  @HttpCode(201)
  async create(@Body() dto: CreateOwnNotificationDto, @Headers('x-actor-id') userId?: string) {
    const data = await this.service.createOwn(me(userId), {
      tipo: dto.tipo, nivel: dto.nivel ?? 'info', titulo: dto.titulo, texto: dto.texto ?? '', enlace: dto.enlace, origenRef: dto.origenRef, clave: dto.clave,
    });
    return { data };
  }

  @Post('leer-todas')
  @HttpCode(200)
  readAll(@Headers('x-actor-id') userId?: string) {
    return this.service.markAllRead(me(userId)).then((data) => ({ data }));
  }

  @Post('descartar-todas')
  @HttpCode(200)
  dismissAll(@Headers('x-actor-id') userId?: string) {
    return this.service.dismissAll(me(userId)).then((data) => ({ data }));
  }

  @Post(':id/leer')
  @HttpCode(200)
  read(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') userId?: string) {
    return this.service.markRead(me(userId), id).then((data) => ({ data }));
  }

  @Post(':id/descartar')
  @HttpCode(200)
  dismiss(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-id') userId?: string) {
    return this.service.dismiss(me(userId), id).then((data) => ({ data }));
  }
}

function me(userId?: string): string {
  if (!userId) throw new UnauthorizedException('Debes iniciar sesión.');
  return userId;
}
