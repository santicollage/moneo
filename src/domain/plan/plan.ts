/**
 * El plan de un periodo en el dominio (D-c de F5-05a, RN-03, RN-04, RN-19, EN-12). TypeScript puro.
 *
 * Dos piezas:
 *   - `armarGrupos`: de las cifras de cada categoría (A, G, D del periodo) saca el arrastre, los fondos, el estado, qué
 *     categorías se ven (D7a, D7b), los 4 grupos en su orden fijo (D7c), las sumas por grupo y `overspentCount` (D7e). Lo usa
 *     E-41 con las cifras que lee del SQL. Dentro de cada grupo conserva el orden en que llegan las cifras.
 *   - `planDelPeriodo`: la gemela. Calcula esas cifras POR SU CUENTA desde las filas crudas (asignaciones, movimientos,
 *     cuentas, categorías), sobre `disponible` y `agregados`. No sabe nada de SQL ni de `src/server`: si lo supiera, el
 *     diferencial contra E-41 sería una tautología.
 * Todo es `bigint` en centavos y las fechas son texto ISO (`YYYY-MM-DD`), que ordena igual que el calendario.
 */
import { agregados, type MovimientoSaldo } from "../cuentas/saldo";
import { disponible, primerDiaDelMesSiguiente, type MovimientoDominio } from "./disponible";
import { estadoCategoria, type EstadoCategoria } from "./estado";

export const GRUPOS = ["needs", "wants", "savings", "investment"] as const;
export type GrupoCategoria = (typeof GRUPOS)[number];

/** Lo que el plan necesita saber de una categoría en un periodo; A, G y D ya calculados. */
export type CifrasCategoria = {
  readonly id: string;
  readonly name: string;
  readonly nameKey: string;
  readonly group: GrupoCategoria;
  readonly archived: boolean;
  /** A(c, p). */
  readonly allocated: bigint;
  /** G(c, p). */
  readonly spent: bigint;
  /** D(c, p). */
  readonly available: bigint;
  /** `version` de la celda (c, p); `null` si no hay celda. */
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
  /** Categorías VISIBLES con estado `overspent` (D7e): también las archivadas visibles. */
  readonly overspentCount: number;
  /** Σ D de TODAS las categorías del espacio, también las archivadas que no se muestran (P-3). */
  readonly sumaDisponibles: bigint;
};

/** RN-04: D(p) = D(p − 1) + A(p) − G(p), así que el arrastre es D(p) − A(p) + G(p). */
export function arrastreDe(c: Pick<CifrasCategoria, "allocated" | "spent" | "available">): bigint {
  return c.available - c.allocated + c.spent;
}

/** RN-19 con las cifras de un periodo: la misma función para E-41 y para el `status` de `categoryAfter`. */
export function estadoDeCifras(
  c: Pick<CifrasCategoria, "allocated" | "spent" | "available">,
): EstadoCategoria {
  return estadoCategoria({ carryover: arrastreDe(c), allocated: c.allocated, spent: c.spent });
}

/** EN-12: una activa se ve siempre (D7a); una archivada solo si en ese periodo A, G o D son distintos de 0 (D7b). */
function esVisible(c: CifrasCategoria): boolean {
  return !c.archived || c.allocated !== 0n || c.spent !== 0n || c.available !== 0n;
}

export function armarGrupos(cifras: readonly CifrasCategoria[]): GruposArmados {
  let sumaDisponibles = 0n;
  let overspentCount = 0;
  const porGrupo = new Map<GrupoCategoria, CategoriaPlan[]>(GRUPOS.map((g) => [g, []]));
  // F5-05b (P1, c46b): NO reordena. El orden de cada grupo es el de entrada, que es el del SQL de `leerCifrasDelPlan`
  // (`ORDER BY name_key, id` con la colación de la base): el mismo de E-32. Reordenar aquí lo haría distinto en los acentos.
  for (const c of cifras) {
    sumaDisponibles += c.available;
    if (!esVisible(c)) continue;
    const carryover = arrastreDe(c);
    const status = estadoDeCifras(c);
    if (status === "overspent") overspentCount += 1;
    porGrupo.get(c.group)?.push({
      id: c.id,
      name: c.name,
      archived: c.archived,
      carryover,
      allocated: c.allocated,
      spent: c.spent,
      available: c.available,
      funds: carryover + c.allocated,
      status,
      allocationVersion: c.allocationVersion,
    });
  }
  const grupos = GRUPOS.map((group): GrupoPlan => {
    const categories = porGrupo.get(group) ?? [];
    return {
      group,
      allocated: categories.reduce((s, c) => s + c.allocated, 0n),
      spent: categories.reduce((s, c) => s + c.spent, 0n),
      available: categories.reduce((s, c) => s + c.available, 0n),
      categories,
    };
  });
  return { grupos, overspentCount, sumaDisponibles };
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
  /** PA global (RN-03): E − Σ de TODAS las asignaciones, sea cual sea el periodo consultado. */
  readonly porAsignar: bigint;
};

