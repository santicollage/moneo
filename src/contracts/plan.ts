/**
 * Contratos del plan (ADR-007, `12-diseno-api.md` §2.6 y §3.2, EN-12, EN-29, F5-05a).
 *
 * - E-41 (`GET …/plan/{period}`): `period` = `YYYY-MM`. Salida `Plan`: los 4 grupos siempre, en el orden fijo.
 * - `EstadoCategoria` (RN-19, D4): lo comparte `CategoryAfter` de E-29, E-30 y E-31.
 */
import { z } from "zod";
import { Dinero } from "./accounts";
import { Grupo } from "./categories";

export const EstadoCategoria = z.enum([
  "normal",
  "threshold",
  "fully_spent",
  "overspent",
  "no_funds",
]);
export type SalidaEstadoCategoria = z.output<typeof EstadoCategoria>;

const Periodo = z.string().regex(/^\d{4}-\d{2}$/);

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
