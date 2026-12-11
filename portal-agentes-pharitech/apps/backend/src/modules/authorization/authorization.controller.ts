import { Body, Controller, Post } from '@nestjs/common';
import { IsNotEmpty, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { AuthorizationEngine } from './authorization.engine';

class ResourceDto {
  @IsString() @IsNotEmpty() type!: string;
  @IsString() @IsNotEmpty() id!: string;
}

class EvaluateDto {
  @IsString() @IsNotEmpty() agentCode!: string;
  @IsString() @IsNotEmpty() skillCode!: string;
  @ValidateNested() @Type(() => ResourceDto) resource!: ResourceDto;
}

/**
 * ESQUELETO del runtime (docs/api.yaml). Aun no hay autenticacion de servicio ni contexto
 * de usuario verificado (decision pendiente con el autenticador de bots), asi que no se
 * puede resolver empresa/rol: responde DENY por defecto. No se acepta empresa del body.
 */
@Controller('runtime/authorization')
export class AuthorizationController {
  constructor(private readonly engine: AuthorizationEngine) {}

  @Post('evaluate')
  evaluate(@Body() _dto: EvaluateDto) {
    return { data: this.engine.denyUnresolved() };
  }
}