/** `2026-01-01` → `2025-12-01`. */
function mesAnterior(periodo: string): string {
  const [anio = 0, mes = 1] = periodo.split("-").map(Number);
  return mes === 1 ? `${anio - 1}-12-01` : `${anio}-${String(mes - 1).padStart(2, "0")}-01`;
}

/**
 * El plan del `periodo` (`YYYY-MM-01`) calculado desde las filas crudas y SIN pasar por `armarGrupos` (así el diferencial
 * contra E-41 no comparte el ensamblado): A(c, p) es la celda de ese mes; G(c, p) son los gastos − reembolsos del mes (sin
 * anulados ni de cuentas borradas, la cuenta o la contracuenta); D(p) y el arrastre D(p − 1) salen de `disponible`; el estado,
 * de `estadoCategoria`; la visibilidad, las sumas por grupo y el conteo de sobregiros, de recorridos propios.
 */
export function planDelPeriodo(entrada: EntradaPlan, periodo: string): PlanDominio {
  const borradas = new Set(entrada.cuentas.filter((c) => c.deleted).map((c) => c.id));
  const limite = primerDiaDelMesSiguiente(periodo);
  const anterior = mesAnterior(periodo);
  const porGrupo: Record<GrupoCategoria, CategoriaPlan[]> = {
    needs: [],
    wants: [],
    savings: [],
    investment: [],
  };
  let sumaDisponibles = 0n;
  let sobregiros = 0;
  const ordenadas = [...entrada.categorias].sort((a, b) =>
    a.nameKey < b.nameKey ? -1 : a.nameKey > b.nameKey ? 1 : 0,
  );
  for (const cat of ordenadas) {
    const celdas = entrada.asignaciones.filter((a) => a.categoryId === cat.id);
    const movimientos: MovimientoDominio[] = entrada.movimientos
      .filter((m) => m.categoryId === cat.id)
      .map((m) => ({
        kind: m.kind,
        amountCents: m.amountCents,
        occurredOn: m.occurredOn,
        voided: m.voided,
        cuentaBorrada: borradas.has(m.accountId),
        contraCuentaBorrada: m.counterAccountId !== null && borradas.has(m.counterAccountId),
      }));
    const asignaciones = celdas.map((a) => ({ periodo: a.periodo, centavos: a.centavos }));
    const celda = celdas.find((a) => a.periodo === periodo);
    const asignado = celda?.centavos ?? 0n;
    let gastado = 0n;
    for (const m of movimientos) {
      if (m.voided || m.cuentaBorrada || m.contraCuentaBorrada) continue;
      if (m.occurredOn < periodo || m.occurredOn >= limite) continue;
      gastado += m.kind === "expense" ? m.amountCents : m.kind === "refund" ? -m.amountCents : 0n;
    }
    const disp = disponible(asignaciones, movimientos, periodo);
    sumaDisponibles += disp;
    // El arrastre se lee del mes anterior, no se deduce de D − A + G.
    const arrastre = disponible(asignaciones, movimientos, anterior);
    const estado = estadoCategoria({ carryover: arrastre, allocated: asignado, spent: gastado });
    const seVe = !cat.archived || asignado !== 0n || gastado !== 0n || disp !== 0n;
    if (!seVe) continue;
    if (estado === "overspent") sobregiros += 1;
    porGrupo[cat.group].push({
      id: cat.id,
      name: cat.name,
      archived: cat.archived,
      carryover: arrastre,
      allocated: asignado,
      spent: gastado,
      available: disp,
      funds: arrastre + asignado,
      status: estado,
      allocationVersion: celda?.version ?? null,
    });
  }
  const suma = (cs: readonly CategoriaPlan[], campo: "allocated" | "spent" | "available") => {
    let t = 0n;
    for (const c of cs) t += c[campo];
    return t;
  };
  const paraSaldos: MovimientoSaldo[] = entrada.movimientos.map((m) => ({
    kind: m.kind,
    direction: m.direction,
    amountCents: m.amountCents,
    accountId: m.accountId,
    counterAccountId: m.counterAccountId,
    voided: m.voided,
  }));
  const { entradaCents } = agregados(entrada.cuentas, paraSaldos);
  let asignadoTotal = 0n;
  for (const a of entrada.asignaciones) asignadoTotal += a.centavos;
  return {
    porAsignar: entradaCents - asignadoTotal,
    overspentCount: sobregiros,
    sumaDisponibles,
    grupos: GRUPOS.map((group) => ({
      group,
      allocated: suma(porGrupo[group], "allocated"),
      spent: suma(porGrupo[group], "spent"),
      available: suma(porGrupo[group], "available"),
      categories: porGrupo[group],
    })),
  };
}
