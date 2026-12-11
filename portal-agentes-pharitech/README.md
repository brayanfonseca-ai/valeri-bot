# PhariTech · Portal de gobierno de agentes (v0.1)

Monolito modular: **Angular** + **NestJS (Node/TypeScript)** + **Prisma/PostgreSQL** + **Nginx**.
Especificación origen: `../Paquete_Desarrollador_Gobierno_Agentes/entrega_desarrollador`.

## Catálogo actual
- Agentes: **Valeri** (gestión humana) y **Paula** (atención a conductores). Vial se retiró.
- Empresas: Transportes Vigía, Vilogic, Vigía Especial y Energik (`TVIGIA`, `VILOGIC`, `VESPECIAL`, `ENERGIK`, IDs provisionales).
- Simulaciones (mockups con datos ficticios): `/agentes/valeri` (tablero) y `/agentes/paula` (bandeja de conversaciones).
- Plan de acción: `../plan-portal-gobierno-agentes.xlsx` (formato de importación de Control PHARI, 4 fases, 12 tareas, 1–23 dic 2026, todo local con Docker).

## Identificadores únicos
Todo registro tiene dos identificadores (ver `apps/frontend/src/app/core/ids.ts`):
- `id`: UUID v4 inmutable. Es la clave primaria en PostgreSQL (`modelo.md`).
- `ref`: código legible, único y nunca reutilizado (columna `ref @unique` en `schema.prisma`).

| Prefijo | Entidad | Prefijo | Entidad |
|---|---|---|---|
| `USR-0001` | Usuario | `POL-0001` | Política de acceso |
| `EMP-0001` | Empresa | `AUD-000001` | Evento de auditoría (guarda también el ref del actor y del objeto) |
| `AGT-0001` | Agente | `DEC-000001` | Decisión del motor (`decisionId` de `docs/api.yaml`) |
| `HAB-0001` | Habilidad | `CNV-0001` / `MSG-000001` | Conversación / mensaje (simulación de Paula) |
| `ROL-0001` | Rol | `PER-0001` | Permiso |
| `SVC-0001` / `ASG-0001` | Cuenta de servicio / asignación (solo en BD por ahora) | | |

Las relaciones apuntan a identificadores, no a datos que cambian (por ejemplo, una política para una persona guarda el UUID del usuario, no su correo).
En la API, los `ref` nuevos saldrán de una secuencia de PostgreSQL por entidad.

## Qué hay hoy
- `apps/frontend`: login y shell con tema PhariTech, inicio con simulador de decisiones (datos ficticios).
- `apps/backend`: `/api/v1/system/health/{live,ready}`, `GET /portal/agents`, y `POST /runtime/authorization/evaluate` que **deniega por defecto** (aún sin autenticador). Incluye el motor determinista con el orden del diagrama de `design.md`.
- `database/prisma`: `schema.prisma` completo según `docs/modelo.md` y seed idempotente.
- `infrastructure`: Nginx, Dockerfile del backend y `docker-compose.yml`.

## Qué NO hay (pendiente de decisiones, ver `decisiones.md`)
IdP real del portal, autenticador de bots, sesiones/CSRF, CRUD administrativo, políticas, auditoría con cadena de hashes, CHECK/índices parciales SQL. El login es una **sesión de demostración**: no es seguridad.

## Marca
`apps/frontend/public/brand/`: faro (`pharitech-faro.png`, `pharitech-faro-mascara.png`) y logotipo blanco (`pharitech-logo-white.png`), copiados de los activos oficiales de `valeri-portal`. Paleta: azul marino de marca `#062a54` + dorado "luz del faro" `#f2b544`.

## Usuarios de prueba (solo local, datos ficticios)
| Correo | Contraseña | Resultado esperado |
|---|---|---|
| admin@pharitech.co | Faro#Admin26 | Superadministrador: ve y edita todo |
| laura.m@pharitech.co | Faro#Delegada26 | Admin delegado: gestiona accesos, matriz en solo lectura |
| andres.r@pharitech.co | Faro#Auditor26 | Auditor: solo lectura, ve auditoría |
| camila.d@pharitech.co | Faro#Dev26 | Desarrollador: agentes y auditoría |
| julian.t@pharitech.co | Faro#Consulta26 | Consultor: menú reducido |
| sergio.p@pharitech.co | Faro#Consulta26 | Suspendido → acceso denegado |
| diana.c@pharitech.co | Faro#Super26 | Pendiente → acceso denegado |
| empleado.bot@pharitech.co | Faro#Bot26 | Identidad de bot → no entra al portal (CA-01) |

Definidos en `apps/frontend/src/app/core/demo-users.ts`. En producción el login será OIDC corporativo y no habrá contraseñas en el portal.

## Demo en la red de la oficina (Docker, solo Nginx)
```powershell
npm run build -w @pharitech/frontend                 # compila en modo produccion
docker compose -f docker-compose.demo.yml up -d      # sirve en el puerto 8090
# Una sola vez, en PowerShell como Administrador (abre 8090 solo a la subred local):
powershell -ExecutionPolicy Bypass -File .\infrastructure\scripts\abrir-puerto-demo.ps1
```
URL para compañeros: `http://<IP-de-este-equipo>:8090` (hoy `http://192.168.0.101:8090`; la IP puede cambiar si cambias de red).
Detener: `docker compose -f docker-compose.demo.yml down`. Cerrar el puerto: el mismo script con `-Cerrar`.
Tras cambiar código: volver a compilar y recargar la página (no hace falta reiniciar el contenedor).
Cada navegador tiene sus propios datos de demostración: los cambios de una persona no los ven las demás.

## Arranque local
```powershell
copy .env.example .env
docker compose up -d postgres
npm install
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev:backend    # terminal 1 (puerto 3000)
npm run dev:frontend   # terminal 2 (http://localhost:4200)
```
Las versiones (Angular 20, NestJS 11, Prisma 6) son un punto de partida: confirmar en un ADR.
