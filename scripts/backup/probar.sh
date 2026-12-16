#!/usr/bin/env bash
# Moneo · pruebas L del respaldo (F5-07b, casos 1 a 7 de casos.md). MANUAL: no corre en el CI ni en `pnpm test`.
#
# Requisitos: Supabase local (stack mínimo, 54322) y el Postgres 17 nativo (5432), pg_dump 17 y age 1.4.0
# en el PATH (en Windows se agrega «C:\Program Files\PostgreSQL\17\bin» si existe), node, tar, sha1sum.
# Nunca toca staging, prod ni B2: la subida se prueba contra un B2 falso local (127.0.0.1).
#
# Uso (desde cualquier carpeta): bash scripts/backup/probar.sh
# Imprime un resumen por caso (`c1 OK` …) y termina con código ≠ 0 si alguno falla.
#
# Datos de prueba en Supabase local (se quitan en el trap): public.zz_prueba_manifiesto,
# signup_invite.zz_prueba_manifiesto (para que el esquema signup_invite tenga una tabla que el
# manifiesto deba listar) y los usuarios de auth con correo «*.f507b.invalid». La restauración del caso 3
# va a la base desechable moneo_restore_f507b del Postgres nativo, que se crea y se borra aquí.
set -uo pipefail

RAIZ=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
[ -d "/c/Program Files/PostgreSQL/17/bin" ] && PATH="/c/Program Files/PostgreSQL/17/bin:$PATH"
export PGCLIENTENCODING=UTF8

SUPA="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
NAT_ADMIN="postgresql://moneo_test_owner:desechable-local-5432@127.0.0.1:5432/postgres"
NAT_RESTORE="postgresql://moneo_test_owner:desechable-local-5432@127.0.0.1:5432/moneo_restore_f507b"
B2_ID_PRUEBA="idprueba000b2"
B2_CLAVE_PRUEBA="K0-clave-b2-de-prueba-9f3a1c"
CORREO1="uno.f507b.invalid"
CORREO2="dos.f507b.invalid"
CORREO3="tres.f507b.invalid"

for h in pg_dump pg_restore psql age age-keygen node tar sha1sum; do
  command -v "$h" > /dev/null 2>&1 || { echo "falta $h en el PATH"; exit 2; }
done
case "$(age --version)" in *1.4.0*) ;; *) echo "se necesita age 1.4.0"; exit 2 ;; esac
case "$(pg_dump --version)" in *" 17."*) ;; *) echo "se necesita pg_dump 17"; exit 2 ;; esac

T=$(mktemp -d)
mkdir -p "$T/tmpbk" "$T/fake-age" "$T/fake-pgdump"
B2_PID=""
FALLOS=0
# F5-07d3 [c33]: lista de roles del Postgres nativo ANTES del caso 3 (solo se llena si se llegó a él).
ROLES_ANTES=""
ROLES_ANTES_GUARDADOS=""
roles_nativos() { psql "$NAT_ADMIN" -X -q -A -t -c "SELECT rolname FROM pg_roles ORDER BY rolname COLLATE \"C\"" | tr -d '\r'; }

limpiar() {
  [ -n "$B2_PID" ] && kill "$B2_PID" 2> /dev/null
  psql "$SUPA" -X -q -c "DROP TABLE IF EXISTS public.zz_prueba_manifiesto, public.zz_prueba_nueva, signup_invite.zz_prueba_manifiesto" \
    -c "DELETE FROM auth.users WHERE email LIKE '%.f507b.invalid'" \
    -c "DELETE FROM signup_gate.allowed_email WHERE email = 'gate.f507b.invalid'" > /dev/null 2>&1
  psql "$NAT_ADMIN" -X -q -c "DROP DATABASE IF EXISTS moneo_restore_f507b" > /dev/null 2>&1
  # F5-07d3 [c33]: restore.sh con CREATE_MISSING_ROLES=1 crea roles vacíos en el Postgres nativo (es de todo el servidor,
  # no de la base) y borrar la base no los quita. Se borran DESPUÉS de la base, y solo los que no estaban antes del caso 3.
  local sobran="" r estado=0
  if [ -n "$ROLES_ANTES_GUARDADOS" ]; then
    sobran=$(LC_ALL=C comm -13 <(printf '%s\n' "$ROLES_ANTES") <(roles_nativos))
    for r in $sobran; do
      psql "$NAT_ADMIN" -X -q -v ON_ERROR_STOP=1 -c "DROP ROLE IF EXISTS \"$r\"" > /dev/null 2>&1 \
        || { echo "AVISO: no se pudo borrar el rol sobrante «$r» (¿algo depende de él?)"; estado=1; }
    done
    if [ -n "$(LC_ALL=C comm -13 <(printf '%s\n' "$ROLES_ANTES") <(roles_nativos))" ]; then
      echo "FALLA c33: el Postgres nativo quedó con roles que no estaban antes"; estado=1
    else
      echo "c33 OK: el Postgres nativo no quedó con roles nuevos"
    fi
  fi
  rm -rf "$T"
  [ "$estado" -eq 0 ] || exit 1
}
trap limpiar EXIT

