/**
 * Contratos del plan (ADR-007, `12-diseno-api.md` §2.6 y §3.2, EN-12, EN-29, F5-05a).
 *
 * - E-41 (`GET …/plan/{period}`): `period` = `YYYY-MM`. Salida `Plan`: los 4 grupos siempre, en el orden fijo.
 * - `EstadoCategoria` (RN-19, D4): lo comparte `CategoryAfter` de E-29, E-30, E-31 y E-42.
 * - E-42 (`PUT …/plan/{period}/allocations/{categoryId}`, F5-05b): cuerpo `{ amount: SignedMoney, version: int ≥ 1 | null }`;
 *   200 `{ cell, unassigned, categoryAfter }`. `cell.version` es `null` solo en el «sin cambio» de una celda que no existe (c28).
 * - E-43 (`POST …/plan/{period}/allocation-moves`): origen = destino es 400 `same_category` en `toCategoryId` (regla entre campos
 *   del cuerpo: no necesita la base). 200 `{ from, to }`.
 */
import { z } from "zod";
import { Dinero, Version } from "./accounts";
import { Grupo } from "./categories";
import { PositiveMoney, SignedMoney } from "./shared/money";

export const EstadoCategoria = z.enum([
  "normal",
  "threshold",
  "fully_spent",
  "overspent",
  "no_funds",
]);
export type SalidaEstadoCategoria = z.output<typeof EstadoCategoria>;

const Periodo = z.string().regex(/^\d{4}-\d{2}$/);

/** `categoryAfter`: D y `status` de una categoría en un periodo (RN-19). Salida de E-29, E-30, E-31 y E-42. */
export const CategoryAfter = z.strictObject({
  categoryId: z.uuid(),
  period: Periodo,
  available: Dinero,
  status: EstadoCategoria,
});
export type SalidaCategoryAfter = z.output<typeof CategoryAfter>;

export const CategoriaDelPlan = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  archived: z.boolean(),
  carryover: Dinero,
  allocated: Dinero,
  spent: Dinero,
  available: Dinero,
  funds: Dinero,
  status: EstadoCategoria,
  allocationVersion: z.int().nullable(),
});

export const GrupoDelPlan = z.strictObject({
  group: Grupo,
  allocated: Dinero,
  spent: Dinero,
  available: Dinero,
  categories: z.array(CategoriaDelPlan),
});

export const Plan = z.strictObject({
  period: Periodo,
  today: z.iso.date(),
  isCurrent: z.boolean(),
  unassigned: Dinero,
  overspentCount: z.int(),
  consistency: z
    .strictObject({ totalBalance: Dinero, unassignedPlusAvailable: Dinero, difference: Dinero })
    .nullable(),
  setup: z
    .strictObject({
      members: z.int(),
      accounts: z.int(),
      categories: z.int(),
      hasIncome: z.boolean(),
      hasAllocations: z.boolean(),
    })
    .nullable(),
  groups: z.array(GrupoDelPlan),
});
export type SalidaPlan = z.output<typeof Plan>;

/** La celda de asignación (categoría, periodo). `version` es `null` solo si la celda no existe (E-42 sin cambio, c28). */
export const Celda = z.strictObject({
  categoryId: z.uuid(),
  period: Periodo,
  amount: Dinero,
  version: z.int().nullable(),
});
export type SalidaCelda = z.output<typeof Celda>;

/** E-42: `version` es la que el cliente cree vigente; `null` = «no hay celda» (EN-8). */
export const FijarCelda = z.strictObject({ amount: SignedMoney, version: Version.nullable() });
export type EntradaFijarCeldaContrato = z.output<typeof FijarCelda>;

export const CeldaFijada = z.strictObject({
  cell: Celda,
  /** PA global después de la operación. */
  unassigned: Dinero,
  categoryAfter: CategoryAfter,
});
export type SalidaCeldaFijada = z.output<typeof CeldaFijada>;

/** E-43. Origen = destino → 400 con `field: toCategoryId` y `rule: same_category`. */
export const MoverAsignacion = z
  .strictObject({
    fromCategoryId: z.uuid(),
    toCategoryId: z.uuid(),
    amount: PositiveMoney,
    fromVersion: Version.nullable(),
    toVersion: Version.nullable(),
  })
  .refine((v) => v.fromCategoryId.toLowerCase() !== v.toCategoryId.toLowerCase(), {
    path: ["toCategoryId"],
    error: "same_category",
  });
export type EntradaMoverAsignacionContrato = z.output<typeof MoverAsignacion>;

export const AsignacionMovida = z.strictObject({ from: Celda, to: Celda });
export type SalidaAsignacionMovida = z.output<typeof AsignacionMovida>;

// ───────────────────────────── F5-05c: repetir el mes anterior (E-44 y E-45, UC-23, A-11) ─────────────────────────────

/** SHA-256 en hexadecimal, en minúscula (la huella de la vista previa, §3.3). */
export const Huella = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * E-44 (`GET …/plan/{period}/repeat-previous`): la vista previa. `items` son las categorías elegibles en el orden de E-41
 * (`name_key`, id); `unassignedAfter` = PA − `total` (puede ser negativo); `shortfall` = max(0, `total` − PA); `emptyReason` solo
 * con `items` vacío. También viaja en el 409 `preview_stale` de E-45.
 */
export const VistaPreviaRepetir = z.strictObject({
  period: Periodo,
  previousPeriod: Periodo,
  fingerprint: Huella,
  items: z.array(z.strictObject({ categoryId: z.uuid(), name: z.string(), amount: Dinero })),
  total: Dinero,
  unassignedNow: Dinero,
  unassignedAfter: Dinero,
  shortfall: Dinero,
  emptyReason: z.enum(["no_previous_allocations", "all_already_allocated"]).nullable(),
});
export type SalidaVistaPreviaRepetir = z.output<typeof VistaPreviaRepetir>;

/** E-45 (`POST …/plan/{period}/repeat-previous`): la huella que el cliente vio. */
export const RepetirMes = z.strictObject({ fingerprint: Huella });
export type EntradaRepetirMesContrato = z.output<typeof RepetirMes>;

export const MesRepetido = z.strictObject({ created: z.int().min(0), unassigned: Dinero });
export type SalidaMesRepetido = z.output<typeof MesRepetido>;
