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
