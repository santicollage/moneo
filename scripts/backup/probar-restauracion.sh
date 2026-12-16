#!/usr/bin/env bash
# Moneo · pruebas L de la restauración segura (F5-07c, casos 1 a 5 de casos.md). MANUAL: no corre en el CI ni en `pnpm test`.
#
# Requisitos: Docker, Git Bash con psql.exe, pg_dump y pg_restore 17 de Windows («C:\Program Files\PostgreSQL\17\bin»
# se agrega al PATH si existe), age 1.4.0, tar, sha1sum. DEBE correr con psql.exe (Windows): así el caso 2 prueba el CRLF
# de verdad. Nunca toca staging, prod ni B2, ni la base nativa ni Supabase local: usa dos contenedores desechables
# `postgres:17` (moneo-f507c-origen y moneo-f507c-destino) en puertos libres de 127.0.0.1, borrados por su nombre en un trap.
#
# Cada contenedor imita a Supabase: superusuario `supabase_admin`; `postgres` sin superusuario, con CREATEROLE, BYPASSRLS
# y dueño de la base `moneo`; `anon`, `authenticated`, `service_role` y `supabase_auth_admin` sin LOGIN; y los privilegios
# por defecto de `postgres` en `public` (tablas, secuencias, funciones) para los tres roles de la Data API.
#
# Uso (desde cualquier carpeta): bash scripts/backup/probar-restauracion.sh
# Imprime un resumen por caso (`c1 OK` …) y termina con código ≠ 0 si alguno falla (2 si falta un requisito).
set -uo pipefail

RAIZ=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
[ -d "/c/Program Files/PostgreSQL/17/bin" ] && PATH="/c/Program Files/PostgreSQL/17/bin:$PATH"
export PGCLIENTENCODING=UTF8

case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) ;;
  *) echo "esta prueba exige psql.exe (Windows con Git Bash): el caso 2 prueba el CRLF de verdad"; exit 2 ;;
esac
for h in docker psql pg_dump pg_restore age age-keygen tar sha1sum sh; do
  command -v "$h" > /dev/null 2>&1 || { echo "falta $h en el PATH"; exit 2; }
done
case "$(age --version)" in *1.4.0*) ;; *) echo "se necesita age 1.4.0"; exit 2 ;; esac
case "$(pg_dump --version)" in *" 17."*) ;; *) echo "se necesita pg_dump 17"; exit 2 ;; esac
case "$(psql --version)" in *" 17."*) ;; *) echo "se necesita psql 17"; exit 2 ;; esac
docker info > /dev/null 2>&1 || { echo "Docker no responde"; exit 2; }

CONT_ORIGEN=moneo-f507c-origen
CONT_DESTINO=moneo-f507c-destino
PW=prueba-f507c
T=$(mktemp -d)
mkdir -p "$T/tmpr" "$T/tmpbk"
FALLOS=0

limpiar() {
  docker rm -f "$CONT_ORIGEN" "$CONT_DESTINO" > /dev/null 2>&1
  rm -rf "$T"
}
trap limpiar EXIT

hasta() { local i; for ((i = 0; i < $1 * 5; i++)); do "${@:2}" && return 0; sleep 0.2; done; return 1; } # plazo en segundos, sondeo cada 0,2 s
sin_cr() { tr -d '\r'; }

# ---------- afirmaciones ----------
CASO=""; CASO_MAL=0
caso() { CASO=$1; CASO_MAL=0; echo "== $1: $2"; }
fin_caso() {
  if [ "$CASO_MAL" -eq 0 ]; then echo "$CASO OK"; else echo "$CASO FALLA"; FALLOS=$((FALLOS + 1)); fi
}
afirma() { # afirma "descripción" comando…
  local d=$1; shift
  if "$@" > /dev/null 2>&1; then echo "   ok · $d"; else echo "   MAL · $d"; CASO_MAL=1; fi
}
igual() { # igual "descripción" esperado obtenido
  if [ "$2" = "$3" ]; then echo "   ok · $1"; else echo "   MAL · $1 (esperado «$2», obtenido «$3»)"; CASO_MAL=1; fi
}
contiene() { grep -qF -- "$2" "$1"; }          # contiene ARCHIVO TEXTO
no_contiene() { ! grep -qF -- "$2" "$1"; }
linea_con() { grep -F -- "$2" "$1" | grep -qF -- "$3"; }   # linea_con ARCHIVO TEXTO1 TEXTO2: una línea con los dos
tiene() { [[ "$1" == *"$2"* ]]; }                          # tiene TEXTO FRAGMENTO
no_tiene() { [[ "$1" != *"$2"* ]]; }

# ---------- contenedores ----------
url() { echo "postgresql://$2:$PW@127.0.0.1:$1/$3"; } # url PUERTO USUARIO BASE
puerto_de() { docker port "$1" 5432/tcp | head -n 1 | tr -d '\r' | sed 's/.*://'; }
arranca() { # arranca NOMBRE: contenedor desechable con nombre propio; el puerto lo elige Docker
  docker rm -f "$1" > /dev/null 2>&1
  docker run -d --name "$1" -e POSTGRES_USER=supabase_admin -e POSTGRES_PASSWORD="$PW" -p 127.0.0.1::5432 postgres:17 > /dev/null
}
lista() { psql "$1" -X -q -A -t -c "SELECT 1" > /dev/null 2>&1; }

