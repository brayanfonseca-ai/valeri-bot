-- AlterTable: qué agente atiende el modo agente (null/"rrhh" = Hablar con agente, "vial" = Novedades viales)
ALTER TABLE "sessions" ADD COLUMN "agent_kind" TEXT;
