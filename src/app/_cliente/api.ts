// Cliente de /api/v1 para las pantallas (F6-01a). Es el ÚNICO lugar de src/app con `fetch` (ARQ-13).
// Mismo origen: el navegador manda `Origin` y la cookie `moneo-sesion` (HttpOnly) sola; aquí nunca se toca
// un token de sesión. Los tipos salen de RUTAS: los parámetros del `:nombre` de la ruta, el cuerpo y la
// consulta con `z.input`, los datos con `z.output`.
import type { z } from "zod";
import { CABECERA_IDEMPOTENCIA } from "@/contracts/movements";
import { RUTAS, type DefinicionRuta, type IdRuta } from "@/contracts/shared/routes";

export { textoDeProblema } from "./textos";
export type { IdRuta };

/** `rules`: solo los nombres de las reglas que falló un 400 (nunca los campos ni los valores). */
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
  /** Segundos de `Retry-After`. */
  retryAfter?: number;
  /** Solo `respuesta_inesperada` en una escritura: el servidor sí aceptó el cambio. */
  guardado?: true;
  /** Solo `busy` en una escritura: la conexión pudo perderse al confirmar, no se sabe si se guardó. */
  escritura?: true;
};

// ───────── Tipos: todo sale de RUTAS ─────────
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
/** `CabecerasIdempotencia` usa una clave calculada que TypeScript ve como `string`: no obliga a nada. Por eso la opción propia. */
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

export type ResultadoRuta<I extends IdRuta> =
  ({ ok: true } & RespuestaDe<I>) | { ok: false; problema: Problema };

/** Lo que lanza `pedir`: el problema completo, para que TanStack Query y las pantallas decidan por `code`. */
export class ErrorCliente extends Error {
  constructor(readonly problema: Problema) {
    super(problema.code);
    this.name = "ErrorCliente";
  }
}

// ───────── Qué es una escritura ─────────
/** Rutas que no son GET pero se tratan como lecturas: auth sin sesión (E-02 a E-09) y la vista previa de E-16. */
const POST_COMO_LECTURA: ReadonlySet<string> = new Set([
  "E-02",
  "E-03",
  "E-04",
  "E-05",
  "E-06",
  "E-07",
  "E-08",
  "E-09",
  "E-16",
]);
/**
 * «Escritura» = toda ruta que no es GET, salvo E-02 a E-09 y E-16. La lista de excepciones es explícita: una
 * ruta nueva cuenta como escritura (pierde el reintento y dice «no sabemos si se guardó»).
 */
export function esEscritura(id: IdRuta): boolean {
  return RUTAS[id].method !== "GET" && !POST_COMO_LECTURA.has(id);
}

// ───────── Petición ─────────
const PLAZO_MS = 30_000;
const REGLA = /^[a-z0-9_]{1,40}$/;

type Opciones = {
  params?: Record<string, string>;
  body?: unknown;
  query?: Record<string, unknown>;
  claveIdempotencia?: string;
};

function armarUrl(def: DefinicionRuta, { params, query }: Opciones): string {
  const ruta = def.path.replace(/:(\w+)/g, (_, nombre: string) => {
    const valor = params?.[nombre];
    if (valor === undefined) throw new Error(`falta el parámetro ${nombre} de ${def.id}`);
    // `.` y `..` no se pueden codificar: el navegador los resuelve como carpeta (`%2E%2E` también) y la
    // petición terminaría en otra ruta. Un parámetro vacío tampoco es una ruta.
    if (valor === "" || valor === "." || valor === "..") {
      throw new Error(`parámetro ${nombre} de ${def.id} no válido`);
    }
    return encodeURIComponent(valor);
  });
  const busqueda = new URLSearchParams();
  for (const [campo, valor] of Object.entries(query ?? {})) {
    const valores = Array.isArray(valor) ? valor : [valor];
    for (const v of valores) {
      if (v === undefined || v === null || v === "") continue;
      busqueda.append(campo, String(v));
    }
  }
  const texto = busqueda.toString();
  return texto ? `${ruta}?${texto}` : ruta;
}

type Resultado = { ok: true; status: number; datos: unknown } | { ok: false; problema: Problema };

