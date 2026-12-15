/**
 * Registro, confirmación, login y recuperación (UC-01, UC-02, DN-1, DN-2, S-7, EN-10, F4-05b).
 *
 * E-02 registro      SOLO el correo (F5-07d2): 202 SIEMPRE: permitido, no permitido (lo rechaza el hook S-7),
 *                    ya registrado. La contraseña que se manda a Supabase es aleatoria y nadie la conoce:
 *                    quien abre el enlace define la suya en E-04. Con `invitationToken` (F5-01c): antes de
 *                    `signUp`, la función de la base agrega el correo a la lista si el token está vigente.
 * E-03 reenvío       202 siempre; pasado `resend:email` (3/h) no se llama a Supabase.
 * E-04 confirmación  `token_hash` del registro + nombre + contraseña de quien abre el enlace → cookie + perfil.
 * E-05 login         `login:ip` y `login:account` ANTES de llamar a Supabase (cuente o no el correo);
 *                    401 genérico; 403 `email_not_confirmed` solo con la contraseña correcta.
 * E-08 recuperación  202 siempre; pasado `recovery:email` (3/h) no se llama a Supabase.
 * E-09 restablecer   `token_hash` de recuperación + contraseña nueva en UNA petición (F4-05b-D4):
 *                    verifica el enlace, cambia la contraseña, cierra las demás sesiones y deja
 *                    dentro a la persona. No depende del claim `amr` (Supabase marca `otp`, no
 *                    `recovery`, cuando se verifica por `token_hash`: visto en F4-05b).
 *
 * Límites por IP (F5-07d2): `auth_mail:ip` (E-02, E-03, E-08) y `auth_link:ip` (E-04, E-09), después de validar y
 * antes de lo demás. Un 429 de Supabase que no es del correo se responde 503 `busy` (no se confunde con credenciales).
 *
 * Reglas (F4-05a): toda llamada a Supabase lleva un tope de tiempo propio (`PLAZO_AUTH_MS`); ningún
 * cliente se crea con las cookies de la petición (solo el proxy refresca, EN-11): login y
 * confirmación crean una sesión NUEVA y las cookies viejas se borran. El mensaje de Supabase nunca
 * sale ni va al log: solo su código (API10, ADR-011).
 */
import { randomBytes } from "node:crypto";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import {
  Confirmacion,
  Login,
  NombreVisible,
  Registro,
  Restablecimiento,
  SoloCorreo,
} from "@/contracts/auth";
import { config } from "../config";
import { permitirPorInvitacion } from "../db/lista-permitida";
import { asegurarPerfil } from "../db/perfil";
import { ErrorApi } from "../http/errores";
import { ipCliente } from "../http/ip";
import { validar } from "../http/validar";
import { claveCorreo, exigirIntento, registrarIntento, reiniciarIntentos } from "../limite";
import { logger, type Logger } from "../log";
import { cerrarSesion } from "./cerrar-sesion";
import {
  clienteConCookies,
  clienteSinSesion,
  conSenal,
  configAuth,
  type ConfigAuth,
  type CookieEscrita,
} from "./cliente-auth";
import { cookiesDeSesionNueva, parseCookieHeader } from "./cookie-sesion";

export const PLAZO_AUTH_MS = 5_000;
/** Nombre visible si el de los metadatos no sirve (solo pasa si alguien los alteró). */
export const NOMBRE_POR_DEFECTO = "Sin nombre";

export type DependenciasCuenta = {
  cfg: () => ConfigAuth;
  fetch: typeof fetch;
  plazoMs: number;
  asegurarPerfil: (profileId: string, displayName: string) => Promise<void>;
  /** F5-01c: rama de invitación de E-02 (función `signup_invite.allow_email`). */
  permitirPorInvitacion: (token: string, correo: string) => Promise<boolean>;
  registrarIntento: typeof registrarIntento;
  exigirIntento: typeof exigirIntento;
  /** F4-05c: un login correcto borra los fallos de esa cuenta. */
  reiniciarIntentos: typeof reiniciarIntentos;
  ip: (peticion: Request) => string;
  log: Logger;
  /** Para cerrar las otras sesiones en E-09 (se inyecta en las pruebas). */
  cerrarOtras: (tokenAcceso: string, cliente: SupabaseClient) => Promise<void>;
};

const porDefecto: DependenciasCuenta = {
  cfg: configAuth,
  fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
  plazoMs: PLAZO_AUTH_MS,
  asegurarPerfil: (p, n) => asegurarPerfil(p, n),
  permitirPorInvitacion: (t, c) => permitirPorInvitacion(t, c),
  registrarIntento,
  exigirIntento,
  reiniciarIntentos,
  ip: (p) => ipCliente(p, config().enVercel),
  log: logger,
  cerrarOtras: (t, c) => cerrarSesion(t, "others", c),
};

