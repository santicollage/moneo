/** STUB de F5-04a (commit de pruebas en rojo). */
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

export const primeraReferenciaInvalida: (
  e: EntradaReferencias,
  f: FotoReferencias,
) => CampoReferencia | null = () => {
  throw new Error("no implementado (F5-04a)");
};
