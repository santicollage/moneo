-- Moneo · F5-07d3 · Zona horaria del rol de la app: UTC, sin depender del servidor ni de la base (caso 17)
-- Un `timestamptz` sin desplazamiento (un literal, un parámetro sin zona) se interpreta en la zona de la SESIÓN.
-- Sin esto, `moneo_app` hereda la de la base o la del servidor: Supabase usa UTC, pero un Postgres propio o una base
-- con `ALTER DATABASE … SET timezone` movería esos instantes sin que nada falle. Va por ROL (como los tiempos límite
-- de 20261118000000_role_timeouts): el pooler en modo transacción no deja fijarla con SET de sesión.
-- Postgres la guarda como `TimeZone=UTC`; así la comparan las pruebas y los scripts de respaldo.
ALTER ROLE moneo_app SET timezone = 'UTC';
