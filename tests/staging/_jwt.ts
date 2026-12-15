/**
 * Manipulación de JWT y de la cookie de sesión para c11 (F5-07a). Funciones puras, con prueba unitaria
 * (`tests/staging/ayudas.test.ts`): una cookie mal armada daría un 401 que no probaría nada.
 */
import { NOMBRE_COOKIE } from "../../src/server/shared/auth/cookie-sesion";

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const b64url = (texto: string) => Buffer.from(texto, "utf8").toString("base64url");

/**
 * El mismo JWT con el último carácter de la firma cambiado. Se invierte el bit más alto del carácter: el último carácter de una
 * firma base64url solo usa sus bits altos (los bajos son relleno), y cambiar un bit de relleno no cambiaría la firma.
 */
export function conFirmaAlterada(jwt: string): string {
  const [h, p, s] = jwt.split(".");
  if (!h || !p || !s) throw new Error("No es un JWT de tres partes.");
  const ultimo = s.at(-1) ?? "";
  const indice = ALFABETO.indexOf(ultimo);
  if (indice < 0) throw new Error("La firma no es base64url.");
  const nuevo = ALFABETO[indice ^ 32];
  if (nuevo === undefined || nuevo === ultimo) throw new Error("No se pudo alterar la firma.");
  return `${h}.${p}.${s.slice(0, -1)}${nuevo}`;
}

/** Un JWT `{"alg":"none"}` con los mismos claims y la firma vacía. */
export function sinAlgoritmo(jwt: string): string {
  const [, p] = jwt.split(".");
  if (!p) throw new Error("No es un JWT de tres partes.");
  return `${b64url(JSON.stringify({ alg: "none", typ: "JWT" }))}.${p}.`;
}

/**
 * La cookie `moneo-sesion` (un solo trozo) con SOLO el token de acceso dado, como la escribe `@supabase/ssr` con
 * `base64-` + base64url del JSON. Sin refresh token: así un 200 no puede venir de un refresco legítimo.
 */
export function cookieSoloConAcceso(tokenAcceso: string): Map<string, string> {
  const json = JSON.stringify({ access_token: tokenAcceso });
  return new Map([[NOMBRE_COOKIE, `base64-${b64url(json)}`]]);
}

/**
 * F5-07d2 · caso 28. La cookie de sesión de alguien que nunca tuvo sesión: un token de acceso con la forma de uno real, ya
 * vencido y con una firma al azar, y un token de refresco inventado. El proxy decide refrescar al ver el `exp` vencido; si
 * comprueba la firma antes, no llama a Supabase. Sin una sesión real detrás: el refresco, si se pidiera, nunca podría valer.
 */
export function cookieFalsaVencida(ahoraS = Math.floor(Date.now() / 1000)): Map<string, string> {
  const cabecera = b64url(JSON.stringify({ alg: "ES256", typ: "JWT", kid: "kid-inexistente" }));
  const carga = b64url(
    JSON.stringify({
      iss: "https://inexistente.example/auth/v1",
      aud: "authenticated",
      role: "authenticated",
      sub: crypto.randomUUID(),
      session_id: crypto.randomUUID(),
      email: "falso@example.com",
      iat: ahoraS - 7_200,
      exp: ahoraS - 3_600,
    }),
  );
  const firma = Buffer.from(crypto.getRandomValues(new Uint8Array(64))).toString("base64url");
  const TIPO = "bearer";
  const acceso = `${cabecera}.${carga}.${firma}`;
  const refresco = `r-${crypto.randomUUID()}`;
  const json = JSON.stringify({
    access_token: acceso,
    refresh_token: refresco,
    token_type: TIPO,
    expires_in: 3_600,
    expires_at: ahoraS - 3_600,
  });
  return new Map([[NOMBRE_COOKIE, `base64-${b64url(json)}`]]);
}
