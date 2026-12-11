# Portal (Angular) compilado + Caddy: HTTPS automático, archivos del portal y proxy a la API y a Valeri.
# ---- Build del frontend ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY apps/frontend/package.json apps/frontend/
COPY apps/backend/package.json apps/backend/
RUN npm ci -w @pharitech/frontend --include-workspace-root --no-audit --no-fund
COPY apps/frontend apps/frontend
RUN npm run build -w @pharitech/frontend && test -f apps/frontend/dist/frontend/browser/index.html

# ---- Runtime ----
FROM caddy:2-alpine
COPY --from=build /app/apps/frontend/dist/frontend/browser /srv/portal