# roles del clúster, como en un proyecto de Supabase (una vez por contenedor)
roles_supabase() { # PUERTO
  psql "$(url "$1" supabase_admin postgres)" -X -q -v ON_ERROR_STOP=1 \
    -c "CREATE ROLE anon NOLOGIN" -c "CREATE ROLE authenticated NOLOGIN" -c "CREATE ROLE service_role NOLOGIN" \
    -c "CREATE ROLE supabase_auth_admin NOLOGIN" \
    -c "CREATE ROLE postgres LOGIN PASSWORD '$PW' NOSUPERUSER CREATEROLE BYPASSRLS"
}
# base `moneo` vacía, dueño postgres, con los privilegios por defecto de Supabase; sin moneo_app
base_nueva() { # PUERTO
  psql "$(url "$1" supabase_admin postgres)" -X -q -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS moneo WITH (FORCE)" -c "DROP ROLE IF EXISTS moneo_app" \
    -c "CREATE DATABASE moneo OWNER postgres" || return 1
  psql "$(url "$1" supabase_admin moneo)" -X -q -v ON_ERROR_STOP=1 \
    -c "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role" \
    -c "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role" \
    -c "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role"
}
q() { psql "$1" -X -q -A -t -v ON_ERROR_STOP=1 "${@:2}" | sin_cr; } # q URL -c "SQL"

echo "Postgres de las pruebas: arrancando los dos contenedores…"
arranca "$CONT_ORIGEN" && arranca "$CONT_DESTINO" || { echo "no se pudieron arrancar los contenedores"; exit 2; }
P_O=$(puerto_de "$CONT_ORIGEN"); P_D=$(puerto_de "$CONT_DESTINO")
[ -n "$P_O" ] && [ -n "$P_D" ] || { echo "no se obtuvo el puerto de los contenedores"; exit 2; }
ADM_O=$(url "$P_O" supabase_admin postgres); ADM_D=$(url "$P_D" supabase_admin postgres)
hasta 90 lista "$ADM_O" && hasta 90 lista "$ADM_D" || { echo "los contenedores no respondieron a tiempo"; exit 2; }
roles_supabase "$P_O" && roles_supabase "$P_D" || { echo "no se pudieron crear los roles de la imitación de Supabase"; exit 2; }
base_nueva "$P_O" || { echo "no se pudo crear la base de origen"; exit 2; }
PG_O=$(url "$P_O" postgres moneo)   # origen, como postgres
PG_D=$(url "$P_D" postgres moneo)   # destino, como postgres
echo "   servidor del origen: $(q "$ADM_O" -c "SHOW server_version")"

# ---------- origen: las 9 migraciones con psql -f (no con Prisma) y una _prisma_migrations hecha a mano ----------
aplicar_migraciones() { # URL: la tabla de Prisma ANTES de la primera; una fila por migración aplicada
  psql "$1" -X -q -v ON_ERROR_STOP=1 -c 'CREATE TABLE "_prisma_migrations" (
      id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz, migration_name varchar(255) NOT NULL,
      logs text, rolled_back_at timestamptz, started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)' || return 1
  local d n
  for d in "$RAIZ"/prisma/migrations/2*/; do
    n=$(basename "$d")
    psql "$1" -X -q -v ON_ERROR_STOP=1 -f "$d/migration.sql" > /dev/null || { echo "   la migración $n falló"; return 1; }
    psql "$1" -X -q -v ON_ERROR_STOP=1 -c "INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count)
      VALUES (gen_random_uuid()::text, repeat('0', 64), now(), '$n', 1)" || return 1
  done
}
aplicar_migraciones "$PG_O" || { echo "no se pudieron aplicar las migraciones al origen"; exit 2; }
igual "origen: las 9 migraciones quedaron aplicadas" 9 "$(q "$PG_O" -c 'SELECT count(*) FROM _prisma_migrations')"

PA=aaaaaaaa-0000-4000-8000-000000000001; PB=aaaaaaaa-0000-4000-8000-000000000002   # perfiles
SA=bbbbbbbb-0000-4000-8000-000000000001; SB=bbbbbbbb-0000-4000-8000-000000000002   # espacios
A1=cccccccc-0000-4000-8000-000000000001; A2=cccccccc-0000-4000-8000-000000000002; B1=cccccccc-0000-4000-8000-000000000003 # cuentas
CA=dddddddd-0000-4000-8000-000000000001; CB=dddddddd-0000-4000-8000-000000000002   # categorías
psql "$PG_O" -X -q -v ON_ERROR_STOP=1 > /dev/null << SQL || { echo "no se pudieron cargar los datos del origen"; exit 2; }
-- Dos espacios con todos los tipos de movimiento. Las cuentas cuadran con RN-05.1 (ver cada espacio).
INSERT INTO profile (id, display_name) VALUES ('$PA', 'Ana'), ('$PB', 'Beto');
INSERT INTO space (id, kind, name, created_by_id) VALUES ('$SA', 'personal', 'Espacio A', '$PA'), ('$SB', 'shared', 'Espacio B', '$PB');
INSERT INTO membership (space_id, profile_id, role) VALUES ('$SA', '$PA', 'owner'), ('$SB', '$PB', 'owner');
INSERT INTO account (id, space_id, name, type, holder_kind, holder_profile_id, opened_on, opening_balance_cents, created_by_id, updated_by_id) VALUES
  ('$A1', '$SA', 'Cuenta A1', 'checking', 'member', '$PA', '2026-10-01', 100000, '$PA', '$PA'),
  ('$A2', '$SA', 'Cuenta A2', 'cash', 'shared', NULL, '2026-10-01', 50000, '$PA', '$PA'),
  ('$B1', '$SB', 'Cuenta B1', 'savings', 'shared', NULL, '2026-10-01', 80000, '$PB', '$PB');
