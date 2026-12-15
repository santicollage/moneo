/**
 * Cliente HTTP de la matriz contra staging (F5-07a). Habla con staging real con `fetch`:
 *   - el origen sale de la guardia (`exigirStaging`), que se llama antes de crear nada;
 *   - guarda la cookie de sesión `moneo-sesion` con TODOS sus trozos, como la escribe `cookie-sesion.ts`;
 *   - todo POST/PUT/PATCH lleva `Origin` (RNF-SEG-07);
 *   - cuenta los intentos que gastan límites del servidor (2 logins por cuenta, 6 llamadas a E-16 y E-17 por persona);
 *   - un 429 en cualquier parte aborta la corrida; un 500 es un hallazgo (ruta, sujeto y requestId, nunca el cuerpo);
 *   - revisa las cabeceras de cada respuesta de `/api/v1` (c14).
 *
 * NUNCA imprime ni guarda cookies, tokens, contraseñas, correos ni cuerpos de respuesta. Los mensajes de error llevan solo
 * ruta, sujeto, estado esperado, estado obtenido, `code` y `requestId`.
 */
import { leerTokens, NOMBRE_COOKIE } from "../../src/server/shared/auth/cookie-sesion";
import { CUERPO_404, cuerpoProblema } from "../../src/server/shared/http/problem";
import type { Sujeto } from "../../src/contracts/shared/routes";
import { peticionCruda, type OpcionesCrudas } from "./_crudo";
import { exigirStaging } from "./_guardia";

export type SujetoReal = Exclude<Sujeto, "An">;
export const SUJETOS_REALES: readonly SujetoReal[] = ["SE", "Pr", "Co", "Ot"];

/** Tope de logins por cuenta en cada corrida de un archivo (el límite del servidor es 5 fallos por 15 min). */
export const LOGINS_MAXIMOS_POR_CUENTA = 2;
/** Tope de llamadas a E-16 y E-17 por persona (el límite del servidor es 10 en 15 min y lo comparten). */
export const INVITACIONES_MAXIMAS_POR_PERSONA = 6;

type Env = Record<string, string | undefined>;

export type Respuesta = {
  readonly status: number;
  readonly headers: Headers;
  readonly texto: string;
  readonly requestId: string | null;
  /** El `code` de un problema RFC 9457, o `null`. */
  readonly code: string | null;
  json(): unknown;
};

export type OpcionesLlamada = {
  metodo?: "GET" | "POST" | "PATCH" | "PUT";
  sesion?: SesionStaging | null;
  /** Cookies explícitas (una copia guardada, una manipulada): sustituyen a las de la sesión y no se actualizan. */
  cookies?: ReadonlyMap<string, string>;
  cuerpo?: unknown;
  query?: Readonly<Record<string, string | readonly string[]>>;
  cabeceras?: Readonly<Record<string, string>>;
  /** Para los mensajes: «E-26» o un nombre corto. Nunca datos. */
  etiqueta?: string;
};

/** La cookie de sesión de una persona: nombre → valor tal como lo mandó el servidor. */
export class SesionStaging {
  readonly cookies = new Map<string, string>();
  constructor(readonly sujeto: SujetoReal) {}

  /** Aplica los `Set-Cookie` de una respuesta (un valor vacío o `Max-Age=0` borra). */
  aplicar(setCookies: readonly string[]): void {
    for (const linea of setCookies) {
      const [par = "", ...atributos] = linea.split(";");
      const igual = par.indexOf("=");
      if (igual <= 0) continue;
      const nombre = par.slice(0, igual).trim();
      if (!nombre.startsWith(NOMBRE_COOKIE)) continue;
      const valor = par.slice(igual + 1).trim();
      const borra = valor === "" || atributos.some((a) => /^\s*max-age=0\s*$/i.test(a));
      if (borra) this.cookies.delete(nombre);
      else this.cookies.set(nombre, valor);
    }
  }

  copia(): Map<string, string> {
    return new Map(this.cookies);
  }

  async tokens() {
    return leerTokens(
      [...this.cookies].map(([name, value]) => ({ name, value: decodeURIComponent(value) })),
    );
  }
}

export function cabeceraCookie(cookies: ReadonlyMap<string, string>): string {
  return [...cookies]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([n, v]) => `${n}=${v}`)
    .join("; ");
}

