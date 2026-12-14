# Despliegue en producción (AWS EC2)

Servidor: `ubuntu@18.188.106.193` (t2.medium, Ubuntu 24.04), compartido con **Protheo** (`/opt/protheo`, puerto 80).
Este proyecto vive en `/opt/pharitech` con su propio proyecto de Docker Compose (`pharitech`): red, volúmenes y
contenedores separados. No usa el puerto 80 ni el 5432.

| Servicio | Contenedor | Qué hace |
|---|---|---|
| db | pharitech-db | Postgres 17: bases `gobierno_agentes` (portal) y `valeri_bot` (Valeri) |
| backend | pharitech-backend | API del portal (NestJS) |
| valeri | pharitech-valeri | Bot de WhatsApp |
| web | pharitech-web | Caddy: HTTPS en el 443, portal (Angular) y proxy |

URL: `https://<DOMINIO>` (hoy `18-188-106-193.sslip.io`, que siempre apunta a la IP del servidor).

- `https://<DOMINIO>/webhook`: webhook de Meta (público).
- `https://<DOMINIO>/`: portal. Solo desde `PORTAL_IPS` (la API todavía no exige sesión; ver B02).

## Paula

Bot de WhatsApp (BuilderBot + Meta Cloud API) en su propio contenedor. **No toca a Valeri** (otro servicio, otra base, otro `.env`).

| Servicio | Contenedor | Detalle |
|---|---|---|
| paula | pharitech-paula | Puerto interno 3020, `mem_limit` 384m, logs en el volumen `paula_logs` (`/app/logs`), código en `/opt/pharitech/paula-bot` |
| (base) | pharitech-db | Base `paula_bot` (dueño `pharitech`). El backend la lee con `PAULA_DATABASE_URL` |

Rutas en Caddy:
- `https://<DOMINIO>/paula/webhook` → `paula:3020/webhook`. **Público** (GET de verificación y POST de eventos, con query string). Es la única ruta pública de Paula.
- `https://<DOMINIO>/paula/health` → `paula:3020/health`. Solo desde `PORTAL_IPS`.
- El resto del bot (`/v1/*`, etc.) no se expone. El portal habla con Paula por la base de datos y con el bot por la red interna.
- `/webhook` y `/health` siguen siendo de Valeri, sin cambios.

Webhook para Meta: `https://18-188-106-193.sslip.io/paula/webhook`, con el `META_VERIFY_TOKEN` de `deploy/.env.paula`.

Secretos: `deploy/.env.paula` (chmod 600, fuera de git). Plantilla: `deploy-secrets/.env.paula.example` en la máquina del operador.

Despliegue (desde la máquina del operador): `desplegar-paula.ps1` (sube portal + Paula, crea la base si falta, `prisma db push`, levanta `paula backend web` con `--no-deps`, ejecuta la integración JAN y comprueba que Valeri no se reinició). Registro en `desplegar-paula.txt`. Apuntar el webhook en Meta es un paso aparte: `paula-meta-apuntar-prod.ps1 -Aplicar`.

Cuidado: `desplegar-full.ps1` borra todo `/opt/pharitech` salvo `deploy`; debe conservar también `paula-bot` (`! -name paula-bot`) o se perderá el código de Paula.

Base en un servidor ya en marcha: `initdb/02-paula.sql` solo corre con el volumen vacío. Aquí se crea con
`docker exec pharitech-db psql -U pharitech -d postgres -c "CREATE DATABASE paula_bot OWNER pharitech"` (lo hace el script si falta).

Integración JAN (permisos `conversations.operate/assign` y habilidades de Paula; idempotente). La imagen del backend trae `database/` pero no `tsx`:
```bash
docker compose -p pharitech -f docker-compose.prod.yml exec -T -e npm_config_cache=/tmp/npm-cache backend npx --yes tsx database/prisma/add-paula-integration.ts
```

Cambiar al número real de Paula:
1. Editar `META_NUMBER_ID`, `META_JWT_TOKEN` (y `META_VERIFY_TOKEN` si cambia) en `deploy-secrets\.env.paula`.
2. Ejecutar `desplegar-paula.ps1` (copia el archivo y recrea `paula`).
3. Ejecutar `paula-meta-apuntar-prod.ps1 -NumeroId <id> -WabaId <id> -Aplicar` (los ids nuevos se pasan por parámetro; el script aborta si no coinciden con el archivo).

Memoria (límites): db 512m + backend 512m + valeri 512m + web 256m + paula 384m = 2176m de 3,8 GB, compartidos con Protheo, el sistema y Docker. Vigilar con `free -m` y `docker stats --no-stream`; las construcciones de imagen (npm ci, Angular, rollup) son el pico.

## Secretos (fuera de git, chmod 600)

- `deploy/.env`: `POSTGRES_PASSWORD`, `DOMINIO`, `PORTAL_IPS` (separadas por espacio).
- `deploy/.env.portal`: variables del backend (API del autenticador, `AGENT_WA_*` de plantillas…).
- `deploy/.env.valeri`: variables de Valeri (Meta, OTP, ETL, QUEOS, AWS…). Sin `DATABASE_URL` (la pone el compose).

## Comandos

```bash
cd /opt/pharitech/deploy
docker compose -p pharitech -f docker-compose.prod.yml up -d --build   # desplegar / actualizar
docker compose -p pharitech -f docker-compose.prod.yml ps              # estado
docker compose -p pharitech -f docker-compose.prod.yml logs -f valeri  # logs de Valeri
```

Todos los servicios tienen `restart: unless-stopped`: vuelven solos si se caen o si se reinicia la máquina.
Respaldo de la base: `docker exec pharitech-db pg_dump -U pharitech -Fc gobierno_agentes > portal.dump`.
