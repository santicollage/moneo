-- Moneo · preparar el destino ANTES de restaurar un respaldo (F5-07c, runbook R-4 y R-5).
-- Lo corre `postgres` (no un superusuario) contra la base de destino vacía, antes de `restore.sh`:
--   psql "$DESTINO" -X -f scripts/backup/preparar-destino.sql
--
-- Por qué hace falta: el respaldo trae tablas, políticas, los GRANT de las tablas y `_prisma_migrations`, pero NO
-- trae los roles, los tiempos límite de los roles ni los privilegios por defecto. Sin esto, en un proyecto nuevo de
-- Supabase las tablas nacen abiertas a anon, authenticated y service_role (los privilegios por defecto de `postgres`
-- en `public`), `moneo_app` queda sin tiempos límite ni zona UTC, y `migrate deploy` no lo arregla porque la
-- `_prisma_migrations` restaurada ya marca todas las migraciones como aplicadas.
--
-- Sin contraseñas ni acceso por conexión: eso se asigna aparte, una vez por entorno. Repetible.
-- Nada se copia de las migraciones: se ejecutan los mismos archivos del repositorio (rutas relativas a este archivo).
\set ON_ERROR_STOP 1

-- 1. El rol de la aplicación, con los atributos exactos de 20261106000000_app_role §1.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moneo_app') THEN
    CREATE ROLE moneo_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION;
  END IF;
END
$$;
REVOKE CREATE ON SCHEMA public FROM moneo_app;
GRANT USAGE ON SCHEMA public TO moneo_app;

-- 2. Sin privilegios por defecto para los roles de la Data API (lo que cierra 20261117000000_default_privileges).
\ir ../../prisma/migrations/20261117000000_default_privileges/migration.sql

-- 3. Los tres tiempos límite de moneo_app (20261118000000_role_timeouts).
\ir ../../prisma/migrations/20261118000000_role_timeouts/migration.sql

-- 4. La zona horaria de moneo_app, UTC (20261216000000_role_timezone, F5-07d3). restore.sh la exige antes de restaurar.
\ir ../../prisma/migrations/20261216000000_role_timezone/migration.sql
