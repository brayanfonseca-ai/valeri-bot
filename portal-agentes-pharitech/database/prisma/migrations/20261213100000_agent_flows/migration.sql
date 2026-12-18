-- Estudio "Desarrollo": flujo visual de conversacion por agente. SOLO tabla nueva (aditiva).
CREATE TABLE IF NOT EXISTS "agent_flows" (
  "id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "nombre" TEXT NOT NULL,
  "definicion" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "estado" TEXT NOT NULL DEFAULT 'BORRADOR',
  "created_by" VARCHAR(16) NOT NULL,
  "updated_by" VARCHAR(16) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "agent_flows_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "agent_flows_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "agent_flows_agent_id_key" ON "agent_flows"("agent_id");
