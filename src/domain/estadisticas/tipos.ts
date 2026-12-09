/**
 * Tipos de Estadísticas (F5-06a, E-46, UC-21). TypeScript puro: sin Next, Prisma ni Supabase.
 *
 * Todo en centavos (`bigint`, ADR-004). Los periodos son `YYYY-MM`. El dominio del espacio (`EstadoEspacio`) no guarda el
 * grupo ni el nombre de las categorías ni los nombres de las personas: la gemela los recibe aparte en `CatalogoEstadisticas`.
 */
import type { TitularConNombre } from "../cuentas/saldo";

export const GRUPOS = ["needs", "wants", "savings", "investment"] as const;
export type GrupoEstadisticas = (typeof GRUPOS)[number];

/** Los filtros de E-46, de un solo valor y combinados con AND (D7). `holder` es `"shared"` o un `profileId`. */
export type FiltrosEstadisticas = {
  readonly accountId?: string;
  readonly group?: GrupoEstadisticas;
  readonly categoryId?: string;
  readonly subcategoryId?: string;
  readonly holder?: string;
  readonly trendCategoryId?: string;
};

/** El rango efectivo (D1), tras los valores por defecto: `YYYY-MM` inclusivos. */
export type RangoEstadisticas = { readonly from: string; readonly to: string };

export type CategoriaCatalogo = {
  readonly id: string;
  readonly name: string;
  readonly nameKey: string;
  /** El grupo ACTUAL de la categoría (RN-22). */
  readonly group: GrupoEstadisticas;
};

/** Lo que el estado del espacio no tiene: nombres y grupos actuales, y el nombre de cada persona que fue titular. */
export type CatalogoEstadisticas = {
  readonly categorias: readonly CategoriaCatalogo[];
  /** `profileId` → `displayName` de todo titular posible (activo o con la membresía terminada). */
  readonly nombres: Readonly<Record<string, string>>;
};

export type EntradaPorCategoria = {
  readonly categoryId: string;
  readonly name: string;
  readonly group: GrupoEstadisticas;
  readonly archived: boolean;
  readonly expensesCents: bigint;
};

export type EntradaPorTitular = {
  readonly holder: TitularConNombre;
  readonly expensesCents: bigint;
};

export type ResultadoEstadisticas = {
  readonly range: RangoEstadisticas;
  readonly totals: {
    /** `null` con `group`, `categoryId` o `subcategoryId` (EN-30). */
    readonly incomeCents: bigint | null;
    readonly expensesCents: bigint;
    readonly discrepancyCents: bigint | null;
  };
  readonly byCategory: readonly EntradaPorCategoria[];
  readonly byGroup: readonly {
    readonly group: GrupoEstadisticas;
    readonly expensesCents: bigint;
  }[];
  readonly byHolder: readonly EntradaPorTitular[];
  readonly trend: {
    readonly categoryId: string;
    readonly series: readonly { readonly period: string; readonly expensesCents: bigint }[];
  } | null;
};