async function ejecutar(id: IdRuta, opciones: Opciones): Promise<Resultado> {
  const def: DefinicionRuta = RUTAS[id];
  const escritura = esEscritura(id);
  const url = armarUrl(def, opciones);
  const cabeceras: Record<string, string> = {};
  if (opciones.body !== undefined) cabeceras["Content-Type"] = "application/json";
  if (def.headers && opciones.claveIdempotencia !== undefined) {
    cabeceras[CABECERA_IDEMPOTENCIA] = opciones.claveIdempotencia;
  }

  // El plazo cubre también la lectura del cuerpo. `AbortSignal.timeout` no: los relojes falsos no lo controlan.
  const control = new AbortController();
  const temporizador = setTimeout(() => control.abort(), PLAZO_MS);
  let res: Response;
  let texto: string;
  try {
    res = await fetch(url, {
      method: def.method,
      headers: Object.keys(cabeceras).length > 0 ? cabeceras : undefined,
      body: opciones.body === undefined ? undefined : JSON.stringify(opciones.body),
      credentials: "same-origin",
      signal: control.signal,
    });
    texto = await res.text();
  } catch {
    // Sin red o sin respuesta en 30 s. Una escritura pudo llegar al servidor: no se sabe.
    return { ok: false, problema: { code: escritura ? "sin_respuesta" : "network", status: 0 } };
  } finally {
    clearTimeout(temporizador);
  }
  return interpretar(def, escritura, res, texto);
}

function interpretar(
  def: DefinicionRuta,
  escritura: boolean,
  res: Response,
  texto: string,
): Resultado {
  let json: unknown = null;
  let esJson = false;
  if (texto) {
    try {
      json = JSON.parse(texto);
      esJson = true;
    } catch {
      // Cuerpo que no es JSON (p. ej. una página de error del proxy): se trata como sin detalles.
    }
  }

  if (res.ok) {
    const inesperada: Resultado = {
      ok: false,
      problema: {
        code: "respuesta_inesperada",
        status: res.status,
        ...(escritura ? { guardado: true as const } : {}),
      },
    };
    const esquema = def.output[res.status];
    if (esquema === undefined) return inesperada;
    if (esquema === null) return { ok: true, status: res.status, datos: null };
    if (!esJson) return inesperada;
    const r = esquema.safeParse(json);
    return r.success ? { ok: true, status: res.status, datos: r.data } : inesperada;
  }

  return { ok: false, problema: problemaDe(res, json, escritura) };
}

const cadena = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

function problemaDe(res: Response, json: unknown, escritura: boolean): Problema {
  const p = (typeof json === "object" && json !== null ? json : {}) as Record<string, unknown>;
  const espera = res.headers.get("Retry-After");
  const extensiones: Partial<Problema> = {
    field: cadena(p.field),
    maxAssignable: cadena(p.maxAssignable),
    shortfall: cadena(p.shortfall),
    archivedId: cadena(p.archivedId),
    movementId: cadena(p.movementId),
    ...(p.preview !== undefined ? { preview: p.preview } : {}),
    ...(espera !== null && /^\d+$/.test(espera) ? { retryAfter: Number(espera) } : {}),
    ...reglasDe(p.errors),
  };
  const limpias = Object.fromEntries(
    Object.entries(extensiones).filter(([, v]) => v !== undefined),
  );
  const codigo = cadena(p.code);
  // Un 502/504 de la plataforma (sin nuestro `code`) en una escritura: no sabemos si llegó al servidor.
  const dudosa = escritura && res.status >= 500 && codigo === undefined;
  return {
    code: dudosa ? "sin_respuesta" : (codigo ?? "internal"),
    status: res.status,
    requestId: cadena(p.requestId) ?? res.headers.get("X-Request-Id") ?? undefined,
    // `busy` incluye la conexión perdida, que pudo ocurrir al confirmar: el texto no invita a repetir.
    ...(escritura && codigo === "busy" ? { escritura: true as const } : {}),
    ...limpias,
  } as Problema;
}

/** Los nombres de regla de `errors` de un 400 (sin campos ni valores). Sin reglas, ni la propiedad. */
function reglasDe(errors: unknown): { rules?: string[] } {
  if (!Array.isArray(errors)) return {};
  const reglas = (errors as unknown[])
    .map((e) => (typeof e === "object" && e !== null ? (e as { rule?: unknown }).rule : undefined))
    .filter((r): r is string => typeof r === "string" && REGLA.test(r));
  return reglas.length > 0 ? { rules: reglas } : {};
}

/** Devuelve el resultado o lanza un `ErrorCliente` con el problema (para TanStack Query). */
export async function pedir<I extends IdRuta>(
  id: I,
  opciones: OpcionesDe<I>,
): Promise<RespuestaDe<I>> {
  const r = await ejecutar(id, opciones as Opciones);
  if (!r.ok) throw new ErrorCliente(r.problema);
  return { status: r.status, datos: r.datos } as RespuestaDe<I>;
}

/** Nunca lanza: devuelve `{ ok: true, … }` o `{ ok: false, problema }` (formularios de auth). */
export async function intentar<I extends IdRuta>(
  id: I,
  opciones: OpcionesDe<I>,
): Promise<ResultadoRuta<I>> {
  const r = await ejecutar(id, opciones as Opciones);
  return r as ResultadoRuta<I>;
}
