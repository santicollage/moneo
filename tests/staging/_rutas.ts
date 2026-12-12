/**
 * Cómo se arma la petición de cada ruta del registro (`RUTAS`) para la matriz (F5-07a, D3). No hay tabla de resultados
 * esperados aquí: las esperas salen de `MATRIZ` y de `RUTAS` de `src/contracts/shared/routes.ts`.
 *
 *   - una ESCRITURA se manda con el cuerpo `{"__matriz":1}`, que ningún esquema acepta: si pasó la autorización da 400 y no
 *     escribe nada (E-06 y E-07 no tienen cuerpo y quedan fuera: las cubren c12 y c13);
 *   - una LECTURA se manda tal cual y se espera 200;
 *   - E-29 lleva además `Idempotency-Key` válida, para que el 400 venga del cuerpo.
 */
import { CABECERA_IDEMPOTENCIA } from "../../src/contracts/movements";
import type { DefinicionRuta } from "../../src/contracts/shared/routes";
import { expandir } from "./_cliente";
import type { EstadoRecursosY, IdsEspacio } from "./_mundo";

export const MARCA = { __matriz: 1 } as const;

/** Las rutas que no tienen cuerpo ni se pueden probar con uno inválido: se cubren con sesiones nuevas (c12 y c13). */
export const SIN_CUERPO = new Set(["E-06", "E-07"]);

export const esEscritura = (def: DefinicionRuta) => def.method !== "GET";

/** Los parámetros de ruta con los ids de UN espacio (el `spaceId` de la matriz siempre es X). */
export function paramsDe(ids: IdsEspacio, periodo: string): Record<string, string> {
  return {
    spaceId: ids.spaceId,
    accountId: ids.accountId,
    categoryId: ids.categoryId,
    subcategoryId: ids.subcategoryId,
    movementId: ids.movementId,
    invitationId: ids.invitationId,
    period: periodo,
  };
}

export type PeticionRuta = {
  ruta: string;
  metodo: DefinicionRuta["method"];
  cuerpo: unknown;
  cabeceras: Record<string, string> | undefined;
};

export function peticionDe(def: DefinicionRuta, params: Record<string, string>): PeticionRuta {
  return {
    ruta: expandir(def.path, params),
    metodo: def.method,
    cuerpo: esEscritura(def) && !SIN_CUERPO.has(def.id) ? MARCA : undefined,
    cabeceras: def.id === "E-29" ? { [CABECERA_IDEMPOTENCIA]: crypto.randomUUID() } : undefined,
  };
}

/** Los nombres de parámetro de ruta que NO son el espacio ni el periodo: los ids de recursos (c6). */
export function parametrosDeRecurso(def: DefinicionRuta): string[] {
  return [...def.path.matchAll(/:(\w+)/g)]
    .map((m) => m[1] ?? "")
    .filter((p) => p !== "" && p !== "spaceId" && p !== "period");
}

/**
 * El cuerpo VÁLIDO de una escritura sobre un recurso de Y (caso 6): sale del `example` de `RUTAS[id]`, con la `version` o el saldo
 * REALES del recurso de Y (los leyó Ot antes de empezar). Así, si la capa 2 no filtrara por espacio, la escritura entraría de
 * verdad en Y y la prueba lo vería. E-15 no recibe datos: manda `{}`. Si un `example` no trae cuerpo, lanza (no se inventa).
 */
export function cuerpoValidoSobreY(def: DefinicionRuta, y: EstadoRecursosY): unknown {
  if (def.id === "E-15") return {};
  const ejemplo = def.example.body as Record<string, unknown> | undefined;
  if (ejemplo === undefined)
    throw new Error(`${def.id}: el example no trae cuerpo; hay que preguntar.`);
  const version: Record<string, number | null> = {
    "E-21": y.versionCuenta,
    "E-22": y.versionCuenta,
    "E-23": y.versionCuenta,
    "E-24": y.versionCuenta,
    "E-30": y.versionMovimiento,
    "E-31": y.versionMovimiento,
    "E-34": y.versionCategoria,
    "E-35": y.versionCategoria,
    "E-36": y.versionCategoria,
    "E-38": y.versionSubcategoria,
    "E-39": y.versionSubcategoria,
    "E-40": y.versionSubcategoria,
    "E-42": y.versionCelda,
  };
  const cuerpo: Record<string, unknown> = { ...ejemplo };
  if (def.id in version) cuerpo.version = version[def.id];
  if (def.id === "E-25") cuerpo.expectedBalance = y.saldoCuenta;
  return cuerpo;
}