export function credenciales(sujeto: SujetoReal, env: Env = process.env) {
  const sufijo = sujeto.toUpperCase();
  const correo = env[`STAGING_CORREO_${sufijo}`];
  const clave = env[`STAGING_CLAVE_${sufijo}`];
  if (!correo || !clave) {
    throw new Error(
      `Faltan STAGING_CORREO_${sufijo} y STAGING_CLAVE_${sufijo} (usa scripts-local/staging.mjs).`,
    );
  }
  return { correo, clave };
}

/** Rellena `:nombre` de un patrón de ruta. */
export function expandir(patron: string, params: Readonly<Record<string, string>>): string {
  return patron.replace(/:(\w+)/g, (_m, nombre: string) => {
    const valor = params[nombre];
    if (valor === undefined) throw new Error(`Falta el parámetro «${nombre}» de ${patron}`);
    return valor;
  });
}

/** ¿Es una clave publicable (`sb_publishable_…` o un JWT con rol `anon`)? La secreta (`sb_secret_…`, `service_role`) nunca. */
export function esClavePublicable(clave: string): boolean {
  if (clave.startsWith("sb_publishable_")) return true;
  const partes = clave.split(".");
  if (partes.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(partes[1] ?? "", "base64url").toString("utf8")) as {
      role?: unknown;
    };
    return payload.role === "anon";
  } catch {
    return false;
  }
}

export function idInventado(): string {
  return crypto.randomUUID();
}

/** El texto sin el `requestId` (que cambia en cada petición): para comparar dos respuestas entre sí. */
export function sinRequestId(texto: string): string {
  try {
    const v: unknown = JSON.parse(texto);
    if (typeof v === "object" && v !== null && !Array.isArray(v)) {
      const { requestId: _quitado, ...resto } = v as Record<string, unknown>;
      void _quitado;
      return JSON.stringify(resto);
    }
    return JSON.stringify(v);
  } catch {
    return texto;
  }
}

export function mismaRespuesta(a: Respuesta, b: Respuesta): boolean {
  return a.status === b.status && sinRequestId(a.texto) === sinRequestId(b.texto);
}

const CODIGO_DE_DENEGADO = {
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "already_in_space",
} as const;
export type Denegado = keyof typeof CODIGO_DE_DENEGADO;

/** ¿La respuesta es EXACTAMENTE el rechazo canónico? (T-4: estado exacto y cuerpo exacto; el 404, byte a byte.) */
export function esDenegadoExacto(res: Respuesta, estado: Denegado): boolean {
  if (res.status !== estado) return false;
  if (estado === 404) return res.texto === CUERPO_404;
  if (res.requestId === null) return false;
  return res.texto === cuerpoProblema(CODIGO_DE_DENEGADO[estado], res.requestId);
}

/** Describe una respuesta sin datos: estado, `code` y `requestId`. */
export function describir(res: Respuesta): string {
  return `${res.status}${res.code ? ` code=${res.code}` : ""} requestId=${res.requestId ?? "—"}`;
}

/** Junta fallos y los lanza todos juntos al final: un fallo dice la ruta y el sujeto, y no tapa a los demás. */
export class Recolector {
  readonly fallos: string[] = [];
  agregar(mensaje: string): void {
    this.fallos.push(mensaje);
  }
  comprobar(condicion: boolean, mensaje: string): void {
    if (!condicion) this.agregar(mensaje);
  }
  lanzar(titulo: string): void {
    if (this.fallos.length === 0) return;
    throw new Error(`${titulo}: ${this.fallos.length} fallo(s)\n  - ${this.fallos.join("\n  - ")}`);
  }
}

/** ¿El cuerpo crudo es un JSON con un `token` de texto? (solo así E-16 y E-17 gastan su límite). */
function traeToken(cuerpo: Buffer | string | undefined): boolean {
  try {
    const v = JSON.parse(cuerpo?.toString() ?? "null") as { token?: unknown } | null;
    return typeof v?.token === "string";
  } catch {
    return false;
  }
}

/** Arma una `Respuesta` de lo que salió por el cable: estado, cabeceras y texto. */
export function construirRespuesta(status: number, headers: Headers, texto: string): Respuesta {
  let analizado: { ok: true; valor: unknown } | { ok: false } | undefined;
  const json = (): unknown => {
    if (analizado === undefined) {
      try {
        analizado = { ok: true, valor: JSON.parse(texto) };
      } catch {
        analizado = { ok: false };
      }
    }
    return analizado.ok ? analizado.valor : undefined;
  };
  let code: string | null = null;
  if (status >= 400) {
    const v = json();
    if (typeof v === "object" && v !== null && typeof (v as { code?: unknown }).code === "string") {
      code = (v as { code: string }).code;
    }
  }
  return { status, headers, texto, requestId: headers.get("x-request-id"), code, json };
}

