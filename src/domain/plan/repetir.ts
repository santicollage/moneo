/**
 * Repetir el mes anterior (F5-05c, UC-23, A-11, EN-29.3, D5, P1 a P3). TypeScript puro.
 *
 * UNA sola definición de: quiénes son elegibles, el total, PA después, el faltante, `emptyReason` y la huella. La usan la vista
 * previa (E-44), la confirmación bajo el bloqueo (E-45) y `espacio/aplicar.ts` (el dominio sin base de datos que comparan las
 * propiedades y el caso 46). Aquí solo se decide: no se lee ni se escribe.
 *
 * Elegible (A3 a A5, M-10): categoría ACTIVA hoy, celda del periodo sin fila o en 0 (una celda positiva o negativa la excluye) y
 * neto(p−1) > 0. El monto copiado es neto(p−1) = el monto de su celda de p−1 (ya incluye lo movido con E-43, S7).
 *
 * Orden de la decisión de E-45 (tabla de la orden): conjunto vacío → huella → PA → escribir. El vacío gana a la huella (D5) y la
 * huella a PA (la huella no incluye PA: si solo cambió PA y alcanza, se aplica).
 *
 * La huella usa `node:crypto` (ninguna regla de ARQ-01 lo impide: no es Next, Prisma ni Supabase).
 */
import { createHash } from "node:crypto";
import { faltaPorAsignar } from "./asignacion";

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
  /** Las elegibles, en el orden en que llegaron las categorías. */
  readonly items: readonly ItemRepetir[];
  readonly totalCents: bigint;
  readonly porAsignarAhoraCents: bigint;
  /** PA − total (puede ser negativo). */
  readonly porAsignarDespuesCents: bigint;
  /** max(0, total − PA): `faltaPorAsignar` (P2). */
  readonly faltanteCents: bigint;
  /** Solo con `items` vacío (P1). */
  readonly emptyReason: RazonVacia | null;
  readonly fingerprint: string;
};

export type DecisionRepetir =
  | { readonly tipo: "vacio" }
  | { readonly tipo: "preview_stale" }
  | { readonly tipo: "sin_por_asignar"; readonly faltanteCents: bigint }
  | { readonly tipo: "escribir"; readonly items: readonly ItemRepetir[] };

/**
 * c56: SHA-256 en hexadecimal (minúsculas) de las líneas `${categoryId}:${amountCents}` (centavos enteros, sin decimales)
 * ordenadas por `categoryId` y unidas con `\n`. No depende del orden de entrada ni de PA; el conjunto vacío es el SHA-256 de la
 * cadena vacía.
 */
export function huellaDeItems(
  items: readonly { readonly categoryId: string; readonly amountCents: bigint }[],
): string {
  const lineas = [...items]
    .sort((a, b) => (a.categoryId < b.categoryId ? -1 : a.categoryId > b.categoryId ? 1 : 0))
    .map((i) => `${i.categoryId}:${i.amountCents}`);
  return createHash("sha256").update(lineas.join("\n")).digest("hex");
}

/** La vista previa de E-44 (y lo que E-45 recalcula bajo el bloqueo) con las categorías del espacio y PA de la MISMA foto. */
export function vistaPreviaDeRepetir(
  categorias: readonly CategoriaParaRepetir[],
  porAsignar: bigint,
): VistaPreviaDeRepetir {
  const items = categorias
    .filter((c) => !c.archived && c.anteriorCents > 0n && c.actualCents === 0n)
    .map((c) => ({ categoryId: c.id, name: c.name, amountCents: c.anteriorCents }));
  const totalCents = items.reduce((suma, i) => suma + i.amountCents, 0n);
  // P1: sin items, «no había nada que repetir» salvo que alguna activa tuviera neto > 0 (y todas ya tienen su celda).
  const habiaQueRepetir = categorias.some((c) => !c.archived && c.anteriorCents > 0n);
  const emptyReason: RazonVacia | null =
    items.length > 0 ? null : habiaQueRepetir ? "all_already_allocated" : "no_previous_allocations";
  return {
    items,
    totalCents,
    porAsignarAhoraCents: porAsignar,
    porAsignarDespuesCents: porAsignar - totalCents,
    faltanteCents: faltaPorAsignar(porAsignar, totalCents),
    emptyReason,
    fingerprint: huellaDeItems(items),
  };
}

/** E-45 (tabla #6 a #9): `vista` es la recalculada bajo el bloqueo; `huellaRecibida`, la que mandó el cliente. */
export function decidirRepetir(
  vista: VistaPreviaDeRepetir,
  huellaRecibida: string,
): DecisionRepetir {
  if (vista.items.length === 0) return { tipo: "vacio" };
  if (vista.fingerprint !== huellaRecibida) return { tipo: "preview_stale" };
  if (vista.faltanteCents > 0n)
    return { tipo: "sin_por_asignar", faltanteCents: vista.faltanteCents };
  return { tipo: "escribir", items: vista.items };
}
