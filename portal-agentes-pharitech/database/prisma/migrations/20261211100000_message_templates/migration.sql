-- Plantillas de WhatsApp por agente y su historial de envíos (prueba y masivo).
CREATE TABLE IF NOT EXISTS "message_templates" (
  "id" UUID NOT NULL,
  "ref" VARCHAR(16) NOT NULL,
  "agent_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "meta_name" TEXT NOT NULL,
  "language" TEXT NOT NULL DEFAULT 'es',
  "category" TEXT NOT NULL,
  "body_text" TEXT NOT NULL,
  "footer_text" TEXT,
  "header_type" TEXT NOT NULL DEFAULT 'NONE',
  "header_file" TEXT,
  "header_mime" TEXT,
  "meta_id" TEXT,
  "meta_status" TEXT NOT NULL DEFAULT 'DRAFT',
  "meta_reason" TEXT,
  "created_by_id" UUID NOT NULL,
  "created_by_ref" VARCHAR(16) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_edited_at" TIMESTAMP(3),
  "tested_at" TIMESTAMP(3),
  "tested_by_ref" VARCHAR(16),
  "archived_at" TIMESTAMP(3),
  "archived_by" VARCHAR(16),
  CONSTRAINT "message_templates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "message_templates_ref_key" ON "message_templates"("ref");
CREATE UNIQUE INDEX IF NOT EXISTS "message_templates_agent_id_meta_name_language_key" ON "message_templates"("agent_id", "meta_name", "language");
CREATE INDEX IF NOT EXISTS "message_templates_created_by_id_idx" ON "message_templates"("created_by_id");

CREATE TABLE IF NOT EXISTS "template_sends" (
  "id" UUID NOT NULL,
  "template_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "batch_id" UUID,
  "name" TEXT,
  "phone_masked" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "wa_message_id" TEXT,
  "error" TEXT,
  "actor_ref" VARCHAR(16) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "template_sends_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "template_sends_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "message_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "template_sends_template_id_created_at_idx" ON "template_sends"("template_id", "created_at");
CREATE INDEX IF NOT EXISTS "template_sends_batch_id_idx" ON "template_sends"("batch_id");