INSERT INTO category (id, space_id, "group", name, name_key, created_by_id, updated_by_id) VALUES
  ('$CA', '$SA', 'needs', 'Mercado', 'mercado', '$PA', '$PA'), ('$CB', '$SB', 'needs', 'Mercado', 'mercado', '$PB', '$PB');
-- Espacio A: saldos A1 = 100000 + 200000 - 30000 + 5000 - 10000 = 265000 y A2 = 50000 + 10000 - 2000 = 58000 (323000);
-- E = 150000 + 200000 - 2000 = 348000 y gastos netos = 30000 - 5000 = 25000: 348000 - 25000 = 323000. El anulado no cuenta.
INSERT INTO movement (space_id, kind, direction, amount_cents, account_id, counter_account_id, category_id, occurred_on, note, created_by_id, updated_by_id) VALUES
  ('$SA', 'income',             'inflow',  200000, '$A1', NULL,  NULL,  '2026-11-01', 'ingreso',       '$PA', '$PA'),
  ('$SA', 'expense',            'outflow',  30000, '$A1', NULL,  '$CA', '2026-11-02', 'gasto',         '$PA', '$PA'),
  ('$SA', 'refund',             'inflow',    5000, '$A1', NULL,  '$CA', '2026-11-03', 'reembolso',     '$PA', '$PA'),
  ('$SA', 'transfer',           NULL,       10000, '$A1', '$A2', NULL,  '2026-11-04', 'transferencia', '$PA', '$PA'),
  ('$SA', 'balance_adjustment', 'outflow',   2000, '$A2', NULL,  NULL,  '2026-11-05', 'ajuste',        '$PA', '$PA');
INSERT INTO movement (space_id, kind, direction, amount_cents, account_id, category_id, occurred_on, note, created_by_id, updated_by_id, voided_at, voided_by_id)
  VALUES ('$SA', 'expense', 'outflow', 7000, '$A1', '$CA', '2026-11-06', 'anulado', '$PA', '$PA', now(), '$PA');
-- Espacio B: saldo B1 = 80000 + 20000 - 5000 + 1000 = 96000; E = 80000 + 20000 + 1000 = 101000; gastos 5000: 96000.
INSERT INTO movement (space_id, kind, direction, amount_cents, account_id, category_id, occurred_on, note, created_by_id, updated_by_id) VALUES
  ('$SB', 'income',             'inflow',  20000, '$B1', NULL,  '2026-11-01', 'ingreso',          '$PB', '$PB'),
  ('$SB', 'expense',            'outflow',  5000, '$B1', '$CB', '2026-11-02', 'gasto',            '$PB', '$PB'),
  ('$SB', 'closing_adjustment', 'inflow',   1000, '$B1', NULL,  '2026-11-03', 'ajuste de cierre', '$PB', '$PB');
SQL
igual "origen: 2 espacios y 9 movimientos (uno anulado)" "2|9" "$(q "$PG_O" -c 'SELECT (SELECT count(*) FROM space) || chr(124) || (SELECT count(*) FROM movement)')"

# ---------- respaldos con el backup.sh real (clave age de prueba) ----------
age-keygen -pq -o "$T/clave.txt" > /dev/null 2>&1
RECIP=$(age-keygen -y "$T/clave.txt")
[ -n "$RECIP" ] || { echo "no se pudo generar la clave de prueba"; exit 2; }
printf '%s\n' "$RECIP" > "$T/destinatario.txt"
respaldar() { # respaldar CARPETA_SALIDA → deja el .tar.age en CARPETA_SALIDA
  env DB_URL="$PG_O" AGE_RECIPIENT="$RECIP" MANIFEST_SQL="$RAIZ/scripts/backup/manifest.sql" OUT_DIR="$1" \
    BACKUP_SIN_TLS_LOCAL=1 TMPDIR="$T/tmpbk" bash "$RAIZ/scripts/backup/backup.sh" > "$T/backup.out" 2>&1
}
respaldar "$T/bk" || { echo "backup.sh falló"; sed 's/^/      | /' "$T/backup.out" | head -n 20; exit 2; }
BK_CRLF=$(find "$T/bk" -maxdepth 1 -name 'moneo-*.tar.age' | head -n 1)

desempaca() { rm -rf "$2"; mkdir -p "$2"; age -d -i "$T/clave.txt" -o "$2.tar" "$1" && tar -C "$2" -xf "$2.tar"; } # desempaca ARCHIVO CARPETA
empaca() { # empaca CARPETA SALIDA.tar.age: public.dump + manifest.txt de la carpeta, cifrados con la clave pública
  tar -C "$1" -cf "$1.nuevo.tar" public.dump manifest.txt && age -R "$T/destinatario.txt" -o "$2" "$1.nuevo.tar"
}
desempaca "$BK_CRLF" "$T/x0"
# Lo que hace GitHub: el manifiesto con LF (backup.sh corre allí en Linux). Se vuelve a empaquetar y cifrar.
cp -r "$T/x0" "$T/xlf"; sin_cr < "$T/x0/manifest.txt" > "$T/xlf/manifest.txt"
empaca "$T/xlf" "$T/lf.tar.age"
# Un conteo alterado y, aparte, una suma alterada
cp -r "$T/xlf" "$T/xconteo"; awk -F'|' -v OFS='|' '$1 == "public.account" { $2 = $2 + 1 } { print }' "$T/xlf/manifest.txt" > "$T/xconteo/manifest.txt"
empaca "$T/xconteo" "$T/conteo.tar.age"
cp -r "$T/xlf" "$T/xsuma"; awk -F'|' -v OFS='|' '$1 == "public.movement" { split($3, a, "="); $3 = a[1] "=" (a[2] + 1) } { print }' "$T/xlf/manifest.txt" > "$T/xsuma/manifest.txt"
empaca "$T/xsuma" "$T/suma.tar.age"
# Un respaldo cuyo volcado ya trae un GRANT a anon (para c4 d): el permiso «aparece durante la restauración»
# Uno por cada uno de los tres roles de la Data API, y otro con un GRANT de columna (no de tabla).
for r in anon authenticated service_role; do
  psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "GRANT SELECT ON TABLE public.profile TO $r" || { echo "no se pudo preparar el GRANT de c4 d ($r)"; exit 2; }
  respaldar "$T/bk-$r" || { echo "backup.sh falló (GRANT a $r)"; exit 2; }
  psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "REVOKE SELECT ON TABLE public.profile FROM $r" || exit 2
