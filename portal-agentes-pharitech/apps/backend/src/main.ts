import 'reflect-metadata';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as yaml from 'js-yaml';
import { AppModule } from './app.module';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { validationExceptionFactory } from './common/validation-es';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Detrás de un único proxy (Caddy): req.ip es la IP real del cliente (límite de intentos de login por IP).
  app.set('trust proxy', 1);
  // Lotes de ingesta (hasta 200 eventos con traza de ~50 KB): el limite por defecto de Express (100 KB) no alcanza.
  app.useBodyParser('json', {
    limit: '2mb',
    // Cuerpo crudo SOLO para el webhook del canal WhatsApp (firma X-Hub-Signature-256 de Meta).
    verify: (req: { url?: string; rawBody?: Buffer }, _res: unknown, buf: Buffer) => {
      if (req.url?.startsWith('/api/v1/canal/whatsapp/')) req.rawBody = Buffer.from(buf);
    },
  });
  app.setGlobalPrefix('api/v1');
  // CORS abierto SOLO para desarrollo local (demo). Pendiente (B02): restringir a origenes aprobados.
  app.enableCors({ origin: true, credentials: true });
  app.useGlobalPipes(
    // Mensajes de validacion en español para todos los DTOs (QA H-027).
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, exceptionFactory: validationExceptionFactory }),
  );
  // Errores de Prisma (UNIQUE, llaves foraneas, no encontrado) -> 409/404 con requestId, no 500.
  app.useGlobalFilters(new PrismaExceptionFilter());
  // SIGTERM de Docker: Nest llama onModuleDestroy y Prisma cierra sus conexiones limpiamente.
  app.enableShutdownHooks();

  // Swagger interactivo: contrato escrito a mano en docs/api/openapi.yaml (fuente de verdad, revisable
  // en git). Se publica en /api/docs y el JSON en /api/docs-json. OPENAPI_PATH permite otra ruta (Docker).
  montarSwagger(app);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  new Logger('Bootstrap').log(`API escuchando en :${port}/api/v1 · Swagger en :${port}/api/docs`);
}
function montarSwagger(app: INestApplication) {
  const log = new Logger('Swagger');
  const candidatos = [
    process.env.OPENAPI_PATH,
    resolve(__dirname, '../../../docs/api/openapi.yaml'), // apps/backend/dist -> raíz del proyecto
    resolve(process.cwd(), 'docs/api/openapi.yaml'),
    resolve(process.cwd(), '../../docs/api/openapi.yaml'),
  ].filter((p): p is string => !!p);
  const ruta = candidatos.find((p) => existsSync(p));
  if (!ruta) {
    log.warn('No se encontró docs/api/openapi.yaml: Swagger no se publica.');
    return;
  }
  try {
    const documento = yaml.load(readFileSync(ruta, 'utf8')) as OpenAPIObject;
    SwaggerModule.setup('api/docs', app, documento, {
      jsonDocumentUrl: 'api/docs-json',
      yamlDocumentUrl: 'api/docs-yaml',
      customSiteTitle: 'API · Nébula · Central de agentes',
      swaggerOptions: { docExpansion: 'none', filter: true, persistAuthorization: true, tryItOutEnabled: true },
    });
    log.log(`Contrato cargado desde ${ruta}`);
  } catch (error) {
    log.error(`No se pudo cargar el contrato OpenAPI: ${(error as Error).message}`);
  }
}

bootstrap();
