-- Conversaciones, mensajes y traza de agentes sin fuente propia (AgentCore). SOLO tablas nuevas.
CREATE TYPE "AgentConversationStatus" AS ENUM ('ACTIVE', 'CLOSED');

CREATE TABLE "agent_conversations" (
  "id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "external_session_id" TEXT NOT NULL,
  "user_ref" TEXT,
  "user_raw" TEXT,
  "channel" TEXT,
  "status" "AgentConversationStatus" NOT NULL DEFAULT 'ACTIVE',
  "mode" TEXT,
  "started_at" TIMESTAMPTZ NOT NULL,
  "last_activity_at" TIMESTAMPTZ NOT NULL,
  "closed_at" TIMESTAMPTZ,
  "close_reason" TEXT,
  "message_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "agent_conversations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agent_messages" (
  "id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "event_id" TEXT NOT NULL,
  "from_role" TEXT NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'text',
  "text" TEXT NOT NULL,
  "at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "agent_messages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agent_trace_events" (
  "id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "event_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "tool" TEXT,
  "input" JSONB,
  "output" JSONB,
  "truncated" BOOLEAN NOT NULL DEFAULT false,
  "latency_ms" INTEGER,
  "error" TEXT,
  "tokens_in" INTEGER,
  "tokens_out" INTEGER,
  "cost_usd" DECIMAL(12,6),
  "at" TIMESTAMPTZ NOT NULL,
  CONSTRAINT "agent_trace_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "agent_conversations_agent_id_external_session_id_key" ON "agent_conversations"("agent_id", "external_session_id");
CREATE INDEX "agent_conversations_agent_id_last_activity_at_idx" ON "agent_conversations"("agent_id", "last_activity_at");
CREATE UNIQUE INDEX "agent_messages_event_id_key" ON "agent_messages"("event_id");
CREATE INDEX "agent_messages_conversation_id_at_idx" ON "agent_messages"("conversation_id", "at");
CREATE UNIQUE INDEX "agent_trace_events_event_id_key" ON "agent_trace_events"("event_id");
CREATE INDEX "agent_trace_events_conversation_id_at_idx" ON "agent_trace_events"("conversation_id", "at");

ALTER TABLE "agent_conversations" ADD CONSTRAINT "agent_conversations_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "agent_messages" ADD CONSTRAINT "agent_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "agent_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_trace_events" ADD CONSTRAINT "agent_trace_events_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "agent_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;