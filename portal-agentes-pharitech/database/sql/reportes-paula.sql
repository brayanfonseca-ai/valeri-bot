-- ============================================================================
-- Reporte de conversaciones de Paula para consumo externo (BI, Excel, Qlik, Power BI…).
-- Base: paula_bot. Aditivo e idempotente: solo crea el esquema `reportes`, la vista y el rol de consulta.
-- No modifica ninguna tabla de Paula.
--
-- Columnas, nombres y formato IGUALES al export de referencia (25 columnas, todo texto):
-- tipo_registro, fecha_hora, fecha_hora_texto, mes, id_sesion, usuario, nombre_whatsapp, nit_tercero,
-- nombre_tercero, quien, direccion, mensaje, opcion, actividad, canal_atencion, atendido_por,
-- anio_consultado, mes_consultado, nit_documento, sesion_inicio, sesion_fin, sesion_duracion_min,
-- motivo_cierre_sesion, sesion_total_mensajes, es_usuario_nuevo
--
-- Fechas en UTC tal como las guarda Paula.
-- Aplicar como dueño de la base:  psql -d paula_bot -v ON_ERROR_STOP=1 -f reportes-paula.sql
-- La contraseña del rol se asigna aparte (ALTER ROLE consulta_paula PASSWORD …), nunca en este archivo.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS reportes;

CREATE OR REPLACE VIEW reportes.conversaciones_paula AS
WITH primera AS (
  SELECT contact_id, min(created_at) AS primera_sesion FROM sessions GROUP BY contact_id
),
msg AS (
  SELECT m.*
  FROM messages m
  WHERE m.visibility = 'PUBLIC'
    AND NOT m.is_deleted
    AND m.type IN ('text', 'image', 'document')
)
SELECT
  'Mensaje'::text                                                        AS tipo_registro,
  to_char(m.created_at, 'YYYY-MM-DD HH24:MI:SS.US')                      AS fecha_hora,
  to_char(m.created_at, 'YYYY-MM-DD HH24:MI:SS')                         AS fecha_hora_texto,
  to_char(m.created_at, 'YYYY-MM')                                       AS mes,
  s.session_id                                                           AS id_sesion,
  s.phone_e164                                                           AS usuario,
  coalesce(c.display_name, c.provider_profile_name, '')                  AS nombre_whatsapp,
  coalesce(s.third_party_id, '')                                         AS nit_tercero,
  coalesce(s.third_party_name, '')                                       AS nombre_tercero,
  CASE m.role WHEN 'user' THEN 'Usuario' WHEN 'advisor' THEN 'Asesor' ELSE 'Bot / Agente IA' END AS quien,
  CASE
    WHEN m.direction = 'INBOUND' THEN 'Entrante (usuario)'
    WHEN m.role = 'advisor'      THEN 'Saliente (asesor)'
    WHEN m.direction = 'OUTBOUND' THEN 'Saliente (Paula)'
    ELSE 'Interno'
  END                                                                    AS direccion,
  CASE
    WHEN m.type IN ('document', 'image') AND coalesce(m.attachments ->> 'filename', m.attachments -> 0 ->> 'filename') IS NOT NULL
      THEN '📎 ' || coalesce(m.attachments ->> 'filename', m.attachments -> 0 ->> 'filename') || ' — ' || coalesce(m.display_text, m.content, '')
    ELSE coalesce(m.display_text, m.content, '')
  END                                                                    AS mensaje,
  -- Opción: estado de la conversación en el momento del mensaje (último evento de cambio de atención).
  coalesce((
    SELECT CASE
             WHEN e.event_type IN ('HANDOFF_REQUESTED', 'AGENTE.SOLICITAR_ASESOR_HUMANO', 'AGENTE_IA.ESCAPE_A_HUMANO', 'CONVERSATION_TAKEN', 'REASSIGNED') THEN 'Contacto con agente'
             WHEN e.event_type IN ('AI_AGENT_STARTED', 'AGENTE.ACTIVAR_AGENTE_IA') THEN 'Agente IA'
             ELSE 'Chat bot'
           END
    FROM audit_events e
    WHERE e.session_id = s.session_id
      AND e.event_type IN ('HANDOFF_REQUESTED', 'AGENTE.SOLICITAR_ASESOR_HUMANO', 'AGENTE_IA.ESCAPE_A_HUMANO', 'CONVERSATION_TAKEN', 'REASSIGNED',
                           'AI_AGENT_STARTED', 'AGENTE.ACTIVAR_AGENTE_IA', 'RETURNED_TO_BOT', 'SESSION_REOPENED', 'SESSION_CREATED')
      AND e.created_at <= m.created_at + interval '2 seconds'
    ORDER BY e.created_at DESC
    LIMIT 1
  ), 'Chat bot')                                                         AS opcion,
  -- Actividad: opción del menú elegida (MENU.SEL_EXTRACTO -> Extracto); vacía en el menú principal.
  coalesce((
    SELECT CASE WHEN e.event_type LIKE 'MENU.SEL\_%' THEN initcap(replace(substr(e.event_type, 10), '_', ' ')) ELSE '' END
    FROM audit_events e
    WHERE e.session_id = s.session_id AND e.event_type LIKE 'MENU.%' AND e.created_at <= m.created_at + interval '2 seconds'
    ORDER BY e.created_at DESC
    LIMIT 1
  ), '')                                                                 AS actividad,
  -- Canal y asesor de la sesión completa: si un asesor la tomó alguna vez (aunque luego la devolviera al bot).
  CASE WHEN s.assigned_to_name IS NOT NULL OR t.actor_name IS NOT NULL OR s.mode = 'MANUAL' THEN 'Asesor humano' ELSE 'Bot automático' END AS canal_atencion,
  coalesce(s.assigned_to_name, t.actor_name, '')                         AS atendido_por,
  coalesce(q.nv ->> 'year', q.nv ->> 'anio', '')                         AS anio_consultado,
  coalesce(q.nv ->> 'month', q.nv ->> 'mes', '')                         AS mes_consultado,
  coalesce(q.nv ->> 'nit', '')                                           AS nit_documento,
  to_char(s.created_at, 'YYYY-MM-DD HH24:MI:SS')                         AS sesion_inicio,
  coalesce(to_char(s.closed_at, 'YYYY-MM-DD HH24:MI:SS'), '')            AS sesion_fin,
  coalesce(to_char(round((extract(epoch FROM (s.closed_at - s.created_at)) / 60)::numeric, 1), 'FM999999990.0'), '') AS sesion_duracion_min,
  CASE s.close_reason
    WHEN 'TIMEOUT'        THEN 'Cerrada por inactividad (10 min)'
    WHEN 'USER_FINISHED'  THEN 'Finalizada por el usuario'
    WHEN 'AGENT_FINISHED' THEN 'Finalizada por el agente'
    WHEN 'MANUAL'         THEN 'Cerrada por un asesor'
    WHEN 'SYSTEM_ERROR'   THEN 'Cierre técnico por error'
    ELSE ''
  END                                                                    AS motivo_cierre_sesion,
  s.message_count::text                                                  AS sesion_total_mensajes,
  CASE WHEN s.created_at = p.primera_sesion THEN 'True' ELSE 'False' END AS es_usuario_nuevo