sup() { psql "$SUPA" -X -q -A -t -v ON_ERROR_STOP=1 "$@"; }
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
no_vacio() { [ -n "$1" ]; }

# ---------- clave de prueba (age poscuántica, como en producción) ----------
age-keygen -pq -o "$T/clave.txt" > /dev/null 2>&1
RECIP=$(age-keygen -y "$T/clave.txt")
PRIV=$(grep -h '^AGE-SECRET-KEY' "$T/clave.txt")
[ -n "$RECIP" ] && [ -n "$PRIV" ] || { echo "no se pudo generar la clave de prueba"; exit 2; }

# ---------- B2 falso ----------
cat > "$T/b2.mjs" << 'EOF'
import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
const [, , archivoPuerto, archivoLog, modo, archivoSubida] = process.argv;
const log = (s) => fs.appendFileSync(archivoLog, s + "\n");
const srv = http.createServer((req, res) => {
  const trozos = [];
  req.on("data", (c) => trozos.push(c));
  req.on("end", () => {
    const cuerpo = Buffer.concat(trozos);
    const base = `http://127.0.0.1:${srv.address().port}`;
    const json = (codigo, o) => { res.writeHead(codigo, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (req.url.endsWith("/b2_authorize_account")) {
      log("authorize");
      const esperado = "Basic " + Buffer.from(process.env.B2_ID + ":" + process.env.B2_CLAVE).toString("base64");
      if (req.headers.authorization !== esperado) return json(401, {});
      return json(200, { apiUrl: base, authorizationToken: "tok-b2-falso", allowed: { bucketId: modo === "sin-bucket" ? null : "bucket-falso" } });
    }
    if (req.url.endsWith("/b2_get_upload_url")) {
      log("get_upload_url");
      if (req.headers.authorization !== "tok-b2-falso" || !String(cuerpo).includes("bucket-falso")) return json(401, {});
      return json(200, { uploadUrl: base + "/subir", authorizationToken: "tok-subida-falso" });
    }
    if (req.url === "/subir") {
      log(`upload ${req.headers["x-bz-file-name"]} ${req.headers["content-type"]} ${req.headers["x-bz-content-sha1"]}`);
      fs.writeFileSync(archivoSubida, cuerpo);
      const sha = crypto.createHash("sha1").update(cuerpo).digest("hex");
      if (req.headers["authorization"] !== "tok-subida-falso") return json(401, {});
      if (modo === "sube500") return json(500, {});
      return json(200, { fileName: req.headers["x-bz-file-name"], contentSha1: modo === "sha-malo" ? "0".repeat(40) : sha });
    }
    json(404, {});
  });
});
srv.listen(0, "127.0.0.1", () => fs.writeFileSync(archivoPuerto, String(srv.address().port)));
EOF

b2_arranca() { # modo
  rm -f "$T/b2.puerto" "$T/b2.log" "$T/b2.subida"; : > "$T/b2.log"
  B2_ID="$B2_ID_PRUEBA" B2_CLAVE="$B2_CLAVE_PRUEBA" node "$T/b2.mjs" "$T/b2.puerto" "$T/b2.log" "$1" "$T/b2.subida" &
  B2_PID=$!
  hasta 15 test -s "$T/b2.puerto" || { echo "el B2 falso no arrancó"; exit 2; }
  B2_URL="http://127.0.0.1:$(cat "$T/b2.puerto")"
}
b2_para() { [ -n "$B2_PID" ] && kill "$B2_PID" 2> /dev/null; B2_PID=""; }
b2_llamadas() { sin_cr < "$T/b2.log" | grep -c . ; }

subir() { # subir SALIDA ARCHIVO [VAR=valor …]
  local sal=$1 arch=$2; shift 2
  env B2_KEY_ID="$B2_ID_PRUEBA" B2_APP_KEY="$B2_CLAVE_PRUEBA" B2_API_URL="$B2_URL" TMPDIR="$T/tmpbk" "$@" bash "$RAIZ/scripts/backup/subir.sh" "$arch" > "$sal" 2>&1
}

# ---------- ejecutar backup.sh ----------
OUT=""
nuevo_out() { OUT="$T/out-$1"; mkdir -p "$OUT"; }
bk() { # bk SALIDA [VAR=valor …]: entorno base de pruebas; los VAR=valor del final mandan
  local sal=$1; shift
  env DB_URL="$SUPA" AGE_RECIPIENT="$RECIP" MANIFEST_SQL="$RAIZ/scripts/backup/manifest.sql" OUT_DIR="$OUT" \
    BACKUP_SIN_TLS_LOCAL=1 INCLUDE_AUTH=1 TMPDIR="$T/tmpbk" "$@" \
    bash "$RAIZ/scripts/backup/backup.sh" > "$sal" 2>&1
}
archivos_en() { find "$1" -maxdepth 1 -type f | wc -l | tr -d ' '; }
temporales_en() { find "$T/tmpbk" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' '; }

# filas de datos de una tabla dentro de un dump custom (cuenta las líneas del COPY)
filas_copy() { # dump tabla
  pg_restore -f - --data-only "$1" 2> /dev/null | sin_cr \
    | awk -v t="$2" 'index($0, "COPY " t " ") == 1 { d = 1; next } d && $0 == "\\." { d = 0 } d { n++ } END { print n + 0 }'
}
# valor de una línea del manifiesto: campo 2 (conteo) o 3 (sumas) de «esquema.tabla|conteo|sumas»
campo() { # archivo tabla n
  sin_cr < "$1" | awk -F'|' -v t="$2" -v n="$3" '$1 == t { print $n }'
}
linea() { sin_cr < "$1" | grep -F -x -- "$2"; }

# ---------- datos de prueba en Supabase local ----------
sup -c "DROP TABLE IF EXISTS public.zz_prueba_manifiesto, signup_invite.zz_prueba_manifiesto" \
  -c "CREATE TABLE public.zz_prueba_manifiesto (id int PRIMARY KEY, monto_cents bigint)" \
  -c "INSERT INTO public.zz_prueba_manifiesto VALUES (1, 100), (2, 250), (3, 7)" \
  -c "CREATE TABLE signup_invite.zz_prueba_manifiesto (id int PRIMARY KEY, saldo_cents bigint)" \
  -c "INSERT INTO signup_invite.zz_prueba_manifiesto VALUES (1, 40), (2, 2)" \
  -c "DELETE FROM auth.users WHERE email LIKE '%.f507b.invalid'" \
  || { echo "no se pudo preparar Supabase local"; exit 2; }
usuario() { # correo
  sup -c "WITH u AS (INSERT INTO auth.users (id, instance_id, aud, role, email) VALUES (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '$1') RETURNING id)
          INSERT INTO auth.identities (provider_id, user_id, identity_data, provider) SELECT '$1', id, jsonb_build_object('sub', id::text), 'email' FROM u"
}
usuario "$CORREO1"; usuario "$CORREO2"
sup -c "INSERT INTO signup_gate.allowed_email (email) VALUES ('gate.f507b.invalid') ON CONFLICT DO NOTHING" > /dev/null 2>&1

REAL_AGE=$(command -v age)
REAL_PGDUMP=$(command -v pg_dump)
REAL_PSQL=$(command -v psql)

# =====================================================================================================
# c1 · una sola foto con Auth: filas insertadas DURANTE la espera no entran ni al dump ni al manifiesto
# =====================================================================================================
caso c1 "una sola foto con Auth"
nuevo_out c1
INI_ZZ=$(sup -c "SELECT count(*) FROM public.zz_prueba_manifiesto" | sin_cr)
INI_USERS=$(sup -c "SELECT count(*) FROM auth.users" | sin_cr)
bk "$T/c1.out" BACKUP_ESPERA_TRAS_MANIFIESTO=10 &
C1_PID=$!
hasta 60 grep -q "manifiesto listo" "$T/c1.out" || { echo "   MAL · el respaldo no llegó a la espera"; CASO_MAL=1; }
# la foto ya está tomada: estas filas son «posteriores» y NO deben aparecer en el archivo
sup -c "INSERT INTO public.zz_prueba_manifiesto VALUES (4, 1000), (5, 1000)"
usuario "$CORREO3"
wait "$C1_PID"; C1_RC=$?
igual "el respaldo termina con 0" 0 "$C1_RC"
igual "queda un solo archivo en OUT_DIR" 1 "$(archivos_en "$OUT")"
C1_ARCH=$(find "$OUT" -maxdepth 1 -name 'moneo-*.tar.age' | head -n 1)
afirma "el nombre es moneo-<AAAAMMDDTHHMMSSZ>.tar.age" bash -c "basename '$C1_ARCH' | grep -Eq '^moneo-[0-9]{8}T[0-9]{6}Z\.tar\.age$'"
mkdir -p "$T/c1x"
age -d -i "$T/clave.txt" -o "$T/c1.tar" "$C1_ARCH" && tar -C "$T/c1x" -xf "$T/c1.tar"
igual "el tar trae exactamente 4 archivos" "auth.dump manifest-auth.txt manifest.txt public.dump" "$(tar -tf "$T/c1.tar" | sin_cr | sort | tr '\n' ' ' | sed 's/ $//')"
afirma "el manifiesto lista public._prisma_migrations con filas" test "$(campo "$T/c1x/manifest.txt" public._prisma_migrations 2)" -gt 0
afirma "signup_gate.allowed_email tiene filas (la igualdad con el dump no es 0 = 0)" test "$(campo "$T/c1x/manifest.txt" signup_gate.allowed_email 2)" -gt 0
afirma "public.dump trae el esquema (no solo datos)" bash -c "pg_restore -l '$T/c1x/public.dump' | grep -qE ' TABLE public account( |$)'"
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) echo "   (permisos 600 no comprobables en Windows; sí en Linux)" ;;
  *) afirma "los permisos del archivo son 600 (umask 077)" test "$(stat -c %a "$C1_ARCH")" = "600" ;;
