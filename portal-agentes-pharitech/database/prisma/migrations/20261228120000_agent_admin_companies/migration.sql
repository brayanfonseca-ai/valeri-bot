-- Separación propiedad / administración / consumo de agentes.
-- ADITIVA: crea la tabla de empresas administradoras y dos columnas opcionales en agents.
-- No inserta, no infiere y no modifica filas existentes (agent_companies sigue siendo el consumo).

CREATE TYPE "AdminScope" AS ENUM ('FULL', 'OPERATE', 'READ');

ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "environment" VARCHAR(20);
ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "channels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "agent_admin_companies" (
    "agent_id"   UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "scope"      "AdminScope" NOT NULL DEFAULT 'READ',
    "status"     "EntityStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_by" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_admin_companies_pkey" PRIMARY KEY ("agent_id", "company_id")
);

CREATE INDEX "agent_admin_companies_company_id_idx" ON "agent_admin_companies"("company_id");

ALTER TABLE "agent_admin_companies" ADD CONSTRAINT "agent_admin_companies_agent_id_fkey"
    FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "agent_admin_companies" ADD CONSTRAINT "agent_admin_companies_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
