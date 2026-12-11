-- Archivo (borrado lógico) de agentes y habilidades: no se eliminan, se ocultan.
ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMP(3);
ALTER TABLE "agents" ADD COLUMN IF NOT EXISTS "archived_by" VARCHAR(16);
ALTER TABLE "skills" ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMP(3);
ALTER TABLE "skills" ADD COLUMN IF NOT EXISTS "archived_by" VARCHAR(16);