esac
afirma "el manifiesto lista signup_gate.allowed_email" no_vacio "$(campo "$T/c1x/manifest.txt" signup_gate.allowed_email 2)"
afirma "el manifiesto lista signup_invite.zz_prueba_manifiesto" no_vacio "$(campo "$T/c1x/manifest.txt" signup_invite.zz_prueba_manifiesto 2)"
igual "el dump de public trae los datos de _prisma_migrations" "$(campo "$T/c1x/manifest.txt" public._prisma_migrations 2)" "$(filas_copy "$T/c1x/public.dump" public._prisma_migrations)"
igual "el dump de signup_gate trae sus filas (manifiesto = dump)" "$(campo "$T/c1x/manifest.txt" signup_gate.allowed_email 2)" "$(filas_copy "$T/c1x/public.dump" signup_gate.allowed_email)"
igual "el dump de signup_invite trae sus filas (manifiesto = dump)" 2 "$(filas_copy "$T/c1x/public.dump" signup_invite.zz_prueba_manifiesto)"
# misma foto: lo insertado durante la espera no está ni en el manifiesto ni en el dump
igual "manifiesto: filas de zz_prueba_manifiesto = las de antes de la espera" "$INI_ZZ" "$(campo "$T/c1x/manifest.txt" public.zz_prueba_manifiesto 2)"
igual "dump: filas de zz_prueba_manifiesto = las de antes de la espera" "$INI_ZZ" "$(filas_copy "$T/c1x/public.dump" public.zz_prueba_manifiesto)"
igual "el manifiesto suma los centavos de antes de la espera" "monto_cents=357" "$(campo "$T/c1x/manifest.txt" public.zz_prueba_manifiesto 3)"
igual "auth.dump: filas de auth.users = manifest-auth (misma foto)" "$(campo "$T/c1x/manifest-auth.txt" auth.users 2)" "$(filas_copy "$T/c1x/auth.dump" auth.users)"
igual "auth.dump: filas de auth.identities = manifest-auth (misma foto)" "$(campo "$T/c1x/manifest-auth.txt" auth.identities 2)" "$(filas_copy "$T/c1x/auth.dump" auth.identities)"
igual "auth.users del archivo = los de antes de la espera" "$INI_USERS" "$(filas_copy "$T/c1x/auth.dump" auth.users)"
afirma "la prueba sí insertó en vivo después de la foto" test "$(sup -c "SELECT count(*) FROM auth.users" | sin_cr)" -gt "$INI_USERS"
fin_caso

