import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { UsersService } from './users.service';
import { CreateUserDto, LoginDto, SetPasswordDto, UpdateUserDto, UpdateUserStatusDto } from './dto/user.dto';

/**
 * CRUD administrativo de usuarios + login de DEMOSTRACION. PENDIENTE (B02): sesion real
 * (cookie HttpOnly + CSRF) y permisos users.manage / users.delete; hoy el actor y el
 * usuario autenticado se identifican por header, NUNCA un mecanismo de seguridad real.
 */
@Controller('admin/users')
export class UsersController {
  constructor(private readonly service: UsersService) {}

  @Get()
  list() {
    return this.service.list().then((data) => ({ data }));
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(id).then((data) => ({ data }));
  }

  @Post()
  create(@Body() dto: CreateUserDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.create(dto, actorRef).then((data) => ({ data }));
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @Headers('x-actor-ref') actorRef = 'desconocido',
    @Headers('x-actor-id') actorUserId?: string,
  ) {
    return this.service.update(id, dto, actorRef, actorUserId).then((data) => ({ data }));
  }

  @Put(':id/password')
  setPassword(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetPasswordDto, @Headers('x-actor-ref') actorRef = 'desconocido') {
    return this.service.setPassword(id, dto.password, actorRef).then((data) => ({ data }));
  }

  @Patch(':id/status')
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserStatusDto,
    @Headers('x-actor-ref') actorRef = 'desconocido',
    @Headers('x-actor-id') actorUserId?: string,
  ) {
    return this.service.setStatus(id, dto.status, actorRef, actorUserId).then((data) => ({ data }));
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Headers('x-actor-ref') actorRef = 'desconocido', @Headers('x-actor-id') actorUserId?: string) {
    return this.service.remove(id, actorRef, actorUserId);
  }
}

/** Login separado de /admin/users para reflejar que no requiere sesion previa. */
@Controller('auth')
export class AuthController {
  constructor(private readonly service: UsersService) {}

  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.service.login(dto.email, dto.password).then((data) => ({ data }));
  }
}