done
psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "GRANT SELECT (display_name) ON TABLE public.profile TO anon" || { echo "no se pudo preparar el GRANT de columna"; exit 2; }
respaldar "$T/bk-columna" || { echo "backup.sh falló (GRANT de columna)"; exit 2; }
psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "REVOKE SELECT (display_name) ON TABLE public.profile FROM anon" || exit 2
bk_de() { find "$T/bk-$1" -maxdepth 1 -name 'moneo-*.tar.age' | head -n 1; }

# ---------- restore.sh ----------
restaurar() { # restaurar SALIDA ARCHIVO [VAR=valor …] → código de restore.sh; destino = PG_D
  local sal=$1 arch=$2; shift 2
  env MANIFEST_SQL="$RAIZ/scripts/backup/manifest.sql" TMPDIR="$T/tmpr" "$@" \
    bash "$RAIZ/scripts/backup/restore.sh" "$arch" "$T/clave.txt" "$PG_D" > "$sal" 2>&1
}
preparar() { psql "$PG_D" -X -q -v ON_ERROR_STOP=1 -f "$RAIZ/scripts/backup/preparar-destino.sql" > "${1:-/dev/null}" 2>&1; }
tablas_en() { q "$1" -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"; }
sin_secretos() { # ningún mensaje lleva la URL, la contraseña ni el servidor
  ! grep -qE "$PW|127\.0\.0\.1|postgresql://" "$1"
}
privilegios_por_defecto() { # grants por defecto a los tres roles de la Data API, en cualquier esquema
  q "$1" -c "SELECT count(*) FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a JOIN pg_roles g ON g.oid = a.grantee WHERE g.rolname IN ('anon', 'authenticated', 'service_role')"
}

# =====================================================================================================
# c1 · preparar-destino.sql
# =====================================================================================================
caso c1 "preparar el destino"
base_nueva "$P_D" || { echo "   MAL · no se pudo crear el destino"; CASO_MAL=1; }
PREP="$RAIZ/scripts/backup/preparar-destino.sql"
afirma "la imitación de Supabase deja privilegios por defecto a los tres roles (control de la prueba)" test "$(privilegios_por_defecto "$PG_D")" -gt 0
preparar "$T/c1a.out"; RC=$?
igual "preparar el destino: código 0" 0 "$RC"
preparar "$T/c1b.out"; RC=$?
igual "preparar el destino otra vez (repetible): código 0" 0 "$RC"
igual "moneo_app: sin LOGIN, superusuario, CREATEDB, CREATEROLE, herencia, BYPASSRLS ni replicación" "f|f|f|f|f|f|f" \
  "$(q "$PG_D" -c "SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolbypassrls, rolreplication FROM pg_roles WHERE rolname = 'moneo_app'")"
igual "moneo_app: los tres tiempos y la zona UTC, exactos (cuatro ajustes)" "TimeZone=UTC,idle_in_transaction_session_timeout=10s,lock_timeout=5s,statement_timeout=15s" \
  "$(q "$PG_D" -c "SELECT string_agg(c, ',' ORDER BY c COLLATE \"C\") FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole CROSS JOIN LATERAL unnest(s.setconfig) c WHERE r.rolname = 'moneo_app' AND s.setdatabase = 0")"
igual "moneo_app: USAGE y no CREATE en public" "true|false" "$(q "$PG_D" -c "SELECT has_schema_privilege('moneo_app', 'public', 'USAGE') || chr(124) || has_schema_privilege('moneo_app', 'public', 'CREATE')")"
igual "anon, authenticated y service_role: sin privilegios por defecto (de postgres, en public ni globales)" 0 "$(privilegios_por_defecto "$PG_D")"
igual "una tabla nueva de postgres en public nace sin permisos para anon" 0 "$(q "$PG_D" -c "CREATE TABLE public.zz_nueva (id int)" -c "SELECT count(*) FROM information_schema.role_table_grants WHERE table_name = 'zz_nueva' AND grantee IN ('anon', 'authenticated', 'service_role')" | tail -n 1)"
SIN_COMENTARIOS=$(grep -v '^[[:space:]]*--' "$PREP" 2> /dev/null)
igual "incluye con \\ir los tres archivos de migración, no los copia" "3" "$(printf '%s\n' "$SIN_COMENTARIOS" | grep -c '^\\ir .*\(20261117000000_default_privileges\|20261118000000_role_timeouts\|20261216000000_role_timezone\)/migration\.sql')"
afirma "no copia el contenido de las migraciones (ni ALTER DEFAULT PRIVILEGES ni ALTER ROLE)" no_tiene "$SIN_COMENTARIOS" "ALTER "
afirma "sin contraseñas ni LOGIN (solo NOLOGIN)" bash -c '! printf "%s\n" "$1" | grep -Eiq "\bpassword\b|\bLOGIN\b"' _ "$SIN_COMENTARIOS"
afirma "ON_ERROR_STOP activo" tiene "$SIN_COMENTARIOS" '\set ON_ERROR_STOP 1'
fin_caso

# =====================================================================================================
# c2 · el manifiesto de GitHub (LF) contra la salida de psql.exe (CRLF)
# =====================================================================================================
caso c2 "manifiesto con LF contra psql de Windows"
igual "el manifiesto de GitHub (LF) no tiene ningún \\r" 0 "$(tr -cd '\r' < "$T/xlf/manifest.txt" | wc -c | tr -d ' ')"
afirma "el manifiesto que dejó backup.sh en Windows sí trae \\r (control positivo)" test "$(tr -cd '\r' < "$T/x0/manifest.txt" | wc -c | tr -d ' ')" -gt 0
igual "el LF difiere del original solo en los \\r" "$(tr -d '\r' < "$T/x0/manifest.txt" | sha1sum)" "$(sha1sum < "$T/xlf/manifest.txt")"
afirma "la salida de psql.exe sí lleva \\r (si no, esta prueba no prueba nada)" test "$(psql "$PG_O" -X -q -A -t -f "$RAIZ/scripts/backup/manifest.sql" | tr -cd '\r' | wc -c | tr -d ' ')" -gt 0
base_nueva "$P_D"; preparar
restaurar "$T/c2a.out" "$T/lf.tar.age"; RC=$?
igual "restore.sh con manifiesto LF: código 0" 0 "$RC"
afirma "…y dice IGUALES" contiene "$T/c2a.out" "conteos y sumas: IGUALES"
afirma "…la salida no nombra «postgres» (el c6 de probar.sh lo prohíbe)" bash -c '! grep -qwi postgres "$1"' _ "$T/c2a.out"
afirma "…ni lleva la URL ni la contraseña" sin_secretos "$T/c2a.out"
[ "$RC" -ne 0 ] && sed 's/^/      | /' "$T/c2a.out" | head -n 20
igual "…y restauró las tablas de public" "yes" "$([ "$(tablas_en "$PG_D")" -gt 0 ] && echo yes || echo no)"
base_nueva "$P_D"; preparar
restaurar "$T/c2b.out" "$BK_CRLF"; RC=$?
igual "restore.sh con el manifiesto CRLF de Windows también da 0" 0 "$RC"
afirma "…y dice IGUALES" contiene "$T/c2b.out" "conteos y sumas: IGUALES"
fin_caso

# =====================================================================================================
# c3 · un manifiesto que no coincide
# =====================================================================================================
caso c3 "un respaldo que no coincide"
base_nueva "$P_D"; preparar
restaurar "$T/c3a.out" "$T/conteo.tar.age"; RC=$?
afirma "un conteo alterado: código distinto de 0" test "$RC" -ne 0
afirma "…y dice DIFERENCIAS" contiene "$T/c3a.out" "DIFERENCIAS"
afirma "…y no dice IGUALES" no_contiene "$T/c3a.out" "IGUALES"
afirma "…y nombra la tabla que difiere" contiene "$T/c3a.out" "public.account"
afirma "…sin imprimir sumas ni montos" no_contiene "$T/c3a.out" "_cents"
base_nueva "$P_D"; preparar
restaurar "$T/c3b.out" "$T/suma.tar.age"; RC=$?
afirma "una suma alterada: código distinto de 0" test "$RC" -ne 0
afirma "…y dice DIFERENCIAS" contiene "$T/c3b.out" "DIFERENCIAS"
afirma "…y no dice IGUALES" no_contiene "$T/c3b.out" "IGUALES"
afirma "…y nombra la tabla que difiere" contiene "$T/c3b.out" "public.movement"
afirma "…sin imprimir sumas ni montos" no_contiene "$T/c3b.out" "_cents"
afirma "…ni «=» ni «|» (nada del contenido del manifiesto)" bash -c 'test -s "$1" && test -s "$2" && ! grep -qE "[=|]" "$1" "$2"' _ "$T/c3a.out" "$T/c3b.out"
afirma "…y sin URL ni contraseña" sin_secretos "$T/c3b.out"
fin_caso

# =====================================================================================================
# c4 · un destino abierto o a medias no se da por bueno
# =====================================================================================================
caso c4 "el destino se comprueba antes y después"
# (a) sin moneo_app
base_nueva "$P_D"
restaurar "$T/c4a.out" "$T/lf.tar.age"; RC=$?
afirma "(a) sin moneo_app: código distinto de 0" test "$RC" -ne 0
afirma "(a) …dice que falta el rol y que fue ANTES de restaurar" bash -c "grep -F 'antes de restaurar' '$T/c4a.out' | grep -qF 'no existe el rol moneo_app'"
igual "(a) …y no creó ninguna tabla" 0 "$(tablas_en "$PG_D")"
afirma "(a) …sin URL ni contraseña" sin_secretos "$T/c4a.out"
# (b) con el rol, pero sin tiempos (los privilegios por defecto sí están cerrados)
base_nueva "$P_D"
psql "$PG_D" -X -q -v ON_ERROR_STOP=1 -c "CREATE ROLE moneo_app NOLOGIN" \
  -f "$RAIZ/prisma/migrations/20261117000000_default_privileges/migration.sql" || { echo "   MAL · no se pudo armar el estado (b)"; CASO_MAL=1; }
restaurar "$T/c4b.out" "$T/lf.tar.age"; RC=$?
afirma "(b) rol sin tiempos: código distinto de 0" test "$RC" -ne 0
afirma "(b) …dice que faltan los tiempos límite, ANTES de restaurar" bash -c "grep -F 'antes de restaurar' '$T/c4b.out' | grep -qF 'tiempos límite'"
afirma "(b) …y no menciona los privilegios por defecto (que están cerrados)" no_contiene "$T/c4b.out" "privilegios por defecto"
igual "(b) …y no creó ninguna tabla" 0 "$(tablas_en "$PG_D")"
afirma "(b) …sin URL ni contraseña" sin_secretos "$T/c4b.out"
# (b2) solo dos de los tres tiempos; (b3) los tres, pero uno con otro valor
for v in "b2|-c|ALTER ROLE moneo_app SET lock_timeout = '5s'|-c|ALTER ROLE moneo_app SET statement_timeout = '15s'" \
         "b3|-c|ALTER ROLE moneo_app SET lock_timeout = '6s'|-c|ALTER ROLE moneo_app SET statement_timeout = '15s'|-c|ALTER ROLE moneo_app SET idle_in_transaction_session_timeout = '10s'|-c|ALTER ROLE moneo_app SET timezone = 'UTC'"; do
  IFS='|' read -r -a parte <<< "$v"
  nombre=${parte[0]}
  base_nueva "$P_D"
  psql "$PG_D" -X -q -v ON_ERROR_STOP=1 -c "CREATE ROLE moneo_app NOLOGIN" "${parte[@]:1}" \
    -f "$RAIZ/prisma/migrations/20261117000000_default_privileges/migration.sql" || { echo "   MAL · no se pudo armar el estado ($nombre)"; CASO_MAL=1; }
  restaurar "$T/c4$nombre.out" "$T/lf.tar.age"; RC=$?
  afirma "($nombre) tiempos incompletos o distintos: código distinto de 0" test "$RC" -ne 0
  afirma "($nombre) …dice que los tiempos límite no son los exactos, ANTES de restaurar" linea_con "$T/c4$nombre.out" "antes de restaurar" "tiempos límite"
  igual "($nombre) …y no creó ninguna tabla" 0 "$(tablas_en "$PG_D")"
done
# (b4) F5-07d3 [c17]: los tres tiempos exactos pero SIN la zona del rol: se rechaza antes de restaurar y por la zona,
# no por los tiempos (que están bien).
base_nueva "$P_D"
psql "$PG_D" -X -q -v ON_ERROR_STOP=1 -c "CREATE ROLE moneo_app NOLOGIN" -c "ALTER ROLE moneo_app SET lock_timeout = '5s'" \
  -c "ALTER ROLE moneo_app SET statement_timeout = '15s'" -c "ALTER ROLE moneo_app SET idle_in_transaction_session_timeout = '10s'" \
  -f "$RAIZ/prisma/migrations/20261117000000_default_privileges/migration.sql" || { echo "   MAL · no se pudo armar el estado (b4)"; CASO_MAL=1; }
restaurar "$T/c4b4.out" "$T/lf.tar.age"; RC=$?
afirma "(b4) tiempos bien y sin zona: código distinto de 0" test "$RC" -ne 0
afirma "(b4) …dice que la zona horaria no es UTC, ANTES de restaurar" linea_con "$T/c4b4.out" "antes de restaurar" "zona horaria"
afirma "(b4) …y no menciona los tiempos límite (que están bien)" no_contiene "$T/c4b4.out" "tiempos límite"
igual "(b4) …y no creó ninguna tabla" 0 "$(tablas_en "$PG_D")"
afirma "(b4) …sin URL ni contraseña" sin_secretos "$T/c4b4.out"
# (b5) la zona puesta en otro valor también se rechaza
base_nueva "$P_D"; preparar
psql "$PG_D" -X -q -v ON_ERROR_STOP=1 -c "ALTER ROLE moneo_app SET timezone = 'America/Bogota'" || { echo "   MAL · no se pudo armar el estado (b5)"; CASO_MAL=1; }
restaurar "$T/c4b5.out" "$T/lf.tar.age"; RC=$?
afirma "(b5) zona distinta de UTC: código distinto de 0" test "$RC" -ne 0
afirma "(b5) …dice que la zona horaria no es UTC, ANTES de restaurar" linea_con "$T/c4b5.out" "antes de restaurar" "zona horaria"
igual "(b5) …y no creó ninguna tabla" 0 "$(tablas_en "$PG_D")"
# (c) con el rol y los tiempos, pero con los privilegios por defecto de Supabase abiertos
base_nueva "$P_D"
psql "$PG_D" -X -q -v ON_ERROR_STOP=1 -c "CREATE ROLE moneo_app NOLOGIN" -c "ALTER ROLE moneo_app SET lock_timeout = '5s'" \
  -c "ALTER ROLE moneo_app SET statement_timeout = '15s'" -c "ALTER ROLE moneo_app SET idle_in_transaction_session_timeout = '10s'" \
  -c "ALTER ROLE moneo_app SET timezone = 'UTC'" \
  || { echo "   MAL · no se pudo armar el estado (c)"; CASO_MAL=1; }
restaurar "$T/c4c.out" "$T/lf.tar.age"; RC=$?
afirma "(c) con privilegios por defecto abiertos: código distinto de 0" test "$RC" -ne 0
afirma "(c) …dice que hay privilegios por defecto, ANTES de restaurar" bash -c "grep -F 'antes de restaurar' '$T/c4c.out' | grep -qF 'privilegios por defecto'"
afirma "(c) …y no menciona los tiempos (que están bien)" no_contiene "$T/c4c.out" "tiempos límite"
igual "(c) …y no creó ninguna tabla" 0 "$(tablas_en "$PG_D")"
afirma "(c) …sin URL ni contraseña" sin_secretos "$T/c4c.out"
# (c2) los privilegios por defecto GLOBALES (sin IN SCHEMA) también cuentan
base_nueva "$P_D"; preparar
psql "$PG_D" -X -q -v ON_ERROR_STOP=1 -c "ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT SELECT ON TABLES TO anon" \
  || { echo "   MAL · no se pudo armar el estado (c2)"; CASO_MAL=1; }
restaurar "$T/c4c2.out" "$T/lf.tar.age"; RC=$?
afirma "(c2) privilegio por defecto global a anon: código distinto de 0" test "$RC" -ne 0
igual "(c2) …y no creó ninguna tabla" 0 "$(tablas_en "$PG_D")"
afirma "(c2) …dice que hay privilegios por defecto" contiene "$T/c4c2.out" "privilegios por defecto"
# (d) preparado, pero un GRANT a anon llega con la restauración: falla la SEGUNDA comprobación
for r in anon authenticated service_role columna; do
  [ -n "$(bk_de "$r")" ] || { echo "   MAL · (d $r) no hay respaldo con ese GRANT"; CASO_MAL=1; continue; }
  base_nueva "$P_D"; preparar || { echo "   MAL · (d $r) preparar falló"; CASO_MAL=1; }
  restaurar "$T/c4d-$r.out" "$(bk_de "$r")"; RC=$?
  afirma "(d $r) un permiso que aparece al restaurar: código distinto de 0" test "$RC" -ne 0
  afirma "(d $r) …dice que hay permisos de tabla, DESPUÉS de restaurar" linea_con "$T/c4d-$r.out" "después de restaurar" "permisos de tabla"
  afirma "(d $r) …y no dice IGUALES" no_contiene "$T/c4d-$r.out" "IGUALES"
  afirma "(d $r) …sin URL ni contraseña" sin_secretos "$T/c4d-$r.out"
done
# (e) ensayo en un Postgres vacío: la comprobación se omite y se avisa
base_nueva "$P_D"
restaurar "$T/c4e.out" "$T/lf.tar.age" CREATE_MISSING_ROLES=1; RC=$?
igual "(e) CREATE_MISSING_ROLES=1 sobre un destino vacío: código 0" 0 "$RC"
afirma "(e) …avisa que la comprobación se omite" contiene "$T/c4e.out" "se omite la comprobación del destino"
afirma "(e) …y dice IGUALES" contiene "$T/c4e.out" "conteos y sumas: IGUALES"
# (f) destino inalcanzable (puerto cerrado) y clave equivocada: abortan sin filtrar la URL ni la contraseña
env MANIFEST_SQL="$RAIZ/scripts/backup/manifest.sql" TMPDIR="$T/tmpr" \
  bash "$RAIZ/scripts/backup/restore.sh" "$T/lf.tar.age" "$T/clave.txt" "$(url 1 postgres moneo)" > "$T/c4f.out" 2>&1; RC=$?
afirma "(f) destino inalcanzable: código distinto de 0" test "$RC" -ne 0
afirma "(f) …con el mensaje de que no se pudo comprobar" contiene "$T/c4f.out" "no se pudo comprobar el destino"
afirma "(f) …sin URL ni contraseña" sin_secretos "$T/c4f.out"
age-keygen -o "$T/otra.txt" > /dev/null 2>&1
base_nueva "$P_D"; preparar
env MANIFEST_SQL="$RAIZ/scripts/backup/manifest.sql" TMPDIR="$T/tmpr" \
  bash "$RAIZ/scripts/backup/restore.sh" "$T/lf.tar.age" "$T/otra.txt" "$PG_D" > "$T/c4g.out" 2>&1; RC=$?
afirma "(g) clave equivocada: código distinto de 0 y sin tablas" test "$RC" -ne 0
igual "(g) …no creó ninguna tabla" 0 "$(tablas_en "$PG_D")"
afirma "(g) …sin URL ni contraseña" sin_secretos "$T/c4g.out"
# toda salida de c2 a c4: sin URL ni contraseña y sin la palabra postgres (el c6 de probar.sh)
for o in "$T"/c2*.out "$T"/c3*.out "$T"/c4*.out; do
  afirma "$(basename "$o"): sin URL ni contraseña, sin «postgres»" bash -c 'test -n "$2" && ! grep -qwi postgres "$1" && ! grep -qF -e "$2" -e 127.0.0.1 -e postgresql:// "$1"' _ "$o" "$PW"
done
fin_caso

# =====================================================================================================
# c5 · RN-05.1 por SQL
# =====================================================================================================
caso c5 "invariante.sql"
INV="$RAIZ/scripts/backup/invariante.sql"
CORRER="$RAIZ/scripts/supabase-real/correr-sql.sh"
inv() { psql "$1" -X -q -A -t -f "$INV" 2> /dev/null | sin_cr; }
afirma "el archivo existe, con ON_ERROR_STOP" bash -c "grep -q '^\\\\set ON_ERROR_STOP 1' '$INV'"
afirma "…y de solo lectura (default_transaction_read_only = on)" bash -c "grep -Eq '^SET default_transaction_read_only = on;' '$INV'"
SANA=$(inv "$PG_O")
echo "   · sana: $SANA"
afirma "datos sanos: RESUMEN ok" bash -c "printf '%s\n' '$SANA' | grep -qF 'RESUMEN ok'"
afirma "…con 2 espacios revisados" bash -c "printf '%s\n' '$SANA' | grep -qF 'espacios: 2'"
afirma "…y 0 descuadrados" bash -c "printf '%s\n' '$SANA' | grep -qF 'descuadrados: 0'"
igual "…en una sola fila" 1 "$(printf '%s\n' "$SANA" | grep -c .)"
afirma "…sin ids ni montos" bash -c "! printf '%s\n' '$SANA' | grep -Eq '[0-9a-f]{8}-[0-9a-f]{4}|323000|265000|96000'"
afirma "compatible con correr-sql.sh hook: código 0 con datos sanos" env DB="$PG_O" sh "$CORRER" "$INV" hook
# una cuenta con movimientos, marcada como borrada por SQL: 1 descuadrado (el espacio A; el B sigue bien)
psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "UPDATE account SET deleted_at = now() WHERE id = '$A1'"
MAL=$(inv "$PG_O")
echo "   · con una cuenta borrada: $MAL"
afirma "una cuenta con movimientos borrada por SQL: RESUMEN FALLA" bash -c "printf '%s\n' '$MAL' | grep -qF 'RESUMEN FALLA'"
afirma "…con 2 espacios y 1 descuadrado" bash -c "printf '%s\n' '$MAL' | grep -qF 'espacios: 2' && printf '%s\n' '$MAL' | grep -qF 'descuadrados: 1'"
afirma "…y no dice ok" bash -c "! printf '%s\n' '$MAL' | grep -qF 'RESUMEN ok'"
afirma "compatible con correr-sql.sh hook: FALLA sale con código distinto de 0" bash -c "! env DB='$PG_O' sh '$CORRER' '$INV' hook"
psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "UPDATE account SET deleted_at = NULL WHERE id = '$A1'"
igual "(la prueba deja el origen como estaba)" "RESUMEN ok" "$(inv "$PG_O" | cut -c1-10)"
# el espacio B tiene UNA cuenta: borrada, sus sumas quedan sin filas (NULL sin COALESCE) y debe contar como descuadrado
psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "UPDATE account SET deleted_at = now() WHERE id = '$B1'"
SOLOB=$(inv "$PG_O")
tiene "$SOLOB" "descuadrados: 1" && echo "   ok · borrar la única cuenta de B: 1 descuadrado (sumas vacías no se cuelan)" || { echo "   MAL · borrar la única cuenta de B (obtenido «$SOLOB»)"; CASO_MAL=1; }
psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "UPDATE account SET deleted_at = now() WHERE id = '$A1'"
tiene "$(inv "$PG_O")" "descuadrados: 2" && echo "   ok · borrar A1 y B1: 2 descuadrados" || { echo "   MAL · borrar A1 y B1"; CASO_MAL=1; }
psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "UPDATE account SET deleted_at = NULL WHERE id IN ('$A1', '$B1')"
# un espacio sin cuentas ni movimientos cuadra (0 = 0)
psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "INSERT INTO space (id, kind, name, created_by_id) VALUES ('bbbbbbbb-0000-4000-8000-000000000003', 'personal', 'Sin cuentas', '$PA')" \
  || { echo "   MAL · no se pudo armar el espacio sin cuentas"; CASO_MAL=1; }
tiene "$(inv "$PG_O")" "RESUMEN ok · espacios: 3" && echo "   ok · un espacio vacío cuadra" || { echo "   MAL · un espacio vacío debe cuadrar"; CASO_MAL=1; }
psql "$PG_O" -X -q -v ON_ERROR_STOP=1 -c "DELETE FROM space WHERE id = 'bbbbbbbb-0000-4000-8000-000000000003'"
# solo lectura de verdad: el mismo archivo con una escritura al final no puede escribir
{ cat "$INV"; echo "CREATE TABLE zz_escritura (id int);"; } > "$T/inv-escribe.sql"
afirma "solo lectura: una escritura añadida al archivo falla" bash -c '! psql "$1" -X -q -v ON_ERROR_STOP=1 -f "$2" > /dev/null 2>&1' _ "$PG_O" "$T/inv-escribe.sql"
afirma "…y la tabla no se creó" test "$(q "$PG_O" -c "SELECT count(*) FROM pg_tables WHERE tablename = 'zz_escritura'")" = 0
psql "$PG_O" -X -q -c "DROP TABLE IF EXISTS zz_escritura" > /dev/null 2>&1
# correr-sql.sh: control positivo (los negativos, FALLA y SIN DATOS, están arriba)
env DB="$PG_O" sh "$CORRER" "$INV" hook > /dev/null 2>&1 && echo "   ok · (control) correr-sql.sh sano da 0" || { echo "   MAL · correr-sql.sh sano debía dar 0"; CASO_MAL=1; }
# 0 espacios: el esquema existe pero no hay filas
base_nueva "$P_D"
aplicar_migraciones "$PG_D" || { echo "   MAL · no se pudieron aplicar las migraciones al destino vacío"; CASO_MAL=1; }
VACIA=$(inv "$PG_D")
echo "   · sin espacios: $VACIA"
afirma "0 espacios: RESUMEN SIN DATOS" bash -c "printf '%s\n' '$VACIA' | grep -qF 'RESUMEN SIN DATOS'"
afirma "…y dice que no prueba nada" bash -c "printf '%s\n' '$VACIA' | grep -qF 'no prueba nada'"
afirma "…y no dice ok" bash -c "! printf '%s\n' '$VACIA' | grep -qF 'RESUMEN ok'"
afirma "compatible con correr-sql.sh hook: SIN DATOS sale con código distinto de 0" bash -c "! env DB='$PG_D' sh '$CORRER' '$INV' hook"
fin_caso

echo
if [ "$FALLOS" -eq 0 ]; then echo "TODO EN VERDE (c1 a c5)"; exit 0; else echo "FALLARON $FALLOS caso(s)"; exit 1; fi