# =====================================================================================================
# c2 · el manifiesto sale del catálogo
# =====================================================================================================
caso c2 "el manifiesto es completo por construcción"
sup -f "$RAIZ/scripts/backup/manifest.sql" > "$T/c2a.txt"
afirma "lista public.zz_prueba_manifiesto con conteo y suma de centavos" linea "$T/c2a.txt" "public.zz_prueba_manifiesto|5|monto_cents=2357"
afirma "lista signup_invite.zz_prueba_manifiesto con su suma" linea "$T/c2a.txt" "signup_invite.zz_prueba_manifiesto|2|saldo_cents=42"
afirma "las columnas _cents de las tablas reales entran" bash -c "grep -Eq '^public\.movement\|[0-9]+\|amount_cents=-?[0-9]+$' '$T/c2a.txt'"
afirma "una tabla sin columnas _cents deja vacío el tercer campo" bash -c "grep -Eq '^signup_gate\.allowed_email\|[0-9]+\|$' '$T/c2a.txt'"
igual "public._prisma_migrations está" 1 "$(grep -c '^public\._prisma_migrations|' "$T/c2a.txt")"
afirma "las líneas van ordenadas por esquema y tabla" bash -c "cut -d'|' -f1 '$T/c2a.txt' | LC_ALL=C sort -c"
igual "una línea por tabla del catálogo" "$(sup -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname IN ('public','signup_gate','signup_invite')" | sin_cr)" "$(sin_cr < "$T/c2a.txt" | grep -c .)"
sup -c "CREATE TABLE public.zz_prueba_nueva (id int, x_cents bigint)" -c "INSERT INTO public.zz_prueba_nueva VALUES (1, 9), (2, 1)"
sup -f "$RAIZ/scripts/backup/manifest.sql" > "$T/c2b.txt"
afirma "una tabla nueva en public aparece sin tocar el SQL" linea "$T/c2b.txt" "public.zz_prueba_nueva|2|x_cents=10"
sup -c "DROP TABLE public.zz_prueba_nueva"
sup -f "$RAIZ/scripts/backup/manifest-auth.sql" > "$T/c2c.txt"
igual "manifest-auth cuenta auth.users" "$(sup -c "SELECT count(*) FROM auth.users" | sin_cr)" "$(campo "$T/c2c.txt" auth.users 2)"
igual "manifest-auth cuenta auth.identities" "$(sup -c "SELECT count(*) FROM auth.identities" | sin_cr)" "$(campo "$T/c2c.txt" auth.identities 2)"
afirma "manifest-auth usa tercer campo vacío" linea "$T/c2c.txt" "auth.users|$(campo "$T/c2c.txt" auth.users 2)|"
fin_caso

