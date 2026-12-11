# API del Portal de Gobierno de Agentes PhariTech

Documentación para desarrolladores e integradores del backend (NestJS 11 + Prisma 6 + PostgreSQL).
El contrato formal está en [`openapi.yaml`](./openapi.yaml) (OpenAPI 3.0.3).

## 1. Propósito

La API permite administrar el gobierno de los agentes (bots, agentes de IA y automatizaciones) de PhariTech:

- Empresas, agentes y habilidades, y su habilitación por empresa.
- Roles y permisos.
- Políticas de acceso ALLOW/DENY de un agente por empresa o por usuario, y evaluación del acceso efectivo.
- Consulta (solo lectura) de los usuarios autenticados por WhatsApp y de las conversaciones de cualquier agente.
- Un motor de autorización para los bots (hoy es un esqueleto que deniega por defecto).

Cada escritura genera un evento de auditoría dentro de la misma transacción.

## 2. Ver el Swagger interactivo

| Qué | URL (prevista) |
|---|---|
| Swagger UI, local | http://localhost:3000/api/docs |
| Contrato en JSON, local | http://localhost:3000/api/docs-json |
| Swagger UI desde la red | `http://<ip-del-servidor>:3000/api/docs` |
| Contrato en YAML, local | http://localhost:3000/api/docs-yaml |


El backend publica este mismo archivo (`docs/api/openapi.yaml`) con `SwaggerModule` al arrancar (ver
`apps/backend/src/main.ts`). Para usar otra ruta, por ejemplo dentro de Docker, define `OPENAPI_PATH`. En la pantalla
de Swagger, **Try it out** ejecuta las llamadas reales contra la base de datos: úsalo con cuidado en operaciones de
escritura. El archivo también se puede abrir en https://editor.swagger.io o importarlo en Postman o Insomnia.

## 3. URL base y prefijo

Todas las rutas cuelgan de `/api/v1` (prefijo global definido en `main.ts`).

| Entorno | URL base |
|---|---|
| Local | `http://localhost:3000/api/v1` |
| Red local | `http://<host>:3000/api/v1` |

El puerto sale de la variable `PORT` (3000 por defecto). El cuerpo de las peticiones es JSON (`Content-Type: application/json`).

## 4. Auditoría (cabecera `X-Actor-Ref`)

Las operaciones de escritura (POST, PATCH, PUT, DELETE) leen la cabecera opcional `X-Actor-Ref` con la referencia
de quien ejecuta la operación, por ejemplo `USR-0001`. Si falta, se registra `desconocido`.

El servidor genera siempre la cabecera de respuesta `X-Request-Id` (nunca acepta la del cliente) y la guarda en auditoría.
Para soporte, indique ese valor.

## 5. Formato de respuestas

La mayoría de las respuestas llevan el cuerpo dentro de `data`:

```json
{ "data": { "id": "5e6c2a90-1b7d-4c3f-8d44-2a9f0e7b6c11", "ref": "EMP-0001", "code": "PHARITECH", "name": "PhariTech", "status": "ACTIVE" } }
```

Los `DELETE` devuelven:

```json
{ "ok": true }
```

Excepciones que no siguen `{ "data": ... }` de forma simple:

| Ruta | Respuesta |
|---|---|
| `GET /system/health/live` | `{ "status": "ok" }` |
| `GET /system/health/ready` | `{ "status": "ready" }` (503 sin cuerpo útil si falla la base) |
| `GET /admin/whatsapp-users` | `{ "configured", "fetchedAt", "pages", "hidden", "data": [...] }` |
| `POST /admin/conversations/search` | `{ "data": [...], "sources": [...], "fetchedAt": "..." }` |

Los `POST` que crean recursos responden `201`, igual que `duplicate` y `runtime/authorization/evaluate`.
Las consultas `POST /admin/conversations/*` responden `200`.

## 6. Formato de errores

Formato estándar de NestJS:

```json
{ "statusCode": 400, "message": ["conversationId must be a UUID"], "error": "Bad Request" }
```

`message` es un texto o una lista de textos (validación de DTO). Ejemplo de regla de negocio:

```json
{ "statusCode": 404, "message": "No existe el agente \"juanito\".", "error": "Not Found" }
```