export type Peticion = { peticion: Request; requestId: string; leerJson: () => Promise<unknown> };

type ErrorAuth = { status?: unknown; code?: unknown; name?: unknown };

const CODIGO = /^[a-z0-9_]{1,40}$/;
const NOMBRE = /^[A-Za-z0-9_]{1,40}$/;

/** Código de error de Supabase apto para el log (nunca el mensaje). */
export function codigoAuth(err: unknown): string {
  const e = (typeof err === "object" && err !== null ? err : {}) as ErrorAuth;
  if (typeof e.code === "string" && CODIGO.test(e.code)) return e.code;
  if (typeof e.name === "string" && NOMBRE.test(e.name)) return e.name;
  return "auth_error";
}

/** ¿Supabase respondió 4xx? (rechazo de la petición, no fallo de infraestructura). */
export function esRechazo(err: unknown): boolean {
  const e = (typeof err === "object" && err !== null ? err : {}) as ErrorAuth;
  return typeof e.status === "number" && e.status >= 400 && e.status < 500;
}

function resolver(deps: Partial<DependenciasCuenta>): DependenciasCuenta {
  return { ...porDefecto, ...deps };
}

function fetchConPlazo(d: DependenciasCuenta): typeof fetch {
  return conSenal(d.fetch, AbortSignal.timeout(d.plazoMs));
}

const aceptado = () => Response.json({ status: "check_email" }, { status: 202 });

/** El único 429 de Supabase que depende del correo y no de la app: el cupo de envíos. */
const LIMITE_DE_CORREO = "over_email_send_rate_limit";
/** Segundos que se piden esperar cuando Supabase limita a la app entera. */
const ESPERA_LIMITE_AUTH_S = 60;

/** ¿Supabase limitó las peticiones (429) por una razón que no es el correo? */
export function esLimiteGeneral(err: unknown): boolean {
  const e = (typeof err === "object" && err !== null ? err : {}) as ErrorAuth;
  return e.status === 429 && codigoAuth(err) !== LIMITE_DE_CORREO;
}

/**
 * Un 429 general de Supabase no es «credenciales malas» ni «enlace inválido»: es que Auth está limitando a la app. Se anota el
 * código (nunca el mensaje) y se responde 503 `busy` con `Retry-After`. Lo llama TODO camino que traduce un error de Supabase.
 */
function rechazarSiLimite(
  err: unknown,
  d: DependenciasCuenta,
  p: Peticion,
  ruta: `/api/v1${string}`,
): void {
  if (!esLimiteGeneral(err)) return;
  d.log.warn("auth_rejected", { route: ruta, requestId: p.requestId, errorCode: codigoAuth(err) });
  throw new ErrorApi("busy", undefined, ESPERA_LIMITE_AUTH_S);
}

/** 4xx de Supabase → se anota el código y la respuesta sigue siendo la genérica; 5xx o red → 500; 429 general → `busy`. */
function toleraRechazo(err: unknown, d: DependenciasCuenta, p: Peticion, ruta: `/api/v1${string}`) {
  if (!esRechazo(err)) throw err;
  rechazarSiLimite(err, d, p, ruta);
  d.log.warn("auth_rejected", { route: ruta, requestId: p.requestId, errorCode: codigoAuth(err) });
}

function nombreDe(usuario: Pick<User, "user_metadata">): string {
  const r = NombreVisible.safeParse(usuario.user_metadata?.display_name);
  return r.success ? r.data : NOMBRE_POR_DEFECTO;
}

/** Cliente que escribe una sesión NUEVA: no lee las cookies de la petición (no refresca nada). */
function clienteSesionNueva(d: DependenciasCuenta) {
  const escritas: CookieEscrita[] = [];
  let cabeceras: Record<string, string> = {};
  const cliente = clienteConCookies(
    {
      leer: () => [],
      escribir: (lista, cab) => {
        escritas.push(...lista);
        cabeceras = { ...cabeceras, ...cab };
      },
    },
    d.cfg(),
    fetchConPlazo(d),
  );
  const responder = (peticion: Request): Response => {
    const entrantes = parseCookieHeader(peticion.headers.get("cookie") ?? "");
    const headers = new Headers(cabeceras);
    for (const c of cookiesDeSesionNueva(escritas, entrantes, d.cfg().cookiesSeguras)) {
      headers.append("Set-Cookie", c);
    }
    return new Response(null, { status: 204, headers });
  };
  return { cliente, responder };
}

// ─────────────────────────────── E-02 ───────────────────────────────