# =====================================================================================================
# c3 · restore.sh sobre un Postgres 17 nuevo: conteos y sumas IGUALES; auth contra el archivo de datos
# =====================================================================================================
caso c3 "el manifiesto coincide con lo restaurado"
ROLES_ANTES=$(roles_nativos); ROLES_ANTES_GUARDADOS=1
[ -n "$ROLES_ANTES" ] || { echo "   MAL · no se pudo leer la lista de roles del Postgres nativo"; CASO_MAL=1; ROLES_ANTES_GUARDADOS=""; }
psql "$NAT_ADMIN" -X -q -c "DROP DATABASE IF EXISTS moneo_restore_f507b" -c "CREATE DATABASE moneo_restore_f507b" \
  || { echo "   MAL · no se pudo crear la base desechable (¿permiso?)"; CASO_MAL=1; }
MANIFEST_SQL="$RAIZ/scripts/backup/manifest.sql" CREATE_MISSING_ROLES=1 TMPDIR="$T/tmpbk" \
  bash "$RAIZ/scripts/backup/restore.sh" "$C1_ARCH" "$T/clave.txt" "$NAT_RESTORE" > "$T/c3.out" 2>&1
C3_RC=$?
igual "restore.sh termina con 0" 0 "$C3_RC"
afirma "conteos y sumas: IGUALES" grep -q "conteos y sumas: IGUALES" "$T/c3.out"
[ "$C3_RC" -ne 0 ] && sed 's/^/      | /' "$T/c3.out" | head -n 25
igual "lo restaurado trae las 3 filas de zz_prueba_manifiesto de la foto" "$INI_ZZ" "$(psql "$NAT_RESTORE" -X -q -A -t -c "SELECT count(*) FROM public.zz_prueba_manifiesto" | sin_cr)"
igual "lo restaurado suma los centavos de la foto" "357" "$(psql "$NAT_RESTORE" -X -q -A -t -c "SELECT sum(monto_cents) FROM public.zz_prueba_manifiesto" | sin_cr)"
igual "la base de destino es Postgres 17" "17" "$(psql "$NAT_RESTORE" -X -q -A -t -c "SHOW server_version_num" | sin_cr | cut -c1-2)"
igual "auth.users: filas de auth.dump = manifest-auth" "$(campo "$T/c1x/manifest-auth.txt" auth.users 2)" "$(filas_copy "$T/c1x/auth.dump" auth.users)"
igual "auth.identities: filas de auth.dump = manifest-auth" "$(campo "$T/c1x/manifest-auth.txt" auth.identities 2)" "$(filas_copy "$T/c1x/auth.dump" auth.identities)"
fin_caso

