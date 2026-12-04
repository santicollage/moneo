/**
 * Referencias de un movimiento nuevo (A-10, RN-08, UC-18, F5-04a). TypeScript puro: decide sobre una
 * «foto» de las cuentas y la categoría que el repositorio leyó bajo el bloqueo del espacio, para poder
 * reutilizarlo en el generador de F5-04c. Una referencia inexistente, de otro espacio, archivada o (una
 * cuenta) borrada es lo mismo: no sirve, y el servicio responde con el mismo cuerpo en los tres casos.
 */
import type { TipoMovimientoNuevo } from "./reglas";

export type CampoReferencia =
  "accountId" | "fromAccountId" | "toAccountId" | "categoryId" | "subcategoryId";

export type FotoReferencias = {
  /** Solo cuentas NO borradas del espacio: una borrada o ajena simplemente no está. */
  readonly cuentas: ReadonlyMap<string, { readonly archived: boolean; readonly openedOn: string }>;
  /** La categoría pedida (con todas sus subcategorías), o `null` si no existe en el espacio. */
  readonly categoria: {
    readonly archived: boolean;
    readonly subcategorias: ReadonlyMap<string, { readonly archived: boolean }>;
  } | null;
};

export type EntradaReferencias = {
  readonly kind: TipoMovimientoNuevo;
  readonly accountId: string;
  readonly counterAccountId: string | null;
  readonly categoryId: string | null;
  readonly subcategoryId: string | null;
};

const cuentaValida = (f: FotoReferencias, id: string): boolean => {
  const c = f.cuentas.get(id);
  return c !== undefined && !c.archived;
};

/**
 * La primera referencia que no sirve, en el orden de la tabla de comportamiento: cuenta (o cuenta de origen),
 * cuenta de destino, categoría y subcategoría. Que la subcategoría no sea de esa categoría es el mismo
 * campo (`subcategoryId`) y el mismo cuerpo que una subcategoría inexistente o archivada.
 */
export function primeraReferenciaInvalida(
  e: EntradaReferencias,
  f: FotoReferencias,
): CampoReferencia | null {
  const origen: CampoReferencia = e.kind === "transfer" ? "fromAccountId" : "accountId";
  if (!cuentaValida(f, e.accountId)) return origen;
  if (e.counterAccountId !== null && !cuentaValida(f, e.counterAccountId)) return "toAccountId";
  if (e.categoryId !== null && (f.categoria === null || f.categoria.archived)) return "categoryId";
  if (e.subcategoryId !== null) {
    const sub = f.categoria?.subcategorias.get(e.subcategoryId);
    if (sub === undefined || sub.archived) return "subcategoryId";
  }
  return null;
}