FROM msg m
JOIN sessions s ON s.session_id = m.session_id
LEFT JOIN contacts c ON c.contact_id = s.contact_id
LEFT JOIN primera p ON p.contact_id = s.contact_id
-- Último asesor que tomó la conversación.
LEFT JOIN LATERAL (
  SELECT e.actor_name
  FROM audit_events e
  WHERE e.session_id = s.session_id AND e.event_type = 'CONVERSATION_TAKEN' AND e.actor_name IS NOT NULL
  ORDER BY e.created_at DESC
  LIMIT 1
) t ON true
-- Último documento pedido (extracto o certificado) hasta ese mensaje: año, mes y NIT consultados.
LEFT JOIN LATERAL (
  SELECT e.new_value::jsonb AS nv
  FROM audit_events e
  WHERE e.session_id = s.session_id
    AND e.event_type LIKE '%.GENERAR_SOLICITADO'
    AND e.created_at <= m.created_at + interval '2 seconds'
  ORDER BY e.created_at DESC
  LIMIT 1
) q ON true;

COMMENT ON VIEW reportes.conversaciones_paula IS 'Conversaciones de Paula, un registro por mensaje (mismo formato del export de referencia). Solo lectura.';

-- Rol de solo consulta: puede leer ÚNICAMENTE esta vista.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'consulta_paula') THEN
    CREATE ROLE consulta_paula LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION CONNECTION LIMIT 10;
  END IF;
END $$;
ALTER ROLE consulta_paula SET default_transaction_read_only = on;
ALTER ROLE consulta_paula SET statement_timeout = '60s';

GRANT CONNECT ON DATABASE paula_bot TO consulta_paula;
GRANT USAGE ON SCHEMA reportes TO consulta_paula;
GRANT SELECT ON reportes.conversaciones_paula TO consulta_paula;
REVOKE ALL ON SCHEMA public FROM consulta_paula;