# =====================================================================================================
# c4 · nada sin cifrar llega a la red
# =====================================================================================================
caso c4 "no sube nada sin cifrar"
b2_arranca ok
printf 'esto no esta cifrado\n' > "$T/plano.tar.age"
subir "$T/c4a.out" "$T/plano.tar.age"; RC=$?
igual "un archivo en claro: subir.sh sale con 3" 3 "$RC"
igual "…y no hizo ninguna llamada a la red" 0 "$(b2_llamadas)"
{ printf 'age-encryption.org/v2\n'; tail -n +2 "$C1_ARCH"; } > "$T/cambiada.tar.age"
subir "$T/c4b.out" "$T/cambiada.tar.age"; RC=$?
igual "cabecera cambiada: subir.sh sale con 3" 3 "$RC"
igual "…y no hizo ninguna llamada a la red" 0 "$(b2_llamadas)"
nuevo_out c4a
bk "$T/c4c.out" AGE_RECIPIENT=; RC=$?
afirma "sin AGE_RECIPIENT: código distinto de 0" test "$RC" -ne 0
igual "…y no conectó a la base" 0 "$(grep -c 'etapa: conectando' "$T/c4c.out")"
igual "…y no dejó archivo" 0 "$(archivos_en "$OUT")"
bk "$T/c4d.out" AGE_RECIPIENT=age1pq1esto-no-es-una-clave; RC=$?
afirma "con un AGE_RECIPIENT inválido: código distinto de 0" test "$RC" -ne 0
igual "…y no conectó a la base" 0 "$(grep -c 'etapa: conectando' "$T/c4d.out")"
igual "…y no dejó archivo" 0 "$(archivos_en "$OUT")"
# age «roto»: cifra bien el byte de prueba pero el archivo final no lleva la cabecera
cat > "$T/fake-age/age" << EOF
#!/usr/bin/env bash
ultimo="\${@: -1}"
if [[ "\$ultimo" == *bundle.tar ]]; then
  salida=""; prev=""
  for a in "\$@"; do [[ "\$prev" == "-o" ]] && salida="\$a"; prev="\$a"; done
  printf 'no-es-age\n' > "\$salida"; exit 0
fi
exec "$REAL_AGE" "\$@"
EOF
chmod +x "$T/fake-age/age"
nuevo_out c4b
PATH="$T/fake-age:$PATH" bk "$T/c4e.out"; RC=$?
afirma "si el resultado no trae la cabecera age: código distinto de 0" test "$RC" -ne 0
igual "…y OUT_DIR queda vacío" 0 "$(archivos_en "$OUT")"
igual "…y la subida no se llamó" 0 "$(b2_llamadas)"
# control positivo: el archivo bueno sube con el nombre y el SHA-1 correctos
subir "$T/c4f.out" "$C1_ARCH"; RC=$?
igual "el archivo cifrado sube (código 0)" 0 "$RC"
igual "lo recibido por B2 es el mismo archivo" "$(sha1sum "$C1_ARCH" | cut -d' ' -f1)" "$(sha1sum "$T/b2.subida" | cut -d' ' -f1)"
afirma "se envió X-Bz-File-Name, octet-stream y el SHA-1" grep -q "^upload $(basename "$C1_ARCH") application/octet-stream $(sha1sum "$C1_ARCH" | cut -d' ' -f1)" "$T/b2.log"
b2_para
fin_caso

