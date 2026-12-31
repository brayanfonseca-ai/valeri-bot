import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { DesarrolloGuard } from '../desarrollo/desarrollo.guard';
import { ConexionesAccess, ConexionesAdminGuard } from './conexiones.access';
import { ConexionesService } from './conexiones.service';
import { CompartirConexionDto, CrearConexionDto, EditarConexionDto, EstadoConexionDto } from './dto/conexion.dto';

type Req_ = Request & { sessionUser?: { id: string; ref: string } };
const uid = (req: Req_) => req.sessionUser?.id ?? '';

/**
 * Módulo «Conexiones». Ver: DESARROLLO_EMAILS (DesarrolloGuard). Administrar: CONEXIONES_ADMIN_EMAILS (ConexionesAdminGuard).
 * El usuario sale del JWT (guard global). Las respuestas nunca incluyen secretos: solo `secretosConfigurados`.
 */
@Controller('admin/conexiones')
export class ConexionesController {
  constructor(private readonly service: ConexionesService, private readonly access: ConexionesAccess) {}

  @Get('acceso')
  async acceso(@Req() req: Req_) {
    return { data: await this.access.acceso(req.sessionUser?.id) };
  }

  // Rutas fijas antes de ':id'.
  @Get('usuarios-elegibles')
  @UseGuards(DesarrolloGuard, ConexionesAdminGuard)
  elegibles(@Req() req: Req_) {
    return this.service.usuariosElegibles(uid(req)).then((data) => ({ data }));
  }

  /** URL del webhook y token de verificación para pegarlos en Meta. Solo administradores de Conexiones; se audita. */
  @Get('webhook/:ref')
  @UseGuards(DesarrolloGuard, ConexionesAdminGuard)
  datosWebhook(@Param('ref') ref: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.datosWebhook(ref, actorRef).then((data) => ({ data }));
  }

  @Get()
  @UseGuards(DesarrolloGuard)
  listar(@Req() req: Req_) {
    return this.service.listar(uid(req)).then((data) => ({ data }));
  }

  @Post()
  @UseGuards(DesarrolloGuard, ConexionesAdminGuard)
  crear(@Body() dto: CrearConexionDto, @Req() req: Req_, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.crear(dto, uid(req), actorRef).then((data) => ({ data }));
  }

  @Get(':id')
  @UseGuards(DesarrolloGuard)
  obtener(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req_) {
    return this.service.obtener(id, uid(req)).then((data) => ({ data }));
  }

  @Patch(':id')
  @UseGuards(DesarrolloGuard, ConexionesAdminGuard)
  editar(@Param('id', ParseUUIDPipe) id: string, @Body() dto: EditarConexionDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.editar(id, dto, actorRef).then((data) => ({ data }));
  }

  @Patch(':id/estado')
  @UseGuards(DesarrolloGuard, ConexionesAdminGuard)
  estado(@Param('id', ParseUUIDPipe) id: string, @Body() dto: EstadoConexionDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.cambiarEstado(id, dto.estado, actorRef).then((data) => ({ data }));
  }

  @Get(':id/compartidos')
  @UseGuards(DesarrolloGuard, ConexionesAdminGuard)
  compartidos(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.compartidos(id).then((data) => ({ data }));
  }

  @Post(':id/compartidos')
  @UseGuards(DesarrolloGuard, ConexionesAdminGuard)
  compartir(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CompartirConexionDto, @Req() req: Req_, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.compartir(id, dto.userId, uid(req), actorRef).then((data) => ({ data }));
  }

  @Delete(':id/compartidos/:userId')
  @UseGuards(DesarrolloGuard, ConexionesAdminGuard)
  retirar(@Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.retirar(id, userId, actorRef).then((data) => ({ data }));
  }

  /** Hace que Meta envíe los mensajes de la cuenta de WhatsApp a esta conexión. Solo administradores; se audita. */
  @Post(':id/apuntar-webhook')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard, ConexionesAdminGuard)
  apuntarWebhook(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req_, @Headers('x-actor-ref') actorRef = 'desconocido') {
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim();
    return this.service.apuntarWebhook(id, `https://${host}`, actorRef).then((data) => ({ data }));
  }

  /** Deshace el último «Recibir mensajes aquí» (vuelve al destino anterior registrado en la auditoría). */
  @Post(':id/restaurar-webhook')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard, ConexionesAdminGuard)
  restaurarWebhook(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.restaurarWebhook(id, actorRef).then((data) => ({ data }));
  }

  /** Admin o usuario con quien está compartida. */
  @Post(':id/probar')
  @HttpCode(200)
  @UseGuards(DesarrolloGuard)
  probar(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req_, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.probar(id, uid(req), actorRef).then((data) => ({ data }));
  }
}
