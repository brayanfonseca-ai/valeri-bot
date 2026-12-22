-- QA H-004 / H-007 / H-026 / H-001. SOLO aditiva: columnas, tabla e índices nuevos (IF NOT EXISTS).
-- 1) Último acceso del usuario del portal (se llena en cada login correcto).
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_login_at" TIMESTAMPTZ;

-- 2) Notificaciones persistentes por usuario (campana del portal).
--    tipo = categoría de la campana (security | policies | catalog | sessions | conversations).
--    nivel = info | success | warning | danger. clave = deduplicación opcional por usuario.
CREATE TABLE IF NOT EXISTS "notifications" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "tipo" TEXT NOT NULL,
  "nivel" TEXT NOT NULL DEFAULT 'info',
  "titulo" TEXT NOT NULL,
  "texto" TEXT NOT NULL DEFAULT '',
  "enlace" TEXT,
  "origen_ref" VARCHAR(64),
  "clave" VARCHAR(160),
  "leida" BOOLEAN NOT NULL DEFAULT false,
  "descartada" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_user_id_clave_key" ON "notifications"("user_id", "clave");

-- 3) Lectura paginada de auditoría ordenada por fecha (sin filtro de empresa).
CREATE INDEX IF NOT EXISTS "audit_events_created_at_idx" ON "audit_events"("created_at");