# =====================================================================================================
# c5 · un fallo en cualquier etapa corta todo
# =====================================================================================================
caso c5 "un fallo en cualquier etapa corta todo"
nuevo_out c5a
bk "$T/c5a.out" DB_URL="postgresql://postgres:postgres@127.0.0.1:54322/base_que_no_existe"; RC=$?
afirma "URL de base inválida: código distinto de 0" test "$RC" -ne 0
igual "…sin archivo en OUT_DIR" 0 "$(archivos_en "$OUT")"
igual "…y la carpeta temporal se borró" 0 "$(temporales_en)"
cat > "$T/fake-pgdump/pg_dump" << EOF
#!/usr/bin/env bash
if [[ "\$1" == "--version" ]]; then exec "$REAL_PGDUMP" "\$@"; fi
echo "fallo simulado" >&2; exit 1
EOF
chmod +x "$T/fake-pgdump/pg_dump"
nuevo_out c5b
PATH="$T/fake-pgdump:$PATH" bk "$T/c5b.out"; RC=$?
afirma "pg_dump que falla: código distinto de 0" test "$RC" -ne 0
igual "…sin archivo en OUT_DIR" 0 "$(archivos_en "$OUT")"
igual "…y la carpeta temporal se borró" 0 "$(temporales_en)"
# pg_dump de otra versión mayor (16): aborta antes de conectar
mkdir -p "$T/fake-pg16"
cat > "$T/fake-pg16/pg_dump" << EOF
#!/usr/bin/env bash
if [[ "\$1" == "--version" ]]; then echo "pg_dump (PostgreSQL) 16.4"; exit 0; fi
exit 1
EOF
chmod +x "$T/fake-pg16/pg_dump"
nuevo_out c5v
PATH="$T/fake-pg16:$PATH" bk "$T/c5v.out"; RC=$?
afirma "pg_dump 16: código distinto de 0" test "$RC" -ne 0
igual "…antes de conectar" 0 "$(grep -c 'etapa: conectando' "$T/c5v.out")"
igual "…y la carpeta temporal se borró" 0 "$(temporales_en)"
afirma "…y el mensaje habla de la versión" grep -q "versión mayor 17" "$T/c5v.out"
# psql que termina con error al cerrar la foto (el COMMIT no se pudo dar): el respaldo no vale
mkdir -p "$T/fake-psql"
cat > "$T/fake-psql/psql" << EOF
#!/usr/bin/env bash
"$REAL_PSQL" "\$@"; exit 1
EOF
chmod +x "$T/fake-psql/psql"
nuevo_out c5c
PATH="$T/fake-psql:$PATH" bk "$T/c5g.out"; RC=$?
afirma "la sesión de la foto que termina con error (COMMIT): código distinto de 0" test "$RC" -ne 0
igual "…sin archivo en OUT_DIR" 0 "$(archivos_en "$OUT")"
b2_arranca sube500
subir "$T/c5c.out" "$C1_ARCH"; RC=$?
afirma "la subida que devuelve 500: código distinto de 0" test "$RC" -ne 0
igual "…un solo intento de subida, ninguno después" 1 "$(grep -c '^upload ' "$T/b2.log")"
igual "…y la carpeta temporal de subir.sh se borró" 0 "$(temporales_en)"
b2_para
b2_arranca sha-malo
subir "$T/c5d.out" "$C1_ARCH"; RC=$?
afirma "un contentSha1 distinto del calculado: código distinto de 0" test "$RC" -ne 0
b2_para
b2_arranca sin-bucket
subir "$T/c5e.out" "$C1_ARCH"; RC=$?
afirma "una clave sin bucket restringido: código distinto de 0" test "$RC" -ne 0
igual "…y no pidió la URL de subida" 0 "$(grep -c 'get_upload_url' "$T/b2.log")"
b2_para
b2_arranca ok
subir "$T/c5f.out" "$C1_ARCH" B2_APP_KEY=clave-equivocada; RC=$?
afirma "una clave de B2 rechazada (401): código distinto de 0" test "$RC" -ne 0
igual "…y no subió nada" 0 "$(grep -c '^upload ' "$T/b2.log")"
b2_para
fin_caso