export async function registrar(p: Peticion, deps: Partial<DependenciasCuenta> = {}) {
  const d = resolver(deps);
  const { email, invitationToken } = validar(Registro, await p.leerJson());
  await d.exigirIntento("auth_mail:ip", d.ip(p.peticion));
  // F5-01c: con token, la base decide si el correo entra a la lista (casos 26–27). El resultado NO
  // cambia la respuesta: válido o no, se llama a `signUp` y se responde el mismo 202 (el hook S-7
  // rechaza el correo que no quedó permitido). Un fallo de la base es un 500 (regla 3 de F4-05b).
  // La persona NO queda en el espacio: tras confirmar, vuelve a abrir el enlace (EN-2, caso 28).
  if (invitationToken !== undefined) await d.permitirPorInvitacion(invitationToken, email);
  const { error } = await clienteSinSesion(d.cfg(), fetchConPlazo(d)).auth.signUp({
    email,
    // Nadie conoce esta contraseña ni queda en ningún lado: la que vale la define quien abre el enlace (E-04).
    password: randomBytes(32).toString("base64url"),
  });
  if (error) toleraRechazo(error, d, p, "/api/v1/auth/register");
  return aceptado();
}

// ─────────────────────────────── E-03 y E-08 ───────────────────────────────

export async function reenviarConfirmacion(p: Peticion, deps: Partial<DependenciasCuenta> = {}) {
  const d = resolver(deps);
  const { email } = validar(SoloCorreo, await p.leerJson());
  await d.exigirIntento("auth_mail:ip", d.ip(p.peticion));
  const r = await d.registrarIntento("resend:email", claveCorreo(email));
  if (!r.permitido) return aceptado(); // RNF-SEG-03: pasado el límite, 202 sin enviar nada
  const { error } = await clienteSinSesion(d.cfg(), fetchConPlazo(d)).auth.resend({
    type: "signup",
    email,
  });
  if (error) toleraRechazo(error, d, p, "/api/v1/auth/resend-confirmation");
  return aceptado();
}

export async function recuperar(p: Peticion, deps: Partial<DependenciasCuenta> = {}) {
  const d = resolver(deps);
  const { email } = validar(SoloCorreo, await p.leerJson());
  await d.exigirIntento("auth_mail:ip", d.ip(p.peticion));
  const r = await d.registrarIntento("recovery:email", claveCorreo(email));
  if (!r.permitido) return aceptado();
  // El enlace lo arma la plantilla (`{{ .SiteURL }}/restablecer#token_hash=…&type=recovery`).
  const { error } = await clienteSinSesion(d.cfg(), fetchConPlazo(d)).auth.resetPasswordForEmail(
    email,
  );
  if (error) toleraRechazo(error, d, p, "/api/v1/auth/recover");
  return aceptado();
}

// ─────────────────────────────── E-04 ───────────────────────────────

/**
 * F5-07d2. Quien abre el enlace define su nombre y su contraseña. Orden, y por qué:
 *   1. Se valida TODO el cuerpo (nombre y contraseña incluidos) antes de tocar el enlace: un dato inválido no lo gasta.
 *   2. Límite por IP (`auth_link:ip`), también antes de gastar el enlace.
 *   3. `verifyOtp` con `type: email` gasta el enlace y da una sesión nueva (aún no sale la cookie).
 *   4-5. `fijarContrasena`: UN solo `PUT /auth/v1/user` con la contraseña y el nombre, y cierra las otras sesiones (la misma
 *      función que usa E-09). Si falla, no sale cookie: la persona recupera el acceso con E-08 + E-09.
 *   6. Crea el perfil con el nombre del CUERPO (no el de los metadatos, que pudo dejar otra persona al registrar).
 *   7. 204 con la cookie.
 */
export async function confirmar(p: Peticion, deps: Partial<DependenciasCuenta> = {}) {
  const d = resolver(deps);
  const { tokenHash, type, displayName, password } = validar(Confirmacion, await p.leerJson());
  await d.exigirIntento("auth_link:ip", d.ip(p.peticion));
  const { cliente, responder } = clienteSesionNueva(d);
  const { data, error } = await cliente.auth.verifyOtp({ token_hash: tokenHash, type });
  if (error) {
    if (esRechazo(error)) {
      rechazarSiLimite(error, d, p, "/api/v1/auth/confirm");
      throw new ErrorApi("link_invalid");
    }
    throw error;
  }
  if (!data.user || !data.session) throw new ErrorApi("link_invalid");
  await fijarContrasena(d, data.session.access_token, { password, nombre: displayName });
  await d.asegurarPerfil(data.user.id, displayName);
  return responder(p.peticion);
}

