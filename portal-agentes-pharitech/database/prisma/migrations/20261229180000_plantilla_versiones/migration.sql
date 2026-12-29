-- Desarrollo · Fase 2: ficha de plantilla con historial INMUTABLE de versiones.
-- ADITIVA: crea una tabla y una columna con valor por defecto. No modifica ni borra filas existentes.
-- Carga inicial: el estado actual de cada plantilla queda como su versión 1 (copia exacta de `definicion`).

ALTER TABLE "agent_flow_templates" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS "agent_flow_template_versions" (
    "id"          UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "numero"      INTEGER NOT NULL,
    "tipo"        VARCHAR(20) NOT NULL,
    "nombre"      TEXT NOT NULL,
    "descripcion" TEXT NOT NULL DEFAULT '',
    "categoria"   TEXT NOT NULL DEFAULT 'General',
    "definicion"  JSONB NOT NULL,
    "nota"        TEXT NOT NULL DEFAULT '',
    "created_by"  VARCHAR(16) NOT NULL,
    "created_at"  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_flow_template_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "agent_flow_template_versions_template_id_numero_key" ON "agent_flow_template_versions"("template_id", "numero");
CREATE INDEX IF NOT EXISTS "agent_flow_template_versions_template_id_created_at_idx" ON "agent_flow_template_versions"("template_id", "created_at");

-- Inmutabilidad: ninguna versión de plantilla se modifica ni se borra.
CREATE OR REPLACE FUNCTION agent_flow_template_versions_inmutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Las versiones de plantilla son inmutables (operación % no permitida)', TG_OP;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS agent_flow_template_versions_no_cambios ON "agent_flow_template_versions";
CREATE TRIGGER agent_flow_template_versions_no_cambios BEFORE UPDATE OR DELETE ON "agent_flow_template_versions"
    FOR EACH ROW EXECUTE FUNCTION agent_flow_template_versions_inmutable();

-- Carga inicial (idempotente): versión 1 = estado actual de cada plantilla que aún no tiene historial.
INSERT INTO "agent_flow_template_versions" ("id", "template_id", "numero", "tipo", "nombre", "descripcion", "categoria", "definicion", "nota", "created_by", "created_at")
SELECT gen_random_uuid(), t."id", t."version", 'MIGRACION', t."nombre", t."descripcion", t."categoria", t."definicion", 'Estado al activar el historial', t."created_by", t."updated_at"
FROM "agent_flow_templates" t
WHERE NOT EXISTS (SELECT 1 FROM "agent_flow_template_versions" v WHERE v."template_id" = t."id");
