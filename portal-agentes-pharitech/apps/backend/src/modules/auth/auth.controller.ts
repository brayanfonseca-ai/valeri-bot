import { Body, Controller, Get, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { LoginDto } from '../users/dto/user.dto';
import { AuthService } from './auth.service';
import { Public } from './public.decorator';

@Controller('auth')
export class AuthController {
  constructor(private readonly service: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.service.login(dto.email, dto.password, req.ip ?? 'desconocida').then((data) => ({ data }));
  }

  /** Usuario del token (el guard ya puso su id en x-actor-id). */
  @Get('me')
  me(@Headers('x-actor-id') actorId: string) {
    return this.service.me(actorId).then((data) => ({ data }));
  }

  /** Sin estado: el cliente descarta el token. */
  @Post('logout')
  @HttpCode(200)
  logout() {
    return { data: { ok: true } };
  }
}
