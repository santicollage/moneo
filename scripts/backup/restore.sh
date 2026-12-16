#!/usr/bin/env bash
# Moneo · restauración de public y comparación con el manifiesto (F3-06, O-10, runbook R-5; F5-07c).
# Uso: MANIFEST_SQL=.../manifest.sql ./restore.sh ARCHIVO.tar.age CLAVE_PRIVADA URL_DESTINO
#
# Orden:
#   1. Comprueba el destino (salvo con CREATE_MISSING_ROLES=1). Si no está preparado, aborta SIN escribir nada.
#   2. Descifra y restaura en una transacción.
#   3. Comprueba el destino otra vez, ahora con las tablas creadas.
#   4. Compara el manifiesto del respaldo con el de la base restaurada (sin \r en los dos lados: el manifiesto que
#      hace GitHub trae LF y `psql.exe` escribe CRLF).
# El destino se prepara ANTES con scripts/backup/preparar-destino.sql (rol moneo_app, sus tiempos límite, su zona UTC y sin
# privilegios por defecto para anon, authenticated y service_role). El respaldo no trae nada de eso.
# CREATE_MISSING_ROLES=1: solo para ensayos en un Postgres vacío; omite la comprobación y crea vacíos los roles
# que nombren los GRANT. En una recuperación real no se usa.
# Auth (auth.dump) no se restaura aquí: ver runbook R-4.
# Ningún mensaje lleva la URL, contraseñas ni datos (los errores de psql no se imprimen: pueden nombrar el servidor).
set -euo pipefail
F=$1; KEY=$2; T=$3
: "${MANIFEST_SQL:?}"
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT

die() { echo "restauración falló: $1" >&2; exit 1; }
sin_cr() { tr -d '\r'; }

# Cada línea de la salida es una falla: rol · tiempos · zona · defecto · tablas.
comprobar_destino() { # $1: «antes de restaurar» o «después de restaurar»
  local fase=$1 fallas mensajes="" t
  fallas=$(psql "$T" -X -q -A -t -v ON_ERROR_STOP=1 2> /dev/null << 'SQL' | sin_cr | sort -u
SELECT 'rol' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moneo_app');
SELECT 'tiempos' WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moneo_app') AND NOT EXISTS (SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole WHERE r.rolname = 'moneo_app' AND s.setdatabase = 0 AND s.setconfig @> ARRAY['lock_timeout=5s', 'statement_timeout=15s', 'idle_in_transaction_session_timeout=10s']);
SELECT 'zona' WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'moneo_app') AND NOT EXISTS (SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole WHERE r.rolname = 'moneo_app' AND s.setdatabase = 0 AND s.setconfig @> ARRAY['TimeZone=UTC']);
SELECT 'defecto' WHERE EXISTS (SELECT 1 FROM pg_default_acl d JOIN pg_roles o ON o.oid = d.defaclrole CROSS JOIN LATERAL aclexplode(d.defaclacl) a JOIN pg_roles g ON g.oid = a.grantee WHERE o.rolname = 'postgres' AND d.defaclnamespace IN (0, 'public'::regnamespace) AND g.rolname IN ('anon', 'authenticated', 'service_role'));
SELECT 'tablas' WHERE EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles g ON g.oid = a.grantee WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND g.rolname IN ('anon', 'authenticated', 'service_role'));
SELECT 'tablas' WHERE EXISTS (SELECT 1 FROM pg_attribute t JOIN pg_class c ON c.oid = t.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN LATERAL aclexplode(t.attacl) a JOIN pg_roles g ON g.oid = a.grantee WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND g.rolname IN ('anon', 'authenticated', 'service_role'));
SQL
  ) || die "no se pudo comprobar el destino ($fase)"
  for t in $fallas; do
    case "$t" in
      rol) mensajes+="no existe el rol moneo_app; " ;;
      tiempos) mensajes+="los tiempos límite de moneo_app no son los exactos (lock_timeout=5s, statement_timeout=15s, idle_in_transaction_session_timeout=10s); " ;;
      zona) mensajes+="la zona horaria de moneo_app no es UTC (TimeZone=UTC); " ;;
      defecto) mensajes+="hay privilegios por defecto para anon, authenticated o service_role; " ;;
      tablas) mensajes+="anon, authenticated o service_role tienen permisos de tabla en public; " ;;
    esac
  done
  if [[ -n "$mensajes" ]]; then
    echo "destino no apto $fase: ${mensajes%; }" >&2
    echo "prepara el destino con scripts/backup/preparar-destino.sql antes de restaurar" >&2
    exit 1
  fi
}

if [[ "${CREATE_MISSING_ROLES:-0}" == "1" ]]; then
  echo "aviso: CREATE_MISSING_ROLES=1: se omite la comprobación del destino (solo para ensayos en una base vacía)"
else
  comprobar_destino "antes de restaurar"
fi

age -d -i "$KEY" -o "$WORK/bundle.tar" "$F"
tar -C "$WORK" -xf "$WORK/bundle.tar"
# Se excluyen del índice: el CREATE del esquema public (una base nueva ya lo tiene) y los permisos
# del esquema y por defecto, que en Supabase nombran roles (anon, authenticated, service_role)
# que no existen en un Postgres local. Los GRANT de las TABLAS (a moneo_app) sí se restauran.
pg_restore -l "$WORK/public.dump" | grep -v -E ' SCHEMA - public |ACL - SCHEMA public |DEFAULT ACL ' > "$WORK/toc.list"
# Solo en el ensayo local (CREATE_MISSING_ROLES=1): los GRANT de tablas pueden nombrar roles que existen
# en Supabase y no en un Postgres local; se crean vacíos (NOLOGIN, sin privilegios) para que la
# restauración no falle. En una recuperación real a Supabase no se usa (runbook R-4).
if [[ "${CREATE_MISSING_ROLES:-0}" == "1" ]]; then
  pg_restore --use-list="$WORK/toc.list" -f - "$WORK/public.dump" \
    | grep -oE '^(GRANT|REVOKE) .* (TO|FROM) [a-z_0-9"]+;' | sed -E 's/.* (TO|FROM) "?([a-z_0-9]+)"?;/\2/' \
    | sort -u | while read -r r; do
        [[ "$r" == "public" ]] && continue
        psql "$T" -X -q -v ON_ERROR_STOP=1 -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$r') THEN CREATE ROLE \"$r\" NOLOGIN; END IF; END \$\$;"
      done
fi
pg_restore --dbname="$T" --no-owner --exit-on-error --single-transaction \
  --use-list="$WORK/toc.list" "$WORK/public.dump"

if [[ "${CREATE_MISSING_ROLES:-0}" != "1" ]]; then
  comprobar_destino "después de restaurar"
fi

COD_DIFERENCIAS=1
sin_cr < "$WORK/manifest.txt" > "$WORK/antes.txt"
psql "$T" -X -q -A -t -v ON_ERROR_STOP=1 -f "$MANIFEST_SQL" 2> /dev/null | sin_cr > "$WORK/despues.txt" \
  || die "no se pudo sacar el manifiesto de la base restaurada"
if diff -q "$WORK/antes.txt" "$WORK/despues.txt" > /dev/null; then
  echo "conteos y sumas: IGUALES"
else
  # Solo los nombres de las tablas que difieren: ni sumas ni montos en la salida.
  echo "DIFERENCIAS entre el manifiesto y la base restaurada, en: $(diff "$WORK/antes.txt" "$WORK/despues.txt" | grep '^[<>]' | cut -c3- | cut -d'|' -f1 | sort -u | tr '\n' ' ')"
  exit "$COD_DIFERENCIAS"
fi
