/** El plan de un periodo en el dominio (D-c de F5-05a). STUB del commit de pruebas en rojo. */
import type { EstadoCategoria } from "./estado";

export const GRUPOS = ["needs", "wants", "savings", "investment"] as const;
export type GrupoCategoria = (typeof GRUPOS)[number];

export type CifrasCategoria = {
  readonly id: string;
  readonly name: string;
  readonly nameKey: string;
  readonly group: GrupoCategoria;
  readonly archived: boolean;
  readonly allocated: bigint;
  readonly spent: bigint;
  readonly available: bigint;
  readonly allocationVersion: number | null;
};

export type CategoriaPlan = {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
  readonly carryover: bigint;
  readonly allocated: bigint;
  readonly spent: bigint;
  readonly available: bigint;
  readonly funds: bigint;
  readonly status: EstadoCategoria;
  readonly allocationVersion: number | null;
};

export type GrupoPlan = {
  readonly group: GrupoCategoria;
  readonly allocated: bigint;
  readonly spent: bigint;
  readonly available: bigint;
  readonly categories: readonly CategoriaPlan[];
};

export type GruposArmados = {
  readonly grupos: readonly GrupoPlan[];
  readonly overspentCount: number;
  /** Σ D de TODAS las categorías (también las archivadas que no se muestran). */
  readonly sumaDisponibles: bigint;
};

export function armarGrupos(cifras: readonly CifrasCategoria[]): GruposArmados {
  void cifras;
  throw new Error("F5-05a: armarGrupos pendiente");
}

export type EntradaPlan = {
  readonly categorias: readonly {
    readonly id: string;
    readonly name: string;
    readonly nameKey: string;
    readonly group: GrupoCategoria;
    readonly archived: boolean;
  }[];
  readonly cuentas: readonly {
    readonly id: string;
    readonly openingBalanceCents: bigint;
    readonly deleted: boolean;
  }[];
  readonly asignaciones: readonly {
    readonly categoryId: string;
    /** `YYYY-MM-01`. */
    readonly periodo: string;
    readonly centavos: bigint;
    readonly version: number;
  }[];
  readonly movimientos: readonly {
    readonly kind:
      "income" | "expense" | "refund" | "transfer" | "balance_adjustment" | "closing_adjustment";
    readonly direction: "inflow" | "outflow" | null;
    readonly amountCents: bigint;
    readonly accountId: string;
    readonly counterAccountId: string | null;
    readonly categoryId: string | null;
    /** `YYYY-MM-DD`. */
    readonly occurredOn: string;
    readonly voided: boolean;
  }[];
};

export type PlanDominio = GruposArmados & {
  /** PA global: E − Σ todas las asignaciones. */
  readonly porAsignar: bigint;
};

export function planDelPeriodo(entrada: EntradaPlan, periodo: string): PlanDominio {
  void [entrada, periodo];
  throw new Error("F5-05a: planDelPeriodo pendiente");
}