/**
 * Pasos que comparten E-04 y E-09 una vez gastado el enlace: `PUT /auth/v1/user` con el token de esa sesión (sin cargarla en
 * un cliente que pudiera refrescarla, EN-11) y cierre de las OTRAS sesiones (`scope: others`). `nombre` solo lo manda E-04: va
 * a los metadatos para que la reparación del perfil en E-05 use el correcto.
 *
 * Si Supabase rechaza la contraseña (la misma de antes, o una débil) → 400 con la regla; el enlace ya se gastó (costo aceptado).
 * Cualquier otro fallo → se propaga (500): no se promete lo que no se hizo. Un 429 aquí NO es `busy`: «reintenta» sería falso
 * porque el enlace ya no sirve.
 */
async function fijarContrasena(
  d: DependenciasCuenta,
  token: string,
  datos: { password: string; nombre?: string },
): Promise<void> {
  const cfg = d.cfg();
  const r = await fetchConPlazo(d)(`${cfg.url}/auth/v1/user`, {
    method: "PUT",
    headers: {
      apikey: cfg.clavePublica,
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      password: datos.password,
      ...(datos.nombre === undefined ? {} : { data: { display_name: datos.nombre } }),
    }),
  });
  if (!r.ok) {
    const cuerpo = (await r.json().catch(() => ({}))) as { error_code?: unknown; code?: unknown };
    const codigo = codigoAuth({ code: cuerpo.error_code ?? cuerpo.code });
    if (codigo === "same_password" || codigo === "weak_password") {
      throw new ErrorApi("invalid_request", { errors: [{ field: "password", rule: codigo }] });
    }
    throw Object.assign(new Error("password_update_failed"), {
      name: "PasswordUpdateFailed",
      code: codigo,
    });
  }
  await d.cerrarOtras(token, clienteSinSesion(cfg, fetchConPlazo(d)));
}

// ─────────────────────────────── E-05 ───────────────────────────────

export async function entrar(p: Peticion, deps: Partial<DependenciasCuenta> = {}) {
  const d = resolver(deps);
  const { email, password } = validar(Login, await p.leerJson());
  // DN-2: se cuenta ANTES de probar la contraseña, exista o no el correo.
  await d.exigirIntento("login:ip", d.ip(p.peticion));
  await d.exigirIntento("login:account", claveCorreo(email));
  const { cliente, responder } = clienteSesionNueva(d);
  const { data, error } = await cliente.auth.signInWithPassword({ email, password });
  if (error) {
    if (codigoAuth(error) === "email_not_confirmed") throw new ErrorApi("email_not_confirmed");
    if (esRechazo(error)) {
      rechazarSiLimite(error, d, p, "/api/v1/auth/login");
      throw new ErrorApi("invalid_credentials");
    }
    throw error;
  }
  // F4-05c (RNF-SEG-02): el contador de la cuenta cuenta fallos seguidos, no logins. Solo la cuenta:
  // el de la IP sigue contando todo. Si el borrado falla, la persona ya entró: se anota y sigue.
  try {
    await d.reiniciarIntentos("login:account", claveCorreo(email));
  } catch {
    d.log.warn("login_counter_reset_failed", {
      route: "/api/v1/auth/login",
      requestId: p.requestId,
      errorCode: "counter_reset_failed",
    });
  }
  await d.asegurarPerfil(data.user.id, nombreDe(data.user));
  return responder(p.peticion);
}

// ─────────────────────────────── E-09 ───────────────────────────────

/**
 * F4-05b-D4 (F5-07d2: límite por IP y paso compartido con E-04). Orden, y por qué:
 *   1. Se valida la contraseña nueva (DN-1) ANTES de tocar el token: un error de formato no gasta el enlace.
 *   2. Límite por IP (`auth_link:ip`), también antes de gastar el enlace.
 *   3. `verifyOtp` con `type: recovery` gasta el token y da una sesión nueva (aún no sale la cookie).
 *   4. `fijarContrasena`: cambia la contraseña y cierra las OTRAS sesiones (un teléfono perdido queda afuera).
 *   5. Crea el perfil si falta y responde 204 con la cookie de la sesión nueva.
 */
export async function restablecer(p: Peticion, deps: Partial<DependenciasCuenta> = {}) {
  const d = resolver(deps);
  const { tokenHash, password } = validar(Restablecimiento, await p.leerJson());
  await d.exigirIntento("auth_link:ip", d.ip(p.peticion));
  const { cliente, responder } = clienteSesionNueva(d);
  const { data, error } = await cliente.auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
  if (error) {
    if (esRechazo(error)) {
      rechazarSiLimite(error, d, p, "/api/v1/auth/reset-password");
      throw new ErrorApi("link_invalid");
    }
    throw error;
  }
  if (!data.user || !data.session) throw new ErrorApi("link_invalid");
  await fijarContrasena(d, data.session.access_token, { password });
  await d.asegurarPerfil(data.user.id, nombreDe(data.user));
  return responder(p.peticion);
}
