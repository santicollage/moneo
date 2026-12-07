/**
 * Repetir el mes anterior (F5-05c, UC-23, A-11, EN-29.3, D5, P1 a P3). TypeScript puro.
 * STUB del commit de pruebas en rojo: la implementación llega en el commit siguiente.
 */
export type CategoriaParaRepetir = {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
  /** neto(p−1): el monto de la celda de p−1 (0 si no hay fila). */
  readonly anteriorCents: bigint;
  /** El monto de la celda de p (0 si no hay fila o está en 0). */
  readonly actualCents: bigint;
};

export type ItemRepetir = {
  readonly categoryId: string;
  readonly name: string;
  readonly amountCents: bigint;
};

export type RazonVacia = "no_previous_allocations" | "all_already_allocated";

export type VistaPreviaDeRepetir = {
  readonly items: readonly ItemRepetir[];
  readonly totalCents: bigint;
  readonly porAsignarAhoraCents: bigint;
  readonly porAsignarDespuesCents: bigint;
  readonly faltanteCents: bigint;
  readonly emptyReason: RazonVacia | null;
  readonly fingerprint: string;
};

export type DecisionRepetir =
  | { readonly tipo: "vacio" }
  | { readonly tipo: "preview_stale" }
  | { readonly tipo: "sin_por_asignar"; readonly faltanteCents: bigint }
  | { readonly tipo: "escribir"; readonly items: readonly ItemRepetir[] };

export const huellaDeItems: (
  items: readonly { readonly categoryId: string; readonly amountCents: bigint }[],
) => string = () => {
  throw new Error("huellaDeItems: sin implementar");
};

export const vistaPreviaDeRepetir: (
  categorias: readonly CategoriaParaRepetir[],
  porAsignar: bigint,
) => VistaPreviaDeRepetir = () => {
  throw new Error("vistaPreviaDeRepetir: sin implementar");
};

export const decidirRepetir: (
  vista: VistaPreviaDeRepetir,
  huellaRecibida: string,
) => DecisionRepetir = () => {
  throw new Error("decidirRepetir: sin implementar");
};
