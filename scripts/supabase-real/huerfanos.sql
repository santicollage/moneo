-- Moneo · F5-07a · D6 · Perfiles huérfanos entre `profile` y `auth.users`. SOLO LECTURA, como el DUEÑO (postgres).
-- Dos números con nombre, sin correos ni ids:
--   perfiles_sin_auth           perfiles sin fila en `auth.users` con el mismo id.
--   auth_confirmados_sin_perfil usuarios de Auth con el correo CONFIRMADO que no tienen perfil.
-- Si alguno da más de 0, solo se reporta: se decide en el chat. La línea RESUMEN siempre sale en ok (es informativo):
-- `correr-sql.sh <archivo> hook` solo comprueba que el archivo corrió sin error.
-- Uso (igual que los demás): sh correr-sql.sh huerfanos.sql hook
\set ON_ERROR_STOP 1
SET default_transaction_read_only = on;
\pset pager off
\pset format aligned

SELECT
  (SELECT count(*)
     FROM public.profile p
    WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id)) AS perfiles_sin_auth,
  (SELECT count(*)
     FROM auth.users u
    WHERE u.email_confirmed_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.profile p WHERE p.id = u.id)) AS auth_confirmados_sin_perfil;

SELECT 'RESUMEN ok · huerfanos.sql solo lee; los dos números de arriba se anotan, y si son > 0 se decide en el chat' AS resumen;
