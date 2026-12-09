/**
 * La gemela pura de E-46 (UC-21, F5-06a): las estadísticas de un `EstadoEspacio`. Sin Next, Prisma ni Supabase. Es la
 * definición que el SQL de `stats.repo.ts` debe igualar (el diferencial de F5-06b las compara campo por campo).
 *
 *   - Cuentan los movimientos NO anulados cuyas cuentas (la y, si hay, la contracuenta) no están borradas (RN-24, ADR-006).
 *   - Gastos = Σ `expense` − Σ `refund` (puede ser negativo, RN-09). Ingresos = Σ `income`. Descuadre = Σ ajustes con signo.
 *     Saldos iniciales y transferencias nunca cuentan. Cuentas y categorías archivadas sí.
 *   - El periodo de un movimiento es el mes de `occurredOn`. El grupo es el ACTUAL de la categoría (RN-22).
 *   - Filtros de un valor, con AND (D7). Ids ajenos o inventados no son un error: no coinciden con nada.
 *   - `income` y `discrepancy` son `null` con `group`, `categoryId` o `subcategoryId` (D5, EN-30).
 */
import type { EstadoEspacio, MovimientoEspacio } from "../espacio/estado";
import { periodosDelRango } from "./rango";
import { armarPorTitular } from "./titulares";
import {
  GRUPOS,
  type CatalogoEstadisticas,
  type EntradaPorCategoria,
  type FiltrosEstadisticas,
  type GrupoEstadisticas,
  type RangoEstadisticas,
  type ResultadoEstadisticas,
} from "./tipos";

