-- Base de Paula. Solo se ejecuta al crear el volumen de Postgres VACÍO (docker-entrypoint-initdb.d).
-- En el servidor en marcha NO corre sola: desplegar-paula.ps1 la crea con un comando único si falta.
-- Las tablas las crea `prisma db push` desde el contenedor de Paula.
CREATE DATABASE paula_bot OWNER pharitech;
