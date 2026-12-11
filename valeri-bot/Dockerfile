# Valeri (BuilderBot + Meta Cloud API) para producción.
# ---- Build ----
FROM node:24-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY prisma prisma
RUN npx prisma generate
COPY tsconfig.json rollup.config.js ./
COPY src src
COPY meta meta
RUN npm run build && test -f dist/app.js

# ---- Runtime ----
FROM node:24-alpine
RUN apk add --no-cache openssl
WORKDIR /app
ENV NODE_ENV=production
# node_modules completo: incluye el CLI de Prisma para aplicar las migraciones al arrancar.
COPY --from=build --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/dist dist
COPY --from=build --chown=node:node /app/prisma prisma
COPY --from=build --chown=node:node /app/meta meta
COPY --chown=node:node package.json ./
RUN chown node:node /app
USER node
EXPOSE 3010
HEALTHCHECK --interval=15s --timeout=4s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3010/health || exit 1
# Migraciones pendientes y arranque. Las variables vienen del entorno (env_file), no de un .env en la imagen.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/app.js"]
