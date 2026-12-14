#!/usr/bin/env bash
# Moneo · respaldo cifrado de una sola foto (F3-06, O-9; F5-07b).
# El workflow `backup.yml` llama a este script y luego a `subir.sh`.
#
# Entradas (variables de entorno):
#   DB_URL         el DUEÑO de las tablas (postgres en Supabase) por el pooler de SESIÓN; con
#                  `sslmode=verify-full`. Con un rol sujeto a RLS, pg_dump falla.
#   DB_CA_CERT     texto PEM de la CA; se escribe en $WORK/ca.crt y se usa como PGSSLROOTCERT
#   AGE_RECIPIENT  clave pública age (age1pq1…, ≈ 2.000 caracteres): se cifra con `age -R` desde un archivo
#   MANIFEST_SQL   ruta de manifest.sql (manifest-auth.sql debe estar en la misma carpeta)
#   OUT_DIR        carpeta donde queda SOLO moneo-<AAAAMMDDTHHMMSSZ>.tar.age
#   INCLUDE_AUTH   1 → auth.dump y manifest-auth.txt
# Solo para las pruebas locales (scripts/backup/probar.sh):
#   BACKUP_SIN_TLS_LOCAL=1  con host localhost, 127.0.0.1 o host.docker.internal omite verify-full y DB_CA_CERT.
#                           Con cualquier otro host se ignora.
#   BACKUP_ESPERA_TRAS_MANIFIESTO=<s>  (misma excepción local) duerme entre el manifiesto y el pg_dump.
#
# Regla: el repo y los logs de Actions son públicos. Este script imprime solo etapas, el nombre del
# archivo, su tamaño, su SHA-1 y los totales del manifiesto SIN montos. Nunca la URL, el host, las
# contraseñas ni el texto de un error de psql/pg_dump (pueden nombrar el host). Prohibido `set -x`.
set -euo pipefail
umask 077

die() { echo "respaldo falló: $1" >&2; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# --- 1) variables obligatorias (sin conectar) ---
echo "etapa: variables"
for v in DB_URL AGE_RECIPIENT MANIFEST_SQL OUT_DIR; do
  [[ -n "${!v:-}" ]] || die "falta la variable $v"
done
MANIFEST_AUTH_SQL="$(dirname "$MANIFEST_SQL")/manifest-auth.sql"

# --- 2) versión de pg_dump: la mayor tiene que ser 17 ---
echo "etapa: versión de pg_dump"
MAYOR=$(pg_dump --version 2> /dev/null | sed -E 's/[^0-9]*([0-9]+).*/\1/') || MAYOR=""
[[ "$MAYOR" == "17" ]] || die "pg_dump debe ser de la versión mayor 17"

# --- 3) TLS: verify-full + CA (salvo la excepción local de las pruebas) ---
echo "etapa: tls"
HOST="${DB_URL##*@}"; HOST="${HOST%%[:/?]*}"
EXCEPCION_LOCAL=0
if [[ "${BACKUP_SIN_TLS_LOCAL:-0}" == "1" ]]; then
  case "$HOST" in localhost | 127.0.0.1 | host.docker.internal) EXCEPCION_LOCAL=1 ;; esac
fi
if [[ "$EXCEPCION_LOCAL" -eq 0 ]]; then
  [[ "$DB_URL" == *"sslmode=verify-full"* ]] || die "DB_URL debe llevar sslmode=verify-full"
  [[ -n "${DB_CA_CERT:-}" ]] || die "falta DB_CA_CERT"
  printf '%s\n' "$DB_CA_CERT" > "$WORK/ca.crt"
  export PGSSLROOTCERT="$WORK/ca.crt"
fi

# --- 4) la clave pública cifra un byte de prueba ---
echo "etapa: clave de cifrado"
printf '%s\n' "$AGE_RECIPIENT" > "$WORK/destinatario.txt"
printf 'x' > "$WORK/prueba.txt"
age -R "$WORK/destinatario.txt" -o "$WORK/prueba.age" "$WORK/prueba.txt" > /dev/null 2>&1 || die "AGE_RECIPIENT no es una clave age válida"
rm -f "$WORK/prueba.txt" "$WORK/prueba.age"

