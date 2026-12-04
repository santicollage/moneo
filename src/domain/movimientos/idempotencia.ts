/**
 * Cuerpo normalizado de un movimiento para la idempotencia (A-4, M-11, EN-28): la clave repetida solo
 * devuelve el movimiento guardado si el cuerpo nuevo coincide con la fila ACTUAL en todo esto. «Ausente»
 * es `null` (subcategoría, nota, contracuenta). Los ids se comparan sin distinguir mayúsculas.
 */
export type CuerpoMovimiento = {
  readonly kind: string;
  readonly amountCents: bigint;
  readonly accountId: string;
  readonly counterAccountId: string | null;
  readonly categoryId: string | null;
  readonly subcategoryId: string | null;
  readonly occurredOn: string;
  readonly note: string | null;
};

const mismoId = (a: string | null, b: string | null): boolean =>
  a === null || b === null ? a === b : a.toLowerCase() === b.toLowerCase();

export function mismoCuerpo(a: CuerpoMovimiento, b: CuerpoMovimiento): boolean {
  return (
    a.kind === b.kind &&
    a.amountCents === b.amountCents &&
    mismoId(a.accountId, b.accountId) &&
    mismoId(a.counterAccountId, b.counterAccountId) &&
    mismoId(a.categoryId, b.categoryId) &&
    mismoId(a.subcategoryId, b.subcategoryId) &&
    a.occurredOn === b.occurredOn &&
    a.note === b.note
  );
}