Los errores de base de datos (filtro `PrismaExceptionFilter`) añaden `code` y `requestId` y no llevan `error`:

```json
{ "statusCode": 409, "message": "Ya existe un registro con ese valor único.", "code": "P2002", "requestId": "6c1e5a52-8f0b-4d6e-9b53-1a2b3c4d5e6f" }
```

| Código Prisma | HTTP | Mensaje |
|---|---|---|
| P2002 | 409 | Ya existe un registro con ese valor único. |
| P2003 | 409 | El registro tiene dependencias: retíralas antes de continuar. |
| P2014 | 409 | La operación rompe una relación obligatoria. |
| P2025 | 404 | Registro no encontrado. |
| Otros | 500 | Error interno de base de datos. |

Validación global: `whitelist` + `forbidNonWhitelisted` + `transform`. Un campo que no está en el DTO produce 400.
Un identificador de ruta que no sea UUID también produce 400.

## 7. Códigos HTTP usados

| Código | Cuándo |
|---|---|
| 200 | Lectura, actualización y borrado correctos; consultas `POST /admin/conversations/*`. |
| 201 | `POST` que crea, duplica o evalúa runtime. |
| 400 | Cuerpo o parámetros inválidos, UUID mal formado, regla de negocio incumplida (por ejemplo, borrar algo con dependencias). |
| 404 | Recurso inexistente; agente inexistente o sin fuente de conversaciones. |
| 409 | Valor único repetido o dependencias en base de datos. |
| 500 | Error no controlado de base de datos. |
| 502 / 504 | `GET /admin/whatsapp-users`: el Autenticador OTP falla o no responde en 25 s. |
| 503 | `health/ready` sin base de datos. |

## 8. Conversaciones (transversal a todos los agentes)

Un solo endpoint para traer conversaciones de cualquier agente. El campo `agentId` acepta el UUID del agente, su
código (`valeri`, `paula`) o su referencia (`AGT-0002`):

| Cuerpo | Resultado |
|---|---|
| `{ "agentId": "valeri" }` | Solo las conversaciones de Valeri. |
| `{ "agentId": "paula" }` | Solo las de Paula. |
| `{ "agentId": "" }` o `{}` | Las de **todos** los agentes, de la más reciente a la más antigua. |

Cada conversación trae `agent` (id, ref, code, name). `sources` dice, por agente, si se consultó (`OK`), si aún no
tiene fuente conectada (`SIN_FUENTE`) o si falló (`ERROR`). Hoy solo Valeri tiene fuente (base `valeri_bot`); Paula
responde `SIN_FUENTE` hasta conectarla. Para sumar un agente nuevo se agrega su fuente en
`apps/backend/src/modules/conversations/conversations.controller.ts` (método `fuente`).

## 9. Resumen de endpoints (38 operaciones)

El "permiso de negocio" es el que el código cita en sus comentarios o el que se deduce por la acción. **Hoy ninguno se
aplica** (pendiente B02). `audit.read` está previsto, pero no existe todavía ninguna ruta de auditoría.

