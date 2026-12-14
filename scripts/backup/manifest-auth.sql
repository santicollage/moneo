-- Moneo · conteo de Auth para el respaldo (F5-07b): mismo formato que manifest.sql
-- (esquema.tabla|conteo|sumas; sin columnas _cents, el tercer campo va vacío).
-- Se ejecuta en la MISMA foto que el resto del respaldo y sale a manifest-auth.txt. restore.sh no lo
-- compara (Auth no se restaura ahí; F5-07c): se contrasta con las filas de auth.dump.
SELECT 'auth.identities|' || count(*)::text || '|' FROM auth.identities
UNION ALL
SELECT 'auth.users|' || count(*)::text || '|' FROM auth.users;
