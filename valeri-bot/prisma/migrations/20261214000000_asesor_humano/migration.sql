-- Atención por asesor humano (bot + JAN). Migración ADITIVA: no borra ni modifica datos existentes.
-- Contrato: valeri-asesor-contrato.md §1. Todo con IF NOT EXISTS: se puede ejecutar más de una vez.

-- Motivo de cierre: cierre hecho por un asesor desde JAN.
ALTER TYPE "CloseReason" ADD VALUE IF NOT EXISTS 'MANUAL';

-- sessions: modo de atención y asesor asignado.
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'AUTOMATIC';
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "assigned_to" TEXT;
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "assigned_to_name" TEXT;
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "advisor_requested_at" TIMESTAMPTZ(3);
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

-- messages: autoría, visibilidad (notas internas) y estado de entrega.
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "role" TEXT;
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "visibility" TEXT NOT NULL DEFAULT 'PUBLIC';
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "author_id" TEXT;
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "author_name" TEXT;
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "delivery_status" TEXT;
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "client_message_id" TEXT;

-- Idempotencia de los mensajes del asesor (parcial: solo cuando hay client_message_id).
CREATE UNIQUE INDEX IF NOT EXISTS "messages_session_id_client_message_id_key"
  ON "messages" ("session_id", "client_message_id")
  WHERE "client_message_id" IS NOT NULL;

-- Cola de salida: JAN encola, el bot envía por Meta (src/outbound.ts).
-- Los ids son TEXT (igual que sessions.id y messages.id en esta base) para poder cruzarlos sin casts.
CREATE TABLE IF NOT EXISTS "outbound_messages" (
    "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    "session_id" TEXT NOT NULL,
    "wa_id" TEXT NOT NULL,
    "message_id" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'text',
    "content" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "next_attempt_at" TIMESTAMPTZ(3),
    "enqueued_by" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    CONSTRAINT "outbound_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "outbound_messages_status_created_at_idx" ON "outbound_messages" ("status", "created_at");

-- audit_events: quién hizo la acción y desde dónde (WEB = JAN).
ALTER TABLE "audit_events" ADD COLUMN IF NOT EXISTS "actor_id" TEXT;
ALTER TABLE "audit_events" ADD COLUMN IF NOT EXISTS "actor_name" TEXT;
ALTER TABLE "audit_events" ADD COLUMN IF NOT EXISTS "source" TEXT;
