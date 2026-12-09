/**
 * Repositorio de Estadísticas (F5-06a, E-46, UC-21, RN-22, RN-24, ADR-006).
 *
 * Una sentencia por cifra, todas dentro de la foto de quien llama (`withSpaceRead`): nunca un JOIN que multiplique filas (los
 * dos que hay, a `category` y a `account`, son de muchos a uno). Qué es un «gasto que cuenta» (tipos, signo, anulados y cuentas
 * no borradas) NO se escribe aquí: es `shared/db/gasto.ts`, el mismo fragmento del plan (R40). Los ingresos y los ajustes usan
 * `sqlMovimientoVigente`. «Toca la cuenta» es `tocaCuentas`, la única definición (`accounts.repo.ts`). Las sumas son
 * `SUM(...)::bigint`. Firma `(tx, spaceId, …)` sin excepciones. El rango es `occurred_on >= desde AND occurred_on < hasta`.
 *
 * Su gemela pura es `src/domain/estadisticas/`. Sin montos ni ids en ningún log.
 */
import type { FiltrosEstadisticas } from "@/domain/estadisticas";
import { idsEnLista, tocaCuentas } from "../accounts/accounts.repo";
import { join, sql, type Sql } from "../shared/db/fragmentos";
import { sqlGastoQueCuenta, sqlMontoGasto, sqlMovimientoVigente } from "../shared/db/gasto";
import type { Tx } from "../shared/db/locks";

/** El rango de la consulta: `desde` es `YYYY-MM-01` y `hasta` el primer día del mes SIGUIENTE al último (exclusivo). */
export type RangoSql = { readonly desde: string; readonly hasta: string };
/** Los filtros del SQL: los de E-46 menos la tendencia, que tiene su propia sentencia. */
export type FiltrosSql = Omit<FiltrosEstadisticas, "trendCategoryId">;

const todo = (partes: readonly Sql[]): Sql =>
  partes.length === 0 ? sql`TRUE` : join(partes, " AND ");

/** Rango y filtros de cuenta y titular (valen para todos los tipos de movimiento). `m` es la tabla `movement`. */
function dondeDeCuenta(spaceId: string, r: RangoSql, f: FiltrosSql): Sql {
  const partes: Sql[] = [
    sql`m.space_id = ${spaceId}::uuid`,
    sql`m.occurred_on >= ${r.desde}::date`,
    sql`m.occurred_on < ${r.hasta}::date`,
  ];
  if (f.accountId !== undefined) partes.push(tocaCuentas("m", idsEnLista([f.accountId])));
  if (f.holder !== undefined) {
    const deEseTitular =
      f.holder === "shared"
        ? sql`a2.holder_kind = 'shared'`
        : sql`a2.holder_profile_id = ${f.holder}::uuid`;
    partes.push(
      tocaCuentas(
        "m",
        sql`ARRAY(SELECT a2.id FROM account a2 WHERE a2.space_id = ${spaceId}::uuid AND ${deEseTitular})`,
      ),
    );
  }
  return todo(partes);
}

/** Los filtros de categoría (solo los gastos y reembolsos tienen categoría). El grupo es el ACTUAL de la categoría (RN-22). */
function dondeDeCategoria(f: FiltrosSql): Sql {
  const partes: Sql[] = [];
  if (f.categoryId !== undefined) partes.push(sql`m.category_id = ${f.categoryId}::uuid`);
  if (f.subcategoryId !== undefined) partes.push(sql`m.subcategory_id = ${f.subcategoryId}::uuid`);
  if (f.group !== undefined) {
    partes.push(
      sql`EXISTS (SELECT 1 FROM category cg
                   WHERE cg.id = m.category_id AND cg.space_id = m.space_id AND cg."group"::text = ${f.group})`,
    );
  }
  return todo(partes);
}

/** Los gastos y reembolsos que cuentan en el rango, con TODOS los filtros. */
const dondeDeGasto = (spaceId: string, r: RangoSql, f: FiltrosSql): Sql =>
  sql`${sqlGastoQueCuenta("m")} AND ${dondeDeCuenta(spaceId, r, f)} AND ${dondeDeCategoria(f)}`;

export type TotalesCrudos = {
  readonly expensesCents: bigint;
  readonly incomeCents: bigint;
  readonly discrepancyCents: bigint;
};

/** Gastos netos, ingresos y descuadre del rango: una sola sentencia con una subconsulta por cifra. */
export async function leerTotales(
  tx: Tx,
  spaceId: string,
  r: RangoSql,
  f: FiltrosSql,
): Promise<TotalesCrudos> {
  const filas = await tx.$queryRaw<{ gastos: bigint; ingresos: bigint; descuadre: bigint }[]>`
    SELECT (SELECT COALESCE(SUM(${sqlMontoGasto("m")}), 0) FROM movement m
             WHERE ${dondeDeGasto(spaceId, r, f)})::bigint AS gastos,
           (SELECT COALESCE(SUM(m.amount_cents), 0) FROM movement m
             WHERE m.kind = 'income' AND ${sqlMovimientoVigente("m")} AND ${dondeDeCuenta(spaceId, r, f)})::bigint AS ingresos,
           (SELECT COALESCE(SUM(CASE WHEN m.direction = 'outflow' THEN -m.amount_cents ELSE m.amount_cents END), 0)
              FROM movement m
             WHERE m.kind IN ('balance_adjustment', 'closing_adjustment')
               AND ${sqlMovimientoVigente("m")} AND ${dondeDeCuenta(spaceId, r, f)})::bigint AS descuadre`;
  const fila = filas[0];
  if (!fila) throw new Error("leerTotales sin fila");
  return {
    expensesCents: fila.gastos,
    incomeCents: fila.ingresos,
    discrepancyCents: fila.descuadre,
  };
}

