-- Estudio "Desarrollo" fase 1: plantillas de flujo. SOLO tabla nueva (aditiva).
CREATE TABLE IF NOT EXISTS "agent_flow_templates" (
  "id" UUID NOT NULL,
  "nombre" TEXT NOT NULL,
  "descripcion" TEXT NOT NULL DEFAULT '',
  "categoria" TEXT NOT NULL DEFAULT 'General',
  "canal_tipo" TEXT NOT NULL DEFAULT 'whatsapp',
  "sistema" BOOLEAN NOT NULL DEFAULT false,
  "definicion" JSONB NOT NULL,
  "created_by" VARCHAR(16) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "agent_flow_templates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "agent_flow_templates_sistema_idx" ON "agent_flow_templates"("sistema");