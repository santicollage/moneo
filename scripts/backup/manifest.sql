-- Moneo · manifiesto del respaldo (F3-06, F5-07b): una línea por tabla de `public`, `signup_gate` y
-- `signup_invite`, armada desde el catálogo, así que una tabla nueva entra sola (sin tocar este SQL).
--
-- Formato: esquema.tabla|conteo|col1=suma;col2=suma
--   · las sumas son de las columnas que terminan en _cents, cada una con coalesce(sum(...), 0);
--     sin columnas _cents, el tercer campo va vacío.
--   · una línea por tabla, ordenadas por esquema y tabla con colación C (igual en Supabase y en un
--     Postgres nativo restaurado: restore.sh lo usa para comparar).
-- Se ejecuta con `psql -X -q -A -t` (los datos de auth van en manifest-auth.sql).
WITH t AS (
  SELECT n.nspname AS esquema, c.relname AS tabla,
         coalesce((SELECT string_agg(format('%L || coalesce(sum(%I), 0)::text', a.attname || '=', a.attname),
                                     ' || '';'' || ' ORDER BY a.attname COLLATE "C")
                     FROM pg_attribute a
                    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                      AND a.attname LIKE '%\_cents'), '''''') AS sumas
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p')
     AND n.nspname IN ('public', 'signup_gate', 'signup_invite')
)
SELECT 'SELECT linea FROM ('
       || string_agg(format('SELECT %L AS clave, %L || ''|'' || count(*)::text || ''|'' || (%s) AS linea FROM %I.%I',
                            esquema || '.' || tabla, esquema || '.' || tabla, sumas, esquema, tabla),
                     ' UNION ALL ' ORDER BY esquema COLLATE "C", tabla COLLATE "C")
       || ') x ORDER BY clave COLLATE "C"'
  FROM t
\gexec
