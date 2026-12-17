// Cliente mínimo de /api/v1 para las páginas (F4-05c). Mismo origen: el navegador manda `Origin`
// y la cookie `moneo-sesion` (HttpOnly) sola; aquí nunca se toca un token de sesión.

/** `rules`: solo los nombres de las reglas que falló un 400 (nunca los valores). */
import type { z } from "zod";
import type { IdRuta, RUTAS } from "@/contracts/shared/routes";

export type Problema = {
  code: string;
  status: number;
  requestId?: string;
  rules?: string[];
  field?: string;
  maxAssignable?: string;
  shortfall?: string;
  preview?: unknown;
  archivedId?: string;
  movementId?: string;
  /** Segundos de Retry-After. */
  retryAfter?: number;
  /** Solo respuesta_inesperada en una escritura: el servidor sí aceptó el cambio. */
  guardado?: true;
};
export type Resultado<T> =
  { ok: true; status: number; datos: T } | { ok: false; problema: Problema };

export async function llamar<T = null>(
  ruta: string,
  metodo: "GET" | "POST",
  cuerpo?: unknown,
): Promise<Resultado<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${ruta}`, {
      method: metodo,
      headers: cuerpo === undefined ? undefined : { "Content-Type": "application/json" },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      credentials: "same-origin",
    });
  } catch {
    return { ok: false, problema: { code: "network", status: 0 } };
  }
  const texto = await res.text();
  let json: unknown = null;
  if (texto) {
    try {
      json = JSON.parse(texto);
    } catch {
      // Cuerpo que no es JSON (p. ej. una página de error del proxy): se trata como sin detalles.
    }
  }
  if (res.ok) return { ok: true, status: res.status, datos: json as T };
  const p = (json ?? {}) as { code?: string; requestId?: string; errors?: unknown };
  return {
    ok: false,
    problema: {
      code: p.code ?? "internal",
      status: res.status,
      requestId: p.requestId ?? res.headers.get("X-Request-Id") ?? undefined,
      ...reglasDe(p.errors),
    },
  };
}

const TEXTOS: Record<string, string> = {
  network: "No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.",
  invalid_credentials: "Correo o contraseña incorrectos.",
  email_not_confirmed: "Primero confirma tu correo.",
  too_many_attempts: "Demasiados intentos. Espera unos minutos.",
  link_invalid: "El enlace no sirve o ya venció. Pide uno nuevo.",
  origin_mismatch: "No se pudo verificar el origen de la petición.",
  busy: "El servidor está ocupado. Intenta de nuevo en un momento.",
  unavailable: "El servicio no está disponible ahora. Intenta más tarde.",
  invalid_request: "Revisa los datos e intenta de nuevo.",
};

export function textoDeProblema(p: Problema): string {
  const base = TEXTOS[p.code] ?? "Ocurrió un error inesperado.";
  return p.requestId ? `${base} (código ${p.requestId})` : base;
}

const REGLA = /^[a-z0-9_]{1,40}$/;
/** Los nombres de regla de `errors` de un 400 (sin campos ni valores). Sin reglas, ni la propiedad. */
function reglasDe(errors: unknown): { rules?: string[] } {
  if (!Array.isArray(errors)) return {};
  const reglas = (errors as unknown[])
    .map((e) => (typeof e === "object" && e !== null ? (e as { rule?: unknown }).rule : undefined))
    .filter((r): r is string => typeof r === "string" && REGLA.test(r));
  return reglas.length > 0 ? { rules: reglas } : {};
}

// ───────── Cliente tipado (F6-01a): los tipos salen de RUTAS ─────────
export type { IdRuta };
type Def<I extends IdRuta> = (typeof RUTAS)[I];

type NombresDe<P extends string> = P extends `${string}:${infer N}/${infer R}`
  ? N | NombresDe<`/${R}`>
  : P extends `${string}:${infer N}`
    ? N
    : never;
type ParamsOpc<I extends IdRuta> = [NombresDe<Def<I>["path"]>] extends [never]
  ? { params?: undefined }
  : { params: Record<NombresDe<Def<I>["path"]>, string> };
type CuerpoOpc<I extends IdRuta> =
  Def<I> extends { input: infer S extends z.ZodType }
    ? Def<I> extends { bodyOptional: true }
      ? { body?: z.input<S> }
      : { body: z.input<S> }
    : { body?: undefined };
type ConsultaOpc<I extends IdRuta> =
  Def<I> extends { query: infer Q extends z.ZodType }
    ? { query?: z.input<Q> }
    : { query?: undefined };
type ClaveOpc<I extends IdRuta> =
  Def<I> extends { headers: z.ZodType }
    ? { claveIdempotencia: string }
    : { claveIdempotencia?: undefined };

export type OpcionesDe<I extends IdRuta> = ParamsOpc<I> &
  CuerpoOpc<I> &
  ConsultaOpc<I> &
  ClaveOpc<I>;

type Salidas<I extends IdRuta> = Def<I>["output"];
export type RespuestaDe<I extends IdRuta> = {
  [S in keyof Salidas<I> & number]: {
    status: S;
    datos: Salidas<I>[S] extends z.ZodType ? z.output<Salidas<I>[S]> : null;
  };
}[keyof Salidas<I> & number];

export class ErrorCliente extends Error {
  constructor(readonly problema: Problema) {
    super(problema.code);
  }
}

export type ResultadoRuta<I extends IdRuta> =
  ({ ok: true } & RespuestaDe<I>) | { ok: false; problema: Problema };

const pendiente = (): never => {
  throw new Error("no implementado");
};
export const pedir: <I extends IdRuta>(id: I, opciones: OpcionesDe<I>) => Promise<RespuestaDe<I>> =
  pendiente;
export const intentar: <I extends IdRuta>(
  id: I,
  opciones: OpcionesDe<I>,
) => Promise<ResultadoRuta<I>> = pendiente;