/** Cabecera que falta en una respuesta de `/api/v1` (c14). */
export type FaltaDeCabecera = { readonly ruta: string; readonly cabecera: string };

export type ClienteStaging = ReturnType<typeof crearCliente>;

export function crearCliente(env: Env = process.env) {
  const origen = exigirStaging(env);
  const estado = {
    abortado: null as string | null,
    peticiones: 0,
    respuestasRevisadas: 0,
    logins: new Map<SujetoReal, number>(),
    invitaciones: new Map<SujetoReal, number>(),
    hallazgos500: [] as string[],
    cabecerasFaltantes: [] as FaltaDeCabecera[],
  };

  function revisarCabeceras(
    etiqueta: string,
    res: { status: number; headers: Headers },
    ruta: string,
  ): void {
    if (!ruta.startsWith("/api/v1")) return;
    estado.respuestasRevisadas++;
    const falta = (cabecera: string) =>
      estado.cabecerasFaltantes.push({ ruta: etiqueta, cabecera });
    if (res.headers.get("cache-control") !== "no-store") falta("Cache-Control: no-store");
    if (res.headers.get("x-content-type-options") !== "nosniff")
      falta("X-Content-Type-Options: nosniff");
    if (!res.headers.get("x-request-id")) falta("X-Request-Id");
    if (
      res.status >= 400 &&
      !/^application\/problem\+json\b/i.test(res.headers.get("content-type") ?? "")
    )
      falta("Content-Type: application/problem+json");
  }

  async function llamar(ruta: string, op: OpcionesLlamada = {}): Promise<Respuesta> {
    const metodo = op.metodo ?? "GET";
    const etiqueta = op.etiqueta ?? `${metodo} ${ruta.split("?")[0]}`;
    const sujeto = op.sesion?.sujeto ?? "An";
    const donde = `${etiqueta} (${sujeto})`;
    if (estado.abortado !== null) {
      throw new Error(
        `Corrida abortada por un 429 en ${estado.abortado}: no se hacen más peticiones.`,
      );
    }

    // Los límites de E-16 y E-17 se gastan solo si el cuerpo llega a la lógica (trae `token`): uno inválido es 400 antes.
    const cuerpoComoObjeto = op.cuerpo as Record<string, unknown> | undefined;
    if (
      /^\/api\/v1\/invitations\/(preview|accept)$/.test(ruta) &&
      op.sesion &&
      typeof cuerpoComoObjeto?.token === "string"
    ) {
      const n = (estado.invitaciones.get(op.sesion.sujeto) ?? 0) + 1;
      if (n > INVITACIONES_MAXIMAS_POR_PERSONA) {
        throw new Error(
          `Se pasaría de ${INVITACIONES_MAXIMAS_POR_PERSONA} llamadas a E-16 y E-17 para ${sujeto}: no se hace.`,
        );
      }
      estado.invitaciones.set(op.sesion.sujeto, n);
    }

    const url = new URL(`${origen}${ruta}`);
    for (const [k, v] of Object.entries(op.query ?? {})) {
      for (const valor of typeof v === "string" ? [v] : v) url.searchParams.append(k, valor);
    }
    const headers = new Headers({ Accept: "application/json", ...op.cabeceras });
    if (metodo !== "GET") headers.set("Origin", origen);
    const jarra = op.cookies ?? op.sesion?.cookies;
    if (jarra && jarra.size > 0) headers.set("Cookie", cabeceraCookie(jarra));
    let cuerpo: string | undefined;
    if (op.cuerpo !== undefined) {
      cuerpo = JSON.stringify(op.cuerpo);
      headers.set("Content-Type", "application/json");
    }

    estado.peticiones++;
    let res: Response;
    let texto: string;
    try {
      res = await fetch(url, {
        method: metodo,
        headers,
        body: cuerpo,
        redirect: "manual",
        signal: AbortSignal.timeout(60_000),
      });
      texto = await res.text();
    } catch (e) {
      const nombre = e instanceof Error ? e.name : "error";
      throw new Error(`Fallo de red en ${donde} (${nombre}).`, { cause: e });
    }

    if (op.sesion && !op.cookies) op.sesion.aplicar(res.headers.getSetCookie());
    revisarCabeceras(donde, res, url.pathname);

    const requestId = res.headers.get("x-request-id");
    let analizado: { ok: true; valor: unknown } | { ok: false } | undefined;
    const json = (): unknown => {
      if (analizado === undefined) {
        try {
          analizado = { ok: true, valor: JSON.parse(texto) };
        } catch {
          analizado = { ok: false };
        }
      }
      return analizado.ok ? analizado.valor : undefined;
    };
    let code: string | null = null;
    if (res.status >= 400) {
      const v = json();
      if (
        typeof v === "object" &&
        v !== null &&
        typeof (v as { code?: unknown }).code === "string"
      ) {
        code = (v as { code: string }).code;
      }
    }
    const respuesta: Respuesta = {
      status: res.status,
      headers: res.headers,
      texto,
      requestId,
      code,
      json,
    };

    if (res.status === 429) {
      estado.abortado = donde;
      throw new Error(`429 en ${donde}: se aborta la corrida (${describir(respuesta)}).`);
    }
    if (res.status >= 500 && res.status !== 503) {
      const linea = `HALLAZGO 5xx: ${donde} → ${describir(respuesta)}`;
      estado.hallazgos500.push(linea);
      console.error(linea);
    }
    return respuesta;
  }

  /**
   * F5-07d1 · Una petición TAL CUAL (sin `Origin`, por trozos, otro `Content-Type`, `DELETE`, `OPTIONS`…). Misma guardia
   * (el origen sale de ella), mismos contadores y misma revisión de cabeceras que `llamar`, salvo las respuestas de la
   * plataforma (405, `OPTIONS` y las que no traen `X-Request-Id`). Aquí CUALQUIER 5xx (también 503) es un hallazgo.
   * `origin`: ausente → el de staging en lo que no es GET; `null` → ninguno. Un 429 aborta salvo `permitir429`.
   */
  async function crudo(
    ruta: string,
    op: Omit<OpcionesCrudas, "origin" | "cookie"> & {
      origin?: string | null;
      sesion?: SesionStaging | null;
      cookies?: ReadonlyMap<string, string>;
      etiqueta?: string;
      permitir429?: boolean;
    },
  ): Promise<Respuesta> {
    const etiqueta = op.etiqueta ?? `${op.metodo} ${ruta.split("?")[0]}`;
    const donde = `${etiqueta} (${op.sesion?.sujeto ?? "An"})`;
    if (estado.abortado !== null) {
      throw new Error(
        `Corrida abortada por un 429 en ${estado.abortado}: no se hacen más peticiones.`,
      );
    }
    if (/^\/api\/v1\/invitations\/(preview|accept)$/.test(ruta) && op.sesion) {
      if (traeToken(op.cuerpo)) {
        const n = (estado.invitaciones.get(op.sesion.sujeto) ?? 0) + 1;
        if (n > INVITACIONES_MAXIMAS_POR_PERSONA) {
          throw new Error(
            `Se pasaría de ${INVITACIONES_MAXIMAS_POR_PERSONA} llamadas a E-16 y E-17 para ${op.sesion.sujeto}: no se hace.`,
          );
        }
        estado.invitaciones.set(op.sesion.sujeto, n);
      }
    }
    const jarra = op.cookies ?? op.sesion?.cookies;
    const origin = op.origin === undefined ? (op.metodo === "GET" ? null : origen) : op.origin;
    estado.peticiones++;
    let cruda;
    try {
      cruda = await peticionCruda(origen, ruta, {
        ...op,
        origin,
        cookie: jarra && jarra.size > 0 ? cabeceraCookie(jarra) : undefined,
      });
    } catch (e) {
      throw new Error(`Fallo de red en ${donde} (${e instanceof Error ? e.message : "error"}).`, {
        cause: e,
      });
    }
    if (op.sesion && !op.cookies) op.sesion.aplicar(cruda.headers.getSetCookie());
    const respuesta = construirRespuesta(cruda.status, cruda.headers, cruda.texto);
    if (op.metodo !== "OPTIONS" && cruda.status !== 405 && respuesta.requestId !== null) {
      revisarCabeceras(donde, cruda, ruta.split("?")[0] ?? ruta);
    }
    if (cruda.status === 429 && op.permitir429 !== true) {
      estado.abortado = donde;
      throw new Error(`429 en ${donde}: se aborta la corrida (${describir(respuesta)}).`);
    }
    if (cruda.status >= 500) {
      const linea = `HALLAZGO 5xx: ${donde} → ${describir(respuesta)}`;
      estado.hallazgos500.push(linea);
      console.error(linea);
    }
    return respuesta;
  }

  /** E-05. Cuenta el login: más de dos por cuenta en una corrida lanza sin llamar. */
  async function iniciarSesion(sujeto: SujetoReal): Promise<SesionStaging> {
    const n = (estado.logins.get(sujeto) ?? 0) + 1;
    if (n > LOGINS_MAXIMOS_POR_CUENTA) {
      throw new Error(
        `Se pasaría de ${LOGINS_MAXIMOS_POR_CUENTA} logins de ${sujeto} en esta corrida: no se hace.`,
      );
    }
    estado.logins.set(sujeto, n);
    const { correo, clave } = credenciales(sujeto, env);
    const sesion = new SesionStaging(sujeto);
    const res = await llamar("/api/v1/auth/login", {
      metodo: "POST",
      cuerpo: { email: correo, password: clave },
      etiqueta: "E-05 login",
      // Sin sesión todavía: la jarra se llena con la respuesta.
    });
    if (res.status !== 204) {
      throw new Error(`Login de ${sujeto} (E-05): esperado 204, obtenido ${describir(res)}.`);
    }
    sesion.aplicar(res.headers.getSetCookie());
    if (sesion.cookies.size === 0)
      throw new Error(`Login de ${sujeto} (E-05): no llegó la cookie.`);
    return sesion;
  }

  /**
   * Presenta un refresh token directamente a Supabase Auth (`/auth/v1/token?grant_type=refresh_token`) con la clave PUBLICABLE
   * de staging (c12 y c13). Nunca usa la clave secreta: si la variable no parece publicable, lanza sin llamar.
   */
  async function refrescarEnSupabase(tokenDeRefresco: string) {
    const url = env.STAGING_SUPABASE_URL;
    const clave = env.STAGING_CLAVE_PUBLICABLE;
    if (!url || !clave) {
      throw new Error(
        "Faltan STAGING_SUPABASE_URL y STAGING_CLAVE_PUBLICABLE (usa scripts-local/staging.mjs).",
      );
    }
    if (!new URL(url).protocol.startsWith("https"))
      throw new Error("STAGING_SUPABASE_URL debe ser https.");
    if (!esClavePublicable(clave)) {
      throw new Error(
        "STAGING_CLAVE_PUBLICABLE no parece una clave publicable (¿es la secreta?): no se usa.",
      );
    }
    if (estado.abortado !== null)
      throw new Error("Corrida abortada por un 429: no se hacen más peticiones.");
    estado.peticiones++;
    let res: Response;
    let cuerpo: unknown;
    try {
      res = await fetch(new URL("/auth/v1/token?grant_type=refresh_token", url), {
        method: "POST",
        headers: { apikey: clave, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: tokenDeRefresco }),
        signal: AbortSignal.timeout(60_000),
      });
      cuerpo = await res.json().catch(() => undefined);
    } catch (e) {
      throw new Error(
        `Fallo de red al refrescar en Supabase (${e instanceof Error ? e.name : "error"}).`,
        { cause: e },
      );
    }
    if (res.status === 429) {
      estado.abortado = "Supabase Auth (refresh)";
      throw new Error("429 en Supabase Auth (refresh): se aborta la corrida.");
    }
    const o = (typeof cuerpo === "object" && cuerpo !== null ? cuerpo : {}) as Record<
      string,
      unknown
    >;
    return {
      status: res.status,
      code:
        typeof o.error_code === "string"
          ? o.error_code
          : typeof o.code === "string"
            ? o.code
            : null,
      /** El refresh token nuevo si el canje fue válido (para seguir usando esa sesión). */
      refreshToken: typeof o.refresh_token === "string" ? o.refresh_token : null,
    };
  }

  return {
    origen,
    llamar,
    iniciarSesion,
    crudo,
    refrescarEnSupabase,
    estado,
    contadores: { celdas: 0, paresIdor: 0, escriturasValidas: 0, cuerposCruzados: 0 },
  };
}
