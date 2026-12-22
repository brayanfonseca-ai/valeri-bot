-- Módulo «Conexiones»: conexiones de datos reutilizables (Meta WhatsApp, AgentCore, AWS) y con quién se comparten.
-- SOLO tablas nuevas (aditiva). `secretos` guarda texto CIFRADO (AES-256-GCM, formato v1:iv:tag:ciphertext).
CREATE TABLE IF NOT EXISTS "connections" (
  "id" UUID NOT NULL,
  "ref" VARCHAR(16) NOT NULL,
  "nombre" TEXT NOT NULL,
  "tipo" TEXT NOT NULL,
  "descripcion" TEXT NOT NULL DEFAULT '',
  "config" JSONB NOT NULL,
  "secretos" TEXT,
  "estado" TEXT NOT NULL DEFAULT 'ACTIVE',
  "owner_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "connections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "connections_tipo_check" CHECK ("tipo" IN ('META_WHATSAPP', 'AGENTCORE', 'AWS')),
  CONSTRAINT "connections_estado_check" CHECK ("estado" IN ('ACTIVE', 'INACTIVE')),
  CONSTRAINT "connections_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "connections_ref_key" ON "connections"("ref");
CREATE INDEX IF NOT EXISTS "connections_owner_id_idx" ON "connections"("owner_id");

CREATE TABLE IF NOT EXISTS "connection_shares" (
  "id" UUID NOT NULL,
  "connection_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "created_by" VARCHAR(16) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "connection_shares_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "connection_shares_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connections"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "connection_shares_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "connection_shares_connection_id_user_id_key" ON "connection_shares"("connection_id", "user_id");
CREATE INDEX IF NOT EXISTS "connection_shares_user_id_idx" ON "connection_shares"("user_id");
