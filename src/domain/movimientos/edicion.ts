/**
 * ESQUELETO del commit de pruebas (F5-04b): las firmas existen para que las pruebas compilen; el cuerpo lo
 * escribe el commit siguiente. Cada función lanza hasta entonces.
 */
import type { CuerpoMovimiento } from "./idempotencia";
import type { CampoReferencia, FotoReferencias } from "./referencias";

export type CampoEditable =
  | "amountCents"
  | "accountId"
  | "counterAccountId"
  | "categoryId"
  | "subcategoryId"
  | "occurredOn"
  | "note";

export type CambiosMovimiento = {
  readonly amountCents?: bigint;
  readonly accountId?: string;
  readonly counterAccountId?: string;
  readonly categoryId?: string;
  readonly subcategoryId?: string | null;
  readonly occurredOn?: string;
  readonly note?: string | null;
};

export type ArchivadosGuardados = {
  readonly kind: string;
  readonly accountArchived: boolean;
  readonly counterArchived: boolean;
  readonly categoryArchived: boolean;
};

const pendiente = (...args: readonly unknown[]): never => {
  throw new Error(`pendiente: F5-04b (${args.length})`);
};

export function esAjuste(_kind: string): boolean {
  return pendiente(_kind);
}
export function fusionar(
  _guardado: CuerpoMovimiento,
  _cambios: CambiosMovimiento,
): CuerpoMovimiento {
  return pendiente(_guardado, _cambios);
}
export function camposCambiados(
  _guardado: CuerpoMovimiento,
  _cambios: CambiosMovimiento,
): CampoEditable[] {
  return pendiente(_guardado, _cambios);
}
export function referenciaGuardadaArchivada(_g: ArchivadosGuardados): CampoReferencia | null {
  return pendiente(_g);
}
export function primeraReferenciaInvalidaEnEdicion(
  _resultado: CuerpoMovimiento,
  _cambiados: readonly CampoEditable[],
  _foto: FotoReferencias,
): CampoReferencia | null {
  return pendiente(_resultado, _cambiados, _foto);
}
export function origenIgualDestino(_resultado: CuerpoMovimiento): boolean {
  return pendiente(_resultado);
}
