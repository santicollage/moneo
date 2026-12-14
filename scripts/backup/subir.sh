#!/usr/bin/env bash
# Moneo · subida del respaldo cifrado a Backblaze B2 con la API nativa y curl (F5-07b, D4 (a)).
# Uso: B2_KEY_ID=… B2_APP_KEY=… [B2_API_URL=…] bash subir.sh ARCHIVO.tar.age
#   B2_API_URL: por defecto https://api.backblazeb2.com; solo existe para las pruebas (B2 falso local).
#
# La clave de B2 tiene SOLO `writeFiles` y está restringida a un bucket. Pasos:
#   1. cabecera `age-encryption.org/v1`; si falta, exit 3 ANTES de cualquier red
#   2. b2_authorize_account (v2) → allowed.bucketId (vacío = clave sin restringir → aborta)
#   3. b2_get_upload_url → subida con X-Bz-File-Name, Content-Type y X-Bz-Content-Sha1
#   4. exige HTTP 200 y que el contentSha1 de la respuesta sea el calculado
# NUNCA imprime el token, la URL de subida, el bucketId ni el cuerpo de las respuestas: en un fallo
# imprime solo la etapa y el código HTTP. Las credenciales viajan a curl por stdin (`--config -`),
# no por la línea de comandos. Los JSON se leen con node (está en el runner y en el PC; sin jq).
# Prohibido `set -x`.
set -euo pipefail
umask 077

ARCHIVO="${1:?uso: subir.sh ARCHIVO}"
: "${B2_KEY_ID:?}" "${B2_APP_KEY:?}"
API="${B2_API_URL:-https://api.backblazeb2.com}"

# --- 1) cifrado comprobado antes de cualquier red ---
[[ -f "$ARCHIVO" ]] || { echo "subida falló: el archivo no existe" >&2; exit 2; }
if [[ "$(head -n 1 "$ARCHIVO" | tr -d '\0')" != "age-encryption.org/v1" ]]; then
  echo "subida abortada: el archivo no es un archivo age (sin cabecera age-encryption.org/v1)" >&2
  exit 3
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

falla() { echo "subida falló en la etapa «$1» (HTTP $2)" >&2; exit 1; }

# campo de un JSON por ruta con puntos; vacío si no existe o es null
json() { # archivo ruta
  node -e '
    const fs = require("fs");
    let v;
    try { v = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch { process.exit(0); }
    for (const k of process.argv[2].split(".")) { if (v == null) break; v = v[k]; }
    process.stdout.write(v == null ? "" : String(v));
  ' "$1" "$2"
}

# curl con la configuración por stdin; solo imprime el código HTTP (000 si no hubo respuesta)
llamar() { # cuerpo_salida ; la configuración (url, usuario, cabeceras…) llega por stdin
  curl -s -m 600 -o "$1" -w '%{http_code}' --config - || true
}

# --- 2) autorizar ---
CODIGO=$(printf 'url = "%s/b2api/v2/b2_authorize_account"\nuser = "%s:%s"\n' "$API" "$B2_KEY_ID" "$B2_APP_KEY" | llamar "$WORK/auth.json")
[[ "$CODIGO" == "200" ]] || falla "autorizar" "$CODIGO"
API_URL=$(json "$WORK/auth.json" apiUrl)
TOKEN=$(json "$WORK/auth.json" authorizationToken)
BUCKET=$(json "$WORK/auth.json" allowed.bucketId)
[[ -n "$API_URL" && -n "$TOKEN" ]] || falla "autorizar (respuesta incompleta)" "$CODIGO"
[[ -n "$BUCKET" ]] || { echo "subida abortada: la clave de B2 no está restringida a un bucket" >&2; exit 1; }

# --- 3) URL de subida ---
CODIGO=$(printf 'url = "%s/b2api/v2/b2_get_upload_url"\nheader = "Authorization: %s"\nrequest = "POST"\ndata = "{\\"bucketId\\":\\"%s\\"}"\n' "$API_URL" "$TOKEN" "$BUCKET" | llamar "$WORK/url.json")
[[ "$CODIGO" == "200" ]] || falla "pedir la URL de subida" "$CODIGO"
SUBIDA_URL=$(json "$WORK/url.json" uploadUrl)
SUBIDA_TOKEN=$(json "$WORK/url.json" authorizationToken)
[[ -n "$SUBIDA_URL" && -n "$SUBIDA_TOKEN" ]] || falla "pedir la URL de subida (respuesta incompleta)" "$CODIGO"

# --- 4) subir y comprobar el SHA-1 ---
NOMBRE=$(basename "$ARCHIVO")
SHA1=$(sha1sum "$ARCHIVO" | cut -d' ' -f1)
CODIGO=$(printf 'url = "%s"\nheader = "Authorization: %s"\nheader = "X-Bz-File-Name: %s"\nheader = "Content-Type: application/octet-stream"\nheader = "X-Bz-Content-Sha1: %s"\nrequest = "POST"\n' "$SUBIDA_URL" "$SUBIDA_TOKEN" "$NOMBRE" "$SHA1" \
  | curl -s -m 1800 -o "$WORK/subida.json" -w '%{http_code}' --config - --data-binary "@$ARCHIVO" || true)
[[ "$CODIGO" == "200" ]] || falla "subir el archivo" "$CODIGO"
[[ "$(json "$WORK/subida.json" contentSha1)" == "$SHA1" ]] || falla "comprobar el SHA-1 devuelto" "$CODIGO"

echo "subida ok: $NOMBRE (sha1 $SHA1)"