| Método | Ruta | Qué hace | Permiso de negocio relacionado |
|---|---|---|---|
| GET | `/system/health/live` | Comprueba que el proceso está vivo | — |
| GET | `/system/health/ready` | Comprueba la conexión a la base | — |
| GET | `/admin/companies` | Lista empresas | companies.manage |
| POST | `/admin/companies` | Crea empresa | companies.manage |
| GET | `/admin/companies/{id}` | Obtiene empresa | companies.manage |
| PATCH | `/admin/companies/{id}` | Edita nombre o estado | companies.manage |
| DELETE | `/admin/companies/{id}` | Elimina empresa (sin usuarios, agentes ni políticas) | companies.delete |
| GET | `/admin/agents` | Lista agentes con empresas y habilidades | agents.update |
| POST | `/admin/agents` | Crea agente | agents.create |
| GET | `/admin/agents/{id}` | Obtiene agente | agents.update |
| PATCH | `/admin/agents/{id}` | Edita agente (también suspende con `status`) | agents.update / agents.suspend |
| DELETE | `/admin/agents/{id}` | Elimina agente (sin dependencias) | agents.delete |
| PATCH | `/admin/agents/{id}/companies/{companyId}` | Habilita o retira el agente en una empresa | agents.update |
| GET | `/admin/skills` | Lista habilidades (filtro `agentId`) | skills.manage |
| POST | `/admin/skills` | Crea habilidad en borrador (`PENDING`) | skills.manage |
| GET | `/admin/skills/{id}` | Obtiene habilidad | skills.manage |
| DELETE | `/admin/skills/{id}` | Elimina habilidad (inactiva y sin vínculos) | skills.delete |
| PATCH | `/admin/skills/{id}/status` | Cambia el estado de la habilidad | skills.manage |
| PATCH | `/admin/skills/{id}/company` | Habilita o deshabilita la habilidad en una empresa | skills.manage |
| PATCH | `/admin/skills/{id}/grant` | Concede o retira la habilidad a un rol de bot | skills.manage |
| GET | `/admin/roles` | Lista roles con permisos | roles.manage |
| POST | `/admin/roles` | Crea rol | roles.manage |
| GET | `/admin/roles/{id}` | Obtiene rol | roles.manage |
| PATCH | `/admin/roles/{id}` | Edita nombre o estado (SUPERADMIN protegido) | roles.manage |
| DELETE | `/admin/roles/{id}` | Elimina rol personalizado | roles.delete |
| POST | `/admin/roles/{id}/duplicate` | Duplica un rol con sus permisos | roles.manage |
| PATCH | `/admin/roles/{id}/permissions` | Reemplaza los permisos del rol | roles.manage |
| GET | `/admin/permissions` | Catálogo de permisos (solo lectura) | roles.manage |
| GET | `/admin/access-policies` | Lista políticas de acceso | policies.manage |
| POST | `/admin/access-policies` | Crea política ALLOW/DENY | policies.manage |
| GET | `/admin/access-policies/evaluate` | Evalúa el acceso de un usuario a un agente (`userId`, `agentId`) | policies.manage |
| PATCH | `/admin/access-policies/{id}/toggle` | Suspende o reactiva la política | policies.manage |
| DELETE | `/admin/access-policies/{id}` | Elimina la política | policies.delete |
| POST | `/runtime/authorization/evaluate` | Motor de autorización de bots (hoy siempre deniega: `CONTEXT_UNRESOLVED`) | — |
| GET | `/admin/whatsapp-users` | Usuarios autenticados por WhatsApp, enmascarados | — |
| POST | `/admin/conversations/search` | Conversaciones de un agente (`agentId`) o de todos (`agentId` vacío) | — |
| POST | `/admin/conversations/messages` | Mensajes de una conversación (`agentId` + `conversationId`) | — |
| GET | `/portal/agents` | Catálogo de agentes para el portal (agents.read previsto) | — |

Todas las rutas anteriores van bajo `/api/v1`.

## 10. Ejemplos con curl

Variables usadas en los ejemplos:

```bash
BASE=http://localhost:3000/api/v1
ACTOR_REF=USR-0001
```

### Conversaciones de Valeri, de Paula o de todos

```bash
# Solo Valeri
curl -s -X POST "$BASE/admin/conversations/search" -H "Content-Type: application/json" -d '{"agentId":"valeri"}'
# Solo Paula
curl -s -X POST "$BASE/admin/conversations/search" -H "Content-Type: application/json" -d '{"agentId":"paula"}'
# Todos los agentes (campo vacío)
curl -s -X POST "$BASE/admin/conversations/search" -H "Content-Type: application/json" -d '{"agentId":""}'
```

### Mensajes de una conversación

```bash
curl -s -X POST "$BASE/admin/conversations/messages" -H "Content-Type: application/json" \
  -d '{"agentId":"valeri","conversationId":"4b3a2c1d-0e9f-4a8b-9c7d-6e5f4a3b2c1d"}'
```

### Crear una política de acceso

```bash
curl -s -X POST "$BASE/admin/access-policies" \
  -H "Content-Type: application/json" -H "X-Actor-Ref: $ACTOR_REF" \
  -d '{"agentId":"c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f","effect":"ALLOW","subjectType":"COMPANY","companyId":"5e6c2a90-1b7d-4c3f-8d44-2a9f0e7b6c11","validUntil":"2025-12-31","reason":"Piloto con la empresa"}'
```