# =====================================================================================================
# ctls · la regla de TLS y su excepción local (tabla de comportamiento, comprobación 3)
# =====================================================================================================
caso ctls "TLS verify-full y la excepción local"
REMOTO="db.proyecto-inventado.invalid"
nuevo_out t
CA_TEXTO=$'-----BEGIN CERTIFICATE-----\nMIIBprueba\n-----END CERTIFICATE-----'
tls() { # tls SALIDA DB_URL [VAR=valor …]
  local sal=$1 url=$2; shift 2
  bk "$sal" DB_URL="$url" "$@"
}
tls "$T/t1.out" "postgresql://u:p@$REMOTO:5432/postgres" BACKUP_SIN_TLS_LOCAL=1; RC=$?
afirma "host remoto + BACKUP_SIN_TLS_LOCAL=1 sin verify-full: aborta" test "$RC" -ne 0
igual "…antes de conectar" 0 "$(grep -c 'etapa: conectando' "$T/t1.out")"
tls "$T/t2.out" "postgresql://u:p@$REMOTO:5432/postgres?sslmode=require" BACKUP_SIN_TLS_LOCAL=0 DB_CA_CERT="$CA_TEXTO"; RC=$?
afirma "sslmode=require con CA: aborta" test "$RC" -ne 0
igual "…antes de conectar" 0 "$(grep -c 'etapa: conectando' "$T/t2.out")"
tls "$T/t3.out" "postgresql://u:p@$REMOTO:5432/postgres?sslmode=verify-full" BACKUP_SIN_TLS_LOCAL=0 DB_CA_CERT=; RC=$?
afirma "verify-full sin DB_CA_CERT: aborta" test "$RC" -ne 0
igual "…antes de conectar" 0 "$(grep -c 'etapa: conectando' "$T/t3.out")"
tls "$T/t4.out" "$SUPA" BACKUP_SIN_TLS_LOCAL=0; RC=$?
afirma "host local sin la excepción (y sin verify-full): aborta" test "$RC" -ne 0
igual "…antes de conectar" 0 "$(grep -c 'etapa: conectando' "$T/t4.out")"
tls "$T/t5.out" "postgresql://u:p@$REMOTO:5432/postgres?sslmode=verify-full" BACKUP_SIN_TLS_LOCAL=0 DB_CA_CERT="$CA_TEXTO"; RC=$?
afirma "verify-full + CA con host remoto: pasa la regla y falla recién al conectar" test "$RC" -ne 0
igual "…porque sí llegó a conectar" 1 "$(grep -c 'etapa: conectando' "$T/t5.out")"
igual "nada llegó a OUT_DIR" 0 "$(archivos_en "$OUT")"
fin_caso

# =====================================================================================================
# c6 · nada sensible en la salida (todas las corridas, exitosas y fallidas)
# =====================================================================================================
caso c6 "nada sensible en la salida"
nuevo_out c6
bk "$T/c6a.out"; RC=$?
igual "corrida exitosa para escanear" 0 "$RC"
b2_arranca ok
subir "$T/c6b.out" "$(find "$OUT" -maxdepth 1 -name 'moneo-*.tar.age' | head -n 1)"
b2_para
sed -n '1,40p' "$T/c6a.out" | sed 's/^/      | /'
sed -n '1,10p' "$T/c6b.out" | sed 's/^/      | /'
CONTADOR=0
for f in "$T"/*.out; do
  for s in "$SUPA" "postgres:postgres" "127.0.0.1" "host.docker.internal" "$REMOTO" "$CORREO1" "$CORREO2" "$CORREO3" "$PRIV" "$B2_CLAVE_PRUEBA" \
           "tok-b2-falso" "tok-subida-falso" "bucket-falso" "base_que_no_existe" "_cents"; do
    if grep -qF -- "$s" "$f"; then echo "   MAL · $(basename "$f") contiene un dato sensible"; CASO_MAL=1; CONTADOR=$((CONTADOR + 1)); fi
  done
  if grep -qwi 'postgres' "$f"; then echo "   MAL · $(basename "$f") nombra la contraseña/rol"; CASO_MAL=1; fi
done
igual "0 coincidencias en $(ls "$T"/*.out | wc -l | tr -d ' ') salidas (éxito y fallo)" 0 "$CONTADOR"
fin_caso

# =====================================================================================================
# c7 · tamaño y tiempo con la base local actual
# =====================================================================================================
caso c7 "tamaño del respaldo"
nuevo_out c7
T0=$(date +%s)
bk "$T/c7.out"; RC=$?
T1=$(date +%s)
igual "corrida exitosa" 0 "$RC"
BYTES=$(wc -c < "$(find "$OUT" -maxdepth 1 -name 'moneo-*.tar.age' | head -n 1)" | tr -d ' ')
ESPACIOS=$(sup -c "SELECT count(*) FROM space" | sin_cr)
MOVS=$(sup -c "SELECT count(*) FROM movement" | sin_cr)
echo "   .tar.age: $BYTES bytes ($((BYTES / 1024)) KiB) en $((T1 - T0)) s, con $ESPACIOS espacios y $MOVS movimientos cargados"
# El caso 7 pide REPORTAR el tamaño (referencia: 22 MB por espacio de 5 años); es un dato para el reporte, no un umbral
# que dependa de cuánto DR haya cargado en la base local. Solo se exige que el archivo exista y no esté vacío.
if [ "$BYTES" -ge 22000000 ]; then echo "   nota · supera la referencia de 22 MB (con toda la base local cargada)"; fi
afirma "el archivo no está vacío" test "$BYTES" -gt 0
fin_caso

echo
if [ "$FALLOS" -eq 0 ]; then echo "TODO EN VERDE (c1 a c7 y TLS)"; exit 0; else echo "FALLARON $FALLOS caso(s)"; exit 1; fi
