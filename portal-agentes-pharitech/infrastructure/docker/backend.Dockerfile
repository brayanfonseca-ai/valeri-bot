# ---- Build ----
FROM node:22-alpine AS build
# Prisma necesita OpenSSL en Alpine para el motor de consultas (linux-musl-openssl-3.0.x).
RUN apk add --no-cache openssl
WORKDIR /app
COPY package*.json ./
COPY apps/backend/package.json apps/backend/
COPY apps/frontend/package.json apps/frontend/
# npm ci: instala exactamente el package-lock.json. Solo el backend (sin Angular) para ahorrar disco.
RUN npm ci -w @pharitech/backend --include-workspace-root --no-audit --no-fund
COPY database database
COPY apps/backend apps/backend
RUN npx prisma generate --schema database/prisma/schema.prisma && npm run build -w @pharitech/backend
# Quita dependencias de desarrollo antes de copiar node_modules a la imagen final.
RUN npm prune --omit=dev -w @pharitech/backend --include-workspace-root

# ---- Runtime ----
FROM node:22-alpine
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/apps/backend/dist apps/backend/dist
COPY --from=build --chown=node:node /app/database database
# Contrato OpenAPI para Swagger (/api/docs)
COPY --chown=node:node docs docs
# Imágenes de las plantillas de WhatsApp (volumen persistente en producción)
RUN mkdir -p /data/uploads && chown node:node /data/uploads
ENV UPLOADS_DIR=/data/uploads
USER node
EXPOSE 3000
# Salud del proceso para "docker ps" y depends_on (usa el endpoint live existente).
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/system/health/live || exit 1
CMD ["node", "apps/backend/dist/main.js"]