export function estadisticas(
  estado: EstadoEspacio,
  filtros: FiltrosEstadisticas,
  rango: RangoEstadisticas,
  catalogo: CatalogoEstadisticas,
): ResultadoEstadisticas {
  const cuentas = new Map(estado.cuentas.map((c) => [c.id, c]));
  const categoriasEstado = new Map(estado.categorias.map((c) => [c.id, c]));
  const categoriasCatalogo = new Map(catalogo.categorias.map((c) => [c.id, c]));

  /** ADR-006: no anulado y con las cuentas (cada una de las dos, si la hay) existentes y no borradas. */
  const vigente = (m: MovimientoEspacio): boolean => {
    if (m.voided) return false;
    const cuenta = cuentas.get(m.accountId);
    if (!cuenta || cuenta.deleted) return false;
    if (m.counterAccountId === null) return true;
    const contra = cuentas.get(m.counterAccountId);
    return contra !== undefined && !contra.deleted;
  };
  const enRango = (m: MovimientoEspacio): boolean => {
    const periodo = m.occurredOn.slice(0, 7);
    return periodo >= rango.from && periodo <= rango.to;
  };
  /** Un movimiento «toca» una cuenta si es su origen o su destino (la misma regla que `tocaCuentas`). */
  const toca = (m: MovimientoEspacio, ids: ReadonlySet<string>): boolean =>
    ids.has(m.accountId) || (m.counterAccountId !== null && ids.has(m.counterAccountId));
  const cuentasDelFiltroCuenta =
    filtros.accountId === undefined ? null : new Set([filtros.accountId]);
  const cuentasDelTitular =
    filtros.holder === undefined
      ? null
      : new Set(
          estado.cuentas
            .filter((c) =>
              filtros.holder === "shared"
                ? c.holder.kind === "shared"
                : c.holder.kind === "member" && c.holder.profileId === filtros.holder,
            )
            .map((c) => c.id),
        );
  /** Los filtros de cuenta y titular: valen para todos los tipos (los ingresos y los ajustes tienen cuenta). */
  const pasaCuenta = (m: MovimientoEspacio): boolean =>
    (cuentasDelFiltroCuenta === null || toca(m, cuentasDelFiltroCuenta)) &&
    (cuentasDelTitular === null || toca(m, cuentasDelTitular));
  /** Los filtros de categoría: solo los gastos y reembolsos los tienen. */
  const pasaCategoria = (m: MovimientoEspacio): boolean =>
    (filtros.categoryId === undefined || m.categoryId === filtros.categoryId) &&
    (filtros.subcategoryId === undefined || m.subcategoryId === filtros.subcategoryId) &&
    (filtros.group === undefined ||
      (m.categoryId !== null && categoriasCatalogo.get(m.categoryId)?.group === filtros.group));

  const vivos = estado.movimientos.filter((m) => vigente(m) && pasaCuenta(m));
  const gastos = vivos.filter(
    (m) => (m.kind === "expense" || m.kind === "refund") && pasaCategoria(m),
  );
  const firmado = (m: MovimientoEspacio): bigint =>
    m.kind === "expense" ? m.amountCents : -m.amountCents;
  const enElRango = gastos.filter(enRango);

  const sinCategorias =
    filtros.group === undefined &&
    filtros.categoryId === undefined &&
    filtros.subcategoryId === undefined;
  const sumar = (xs: readonly MovimientoEspacio[], f: (m: MovimientoEspacio) => bigint): bigint =>
    xs.reduce((s, m) => s + f(m), 0n);
  const ingresos = vivos.filter((m) => m.kind === "income" && enRango(m));
  const ajustes = vivos.filter(
    (m) => (m.kind === "balance_adjustment" || m.kind === "closing_adjustment") && enRango(m),
  );

  // byCategory: las que tienen al menos un gasto o reembolso que cuenta (aunque netee 0).
  const porCategoriaId = new Map<string, bigint>();
  for (const m of enElRango) {
    if (m.categoryId === null) continue;
    porCategoriaId.set(m.categoryId, (porCategoriaId.get(m.categoryId) ?? 0n) + firmado(m));
  }
  const byCategory: EntradaPorCategoria[] = [...porCategoriaId.entries()]
    .map(([categoryId, expensesCents]) => {
      const c = categoriasCatalogo.get(categoryId);
      if (!c) throw new Error(`estadisticas: la categoría ${categoryId} no está en el catálogo`);
      return {
        key: c.nameKey,
        fila: {
          categoryId,
          name: c.name,
          group: c.group,
          archived: categoriasEstado.get(categoryId)?.archived ?? false,
          expensesCents,
        },
      };
    })
    .sort(
      (a, b) =>
        (a.fila.expensesCents === b.fila.expensesCents
          ? 0
          : a.fila.expensesCents > b.fila.expensesCents
            ? -1
            : 1) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) ||
        (a.fila.categoryId < b.fila.categoryId
          ? -1
          : a.fila.categoryId > b.fila.categoryId
            ? 1
            : 0),
    )
    .map((x) => x.fila);

  // byGroup: siempre los cuatro, en el orden fijo (D3).
  const grupoDe = (m: MovimientoEspacio): GrupoEstadisticas | undefined =>
    m.categoryId === null ? undefined : categoriasCatalogo.get(m.categoryId)?.group;
  const byGroup = GRUPOS.map((group) => ({
    group,
    expensesCents: sumar(
      enElRango.filter((m) => grupoDe(m) === group),
      firmado,
    ),
  }));

  // byHolder: el titular de la cuenta (no quien registró); la cuenta compartida va entera a «compartida» (UC-21).
  const filasTitular = new Map<
    string,
    { holder: (typeof estado.cuentas)[number]["holder"]; cents: bigint }
  >();
  for (const m of enElRango) {
    const holder = cuentas.get(m.accountId)?.holder;
    if (!holder) continue;
    const clave = holder.kind === "shared" ? "shared" : holder.profileId;
    filasTitular.set(clave, { holder, cents: (filasTitular.get(clave)?.cents ?? 0n) + firmado(m) });
  }
  const byHolder = armarPorTitular(
    estado.miembros.map((profileId) => ({
      profileId,
      displayName: catalogo.nombres[profileId] ?? "",
    })),
    catalogo.nombres,
    [...filasTitular.values()].map((f) => ({ holder: f.holder, expensesCents: f.cents })),
  );

  // trend (D6): un periodo por cada mes del rango, con 0 donde no hay datos; aplica los demás filtros.
  const trend =
    filtros.trendCategoryId === undefined
      ? null
      : {
          categoryId: filtros.trendCategoryId,
          series: periodosDelRango(rango).map((period) => ({
            period,
            expensesCents: sumar(
              enElRango.filter(
                (m) =>
                  m.categoryId === filtros.trendCategoryId && m.occurredOn.slice(0, 7) === period,
              ),
              firmado,
            ),
          })),
        };

  return {
    range: rango,
    totals: {
      incomeCents: sinCategorias ? sumar(ingresos, (m) => m.amountCents) : null,
      expensesCents: sumar(enElRango, firmado),
      discrepancyCents: sinCategorias
        ? sumar(ajustes, (m) => (m.direction === "outflow" ? -m.amountCents : m.amountCents))
        : null,
    },
    byCategory,
    byGroup,
    byHolder,
    trend,
  };
}
