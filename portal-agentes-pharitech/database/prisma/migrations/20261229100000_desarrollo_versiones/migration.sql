-- Desarrollo: historial inmutable de versiones de flujo y archivo de plantillas.
-- ADITIVA: crea una tabla y una columna opcional. No modifica ni borra filas existentes.
-- Carga inicial: la versión actual de cada flujo queda registrada como MIGRACION (copia exacta de `definicion`).

CREATE TABLE IF NOT EXISTS "agent_flow_versions" (
    "id"         UUID NOT NULL,
    "agent_id"   UUID NOT NULL,
    "numero"     INTEGER NOT NULL,
    "tipo"       VARCHAR(20) NOT NULL,
    "nombre"     TEXT NOT NULL,
    "definicion" JSONB NOT NULL,
    "nota"       TEXT NOT NULL DEFAULT '',
    "created_by" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_flow_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "agent_flow_versions_agent_id_numero_key" ON "agent_flow_versions"("agent_id", "numero");
CREATE INDEX IF NOT EXISTS "agent_flow_versions_agent_id_created_at_idx" ON "agent_flow_versions"("agent_id", "created_at");

-- Inmutabilidad: ninguna versión se modifica ni se borra.
CREATE OR REPLACE FUNCTION agent_flow_versions_inmutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Las versiones de flujo son inmutables (operación % no permitida)', TG_OP;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS agent_flow_versions_no_cambios ON "agent_flow_versions";
CREATE TRIGGER agent_flow_versions_no_cambios BEFORE UPDATE OR DELETE ON "agent_flow_versions"
    FOR EACH ROW EXECUTE FUNCTION agent_flow_versions_inmutable();

ALTER TABLE "agent_flow_templates" ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMPTZ;

-- Carga inicial (idempotente): una versión MIGRACION por flujo existente, con su número de versión actual.
INSERT INTO "agent_flow_versions" ("id", "agent_id", "numero", "tipo", "nombre", "definicion", "nota", "created_by", "created_at")
SELECT gen_random_uuid(), f."agent_id", f."version", 'MIGRACION', f."nombre", f."definicion", 'Estado al activar el historial', f."updated_by", f."updated_at"
FROM "agent_flows" f
WHERE NOT EXISTS (SELECT 1 FROM "agent_flow_versions" v WHERE v."agent_id" = f."agent_id");