Con `subjectType: "USER"` se envía `userId` en lugar de `companyId`. `validUntil` es opcional y no puede estar en el pasado.

### Evaluar el acceso de un usuario a un agente

```bash
curl -s "$BASE/admin/access-policies/evaluate?userId=3f1a7c0e-5d3b-4f6e-9a21-0c8b1e2d4a55&agentId=c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f"
```

Respuesta: `{ "data": { "allowed": true, "code": "ALLOW", "reason": "...", "origin": "POL-0001 · ...", "steps": [ ... ] } }`.
Un usuario o agente inexistente no da 404: da `allowed: false` con `USER_UNKNOWN` o `AGENT_UNKNOWN`.

### Evaluar autorización de runtime (esqueleto)

```bash
curl -s -X POST "$BASE/runtime/authorization/evaluate" \
  -H "Content-Type: application/json" \
  -d '{"agentCode":"valeri","skillCode":"reportar_novedad","resource":{"type":"novedad","id":"NOV-123"}}'
```

Hoy siempre responde `allowed: false` y `reasonCode: "CONTEXT_UNRESOLVED"`.

## 11. Enmascaramiento de datos personales

Los datos personales se enmascaran en el servidor antes de responder; el valor completo nunca llega al navegador.

### `GET /admin/whatsapp-users`

El backend actúa de proxy del Autenticador OTP (variables `WA_USERS_API_URL`, `WA_USERS_API_TOKEN`,
`WA_USERS_API_CURSOR_PARAM`, `WA_USERS_API_LIMIT_PARAM`). El token administrativo nunca sale del servidor.

- **Enmascarados**: `cedula`, `documento`, `celular`, `telefono`, `phone`, `wa_id`, `id_celular`, `user_id`.
  Se muestran hasta 6 puntos y los últimos 4 caracteres: `1032456789` pasa a `••••••6789`. Si el valor tiene 4 caracteres o
  menos, se muestra `••••`.
- **Eliminados**: `codigo_otp`, `otp_hash`, `otp_salt`, `salt`, `hash`, `sal`.
- **Filtrados**: solo se muestran los registros `Activo` y los que se están verificando mientras su código OTP siga
  vigente. Bloqueados, códigos vencidos e intentos fallidos se ocultan. `hidden` indica cuántos.
- `estado` se normaliza a un texto legible (`Activo`, `Validando OTP`, `Teléfono no coincide`, `Cédula no válida`, `Bloqueado`).
- Recorre hasta 50 páginas de 100 registros. Si `WA_USERS_API_URL` no está configurada responde `configured: false` y `data: []`.

### `POST /admin/conversations/search` (fuente Valeri)

Lee la base `valeri_bot` (variable `VALERI_DATABASE_URL`, solo lectura). `phone` y `phoneDeclared` se devuelven como
`••• ••• 4567` (últimos 4 dígitos). Si el contacto no tiene nombre de perfil, `name` es `WhatsApp ••• ••• 4567`.
Los mensajes (`/messages`) no incluyen teléfonos. El texto de los mensajes se devuelve tal cual: puede contener datos
personales que escriba el usuario.

## 12. Regenerar y validar el contrato

`openapi.yaml` se mantiene a mano a partir de los controladores y DTOs de `apps/backend/src`. Al cambiar una ruta, un DTO
o un error, actualice el archivo en el mismo cambio.

Validar la sintaxis YAML (usa `js-yaml`, ya presente en `node_modules`):

```bash
node -e "require('./node_modules/js-yaml').load(require('fs').readFileSync('docs/api/openapi.yaml','utf8')); console.log('YAML OK')"
```

Validar el contrato OpenAPI completo (sin instalar nada de forma permanente):

```bash
npx @redocly/cli lint docs/api/openapi.yaml
# o
npx swagger-cli validate docs/api/openapi.yaml
```

Si más adelante se monta Swagger en el backend con `@nestjs/swagger`, puede generarse el JSON desde `/api/docs-json` y
compararlo con este archivo para detectar diferencias.

Estado de la última validación: sintaxis YAML correcta, 38 operaciones y todas las referencias `$ref` resueltas.
