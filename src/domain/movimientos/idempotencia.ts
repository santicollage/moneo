/** STUB de F5-04a (commit de pruebas en rojo). */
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

export const mismoCuerpo: (a: CuerpoMovimiento, b: CuerpoMovimiento) => boolean = () => {
  throw new Error("no implementado (F5-04a)");
};