# Las rutas que van DENTRO de las órdenes a psql (\o, \i) usan la forma que entiende psql (en Windows,
# con Git Bash, la ruta de MSYS no sirve; en Linux no hay cygpath).
ruta_psql() { if command -v cygpath > /dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

# --- 5) la foto: una sesión fija REPEATABLE READ + snapshot exportado y queda abierta hasta el COMMIT ---
echo "etapa: conectando"
coproc PSQL { psql "$DB_URL" -X -q -A -t -v ON_ERROR_STOP=1 2> "$WORK/psql.err"; }
echo "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();" >&"${PSQL[1]}"
read -r SNAP <&"${PSQL[0]}" || die "no se pudo tomar la foto de la base"
SNAP="${SNAP%$'\r'}" # psql de Windows termina la línea con CRLF
[[ -n "$SNAP" ]] || die "la foto de la base llegó vacía"

# Manifiestos (conteo y suma de centavos) en la MISMA foto. Un SQL fallido deja a psql sin responder
# el «ok» (ON_ERROR_STOP termina la sesión) y `read` falla.
{
  echo "\\o $(ruta_psql "$WORK/manifest.txt")"
  echo "\\i $(ruta_psql "$MANIFEST_SQL")"
  echo "\\o"
  if [[ "${INCLUDE_AUTH:-0}" == "1" ]]; then
    echo "\\o $(ruta_psql "$WORK/manifest-auth.txt")"
    echo "\\i $(ruta_psql "$MANIFEST_AUTH_SQL")"
    echo "\\o"
  fi
  echo "SELECT 'ok';"
} >&"${PSQL[1]}"
read -r _ <&"${PSQL[0]}" || die "el manifiesto falló"
echo "etapa: manifiesto listo"

# Gancho de las pruebas (caso 1): da tiempo a insertar filas en otra conexión. Solo con la excepción local.
if [[ "$EXCEPCION_LOCAL" -eq 1 && -n "${BACKUP_ESPERA_TRAS_MANIFIESTO:-}" ]]; then
  sleep "$BACKUP_ESPERA_TRAS_MANIFIESTO"
fi

# public completo (schema + datos, incluida _prisma_migrations) con la misma foto, más la lista
# permitida del registro (signup_gate, F4-05b) y el esquema de la invitación (signup_invite, F5-01c).
pg_dump "$DB_URL" --snapshot="$SNAP" --format=custom --schema=public --schema=signup_gate --schema=signup_invite \
  --no-owner --file="$WORK/public.dump" 2> "$WORK/pg_dump.err" || die "pg_dump de public falló"
echo "etapa: dump de public listo"

# Datos de Auth (M-2: profile.id = id del usuario de Auth). F5-07c ensaya su restauración (R51).
FICHEROS=(public.dump manifest.txt)
if [[ "${INCLUDE_AUTH:-0}" == "1" ]]; then
  pg_dump "$DB_URL" --snapshot="$SNAP" --format=custom --data-only --table=auth.users --table=auth.identities \
    --file="$WORK/auth.dump" 2> "$WORK/pg_dump-auth.err" || die "pg_dump de auth falló"
  FICHEROS+=(auth.dump manifest-auth.txt)
  echo "etapa: dump de auth listo"
fi

# El COMMIT cierra la foto; si falla, el respaldo no vale.
echo "COMMIT;" >&"${PSQL[1]}"
echo "\\q" >&"${PSQL[1]}"
wait "$PSQL_PID" || die "la sesión de la foto terminó con error"
echo "etapa: foto cerrada"

# --- 6) empaquetar y cifrar con la clave PÚBLICA; nada en claro sale de $WORK ---
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
NOMBRE="moneo-$STAMP.tar.age"
tar -C "$WORK" -cf "$WORK/bundle.tar" "${FICHEROS[@]}" || die "tar falló"
age -R "$WORK/destinatario.txt" -o "$WORK/$NOMBRE" "$WORK/bundle.tar" > /dev/null 2>&1 || die "age falló al cifrar"
[[ "$(head -n 1 "$WORK/$NOMBRE" | tr -d '\0')" == "age-encryption.org/v1" ]] || die "el resultado no trae la cabecera de age"
echo "etapa: cifrado"

# Solo ahora, ya verificado, el archivo entra a OUT_DIR.
mkdir -p "$OUT_DIR"
mv "$WORK/$NOMBRE" "$OUT_DIR/$NOMBRE"

TAMANO=$(wc -c < "$OUT_DIR/$NOMBRE" | tr -d ' ')
SHA1=$(sha1sum "$OUT_DIR/$NOMBRE" | cut -d' ' -f1)
TOTALES=$(tr -d '\r' < "$WORK/manifest.txt" | awk -F'|' '{ t++; f += $2 } END { print t " tablas, " f " filas" }')
echo "manifiesto: $TOTALES"
if [[ "${INCLUDE_AUTH:-0}" == "1" ]]; then
  echo "manifiesto de auth: $(tr -d '\r' < "$WORK/manifest-auth.txt" | awk -F'|' '{ t++; f += $2 } END { print t " tablas, " f " filas" }')"
fi
echo "respaldo ok: $NOMBRE ($TAMANO bytes, sha1 $SHA1)"