export type CategoriaCruda = {
  readonly categoryId: string;
  readonly name: string;
  readonly group: "needs" | "wants" | "savings" | "investment";
  readonly archived: boolean;
  readonly expensesCents: bigint;
};

/**
 * D2: las categorías (activas y archivadas) con al menos un gasto o reembolso que cuenta, aunque netee 0. Orden: gasto
 * descendente, `name_key` y id. El nombre, el grupo y `archived` son los ACTUALES (RN-22).
 */
export async function leerPorCategoria(
  tx: Tx,
  spaceId: string,
  r: RangoSql,
  f: FiltrosSql,
): Promise<CategoriaCruda[]> {
  const filas = await tx.$queryRaw<
    { id: string; name: string; grp: CategoriaCruda["group"]; archived: boolean; gastos: bigint }[]
  >`
    SELECT c.id::text AS id, c.name, c."group"::text AS grp, (c.archived_at IS NOT NULL) AS archived,
           (SELECT COALESCE(SUM(${sqlMontoGasto("m")}), 0) FROM movement m
             WHERE m.category_id = c.id AND ${dondeDeGasto(spaceId, r, f)})::bigint AS gastos
      FROM category c
     WHERE c.space_id = ${spaceId}::uuid
       AND EXISTS (SELECT 1 FROM movement m WHERE m.category_id = c.id AND ${dondeDeGasto(spaceId, r, f)})
     ORDER BY gastos DESC, c.name_key, c.id`;
  return filas.map((c) => ({
    categoryId: c.id,
    name: c.name,
    group: c.grp,
    archived: c.archived,
    expensesCents: c.gastos,
  }));
}

/** D3: los gastos netos de cada grupo que tenga alguno (los que faltan valen 0: quien llama arma los cuatro). RN-22: grupo actual. */
export async function leerPorGrupo(
  tx: Tx,
  spaceId: string,
  r: RangoSql,
  f: FiltrosSql,
): Promise<{ readonly group: string; readonly expensesCents: bigint }[]> {
  const filas = await tx.$queryRaw<{ grp: string; gastos: bigint }[]>`
    SELECT c."group"::text AS grp, SUM(${sqlMontoGasto("m")})::bigint AS gastos
      FROM movement m
      JOIN category c ON c.id = m.category_id AND c.space_id = m.space_id
     WHERE ${dondeDeGasto(spaceId, r, f)}
     GROUP BY c."group"`;
  return filas.map((g) => ({ group: g.grp, expensesCents: g.gastos }));
}

export type TitularCrudo = {
  readonly kind: "member" | "shared";
  readonly profileId: string | null;
  readonly expensesCents: bigint;
};

/** D4: los gastos netos por titular de la CUENTA (no de quien registró), uno por cada titular con algún movimiento que cuenta. */
export async function leerPorTitular(
  tx: Tx,
  spaceId: string,
  r: RangoSql,
  f: FiltrosSql,
): Promise<TitularCrudo[]> {
  const filas = await tx.$queryRaw<
    { kind: "member" | "shared"; profile_id: string | null; gastos: bigint }[]
  >`
    SELECT a.holder_kind::text AS kind, a.holder_profile_id::text AS profile_id,
           SUM(${sqlMontoGasto("m")})::bigint AS gastos
      FROM movement m
      JOIN account a ON a.id = m.account_id AND a.space_id = m.space_id
     WHERE ${dondeDeGasto(spaceId, r, f)}
     GROUP BY a.holder_kind, a.holder_profile_id`;
  return filas.map((t) => ({ kind: t.kind, profileId: t.profile_id, expensesCents: t.gastos }));
}

/** D6: los gastos netos de `categoryId` por periodo (`YYYY-MM`), con los demás filtros. Solo salen los periodos con movimientos. */
export async function leerTendencia(
  tx: Tx,
  spaceId: string,
  r: RangoSql,
  f: FiltrosSql,
  categoryId: string,
): Promise<{ readonly period: string; readonly expensesCents: bigint }[]> {
  const filas = await tx.$queryRaw<{ periodo: string; gastos: bigint }[]>`
    SELECT to_char(m.occurred_on, 'YYYY-MM') AS periodo, SUM(${sqlMontoGasto("m")})::bigint AS gastos
      FROM movement m
     WHERE m.category_id = ${categoryId}::uuid AND ${dondeDeGasto(spaceId, r, f)}
     GROUP BY 1`;
  return filas.map((t) => ({ period: t.periodo, expensesCents: t.gastos }));
}

/**
 * El nombre de cada persona de `ids` que tiene (o tuvo) una membresía en ESTE espacio: los titulares con la membresía terminada
 * no salen de `miembrosActivos`. Una persona sin membresía en el espacio no aparece (S-5).
 */
export async function nombresDePerfiles(
  tx: Tx,
  spaceId: string,
  ids: readonly string[],
): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const filas = await tx.membership.findMany({
    where: { spaceId, profileId: { in: [...ids] } },
    select: { profile: { select: { id: true, displayName: true } } },
  });
  return Object.fromEntries(filas.map((f) => [f.profile.id, f.profile.displayName]));
}
