/**
 * Repositorio del plan (F5-03, F5-05a, D1, D-a, RN-03, RN-04, RN-21, EN-8, EN-12, ADR-006).
 *
 * Aquí vive, UNA sola vez, la definición de D(c, p) en SQL: los fragmentos `sqlAsignado`, `sqlGastoNeto` y `sqlDisponible`.
 * Los usan `disponibleCategoria` (una categoría: E-35, E-29…) y `leerCifrasDelPlan` (todas las del espacio, o una: E-41 y
 * el `status` de `categoryAfter`). Su gemela pura es `src/domain/plan/` (`disponible`, `planDelPeriodo`). Nadie más escribe
 * estas sumas ni lee `allocation` (lo vigila `tests/politicas/categorias.test.ts`). También vive aquí la única escritura de la
 * celda de asignación que necesita archivar una categoría (E-42 llega en F5-05b).
 *
 * Firma `(tx, spaceId, …)` sin excepciones. Solo se escriben columnas con permiso de `moneo_app`:
 * INSERT en `allocation`; UPDATE de `amount_cents`, `updated_at`, `updated_by_id` y `version`.
 */
import { auditar } from "../shared/db/auditoria";
import { sqlEntrada } from "../shared/db/entrada";
import { empty, sql, type Sql } from "../shared/db/fragmentos";
import type { Tx } from "../shared/db/locks";

/**
 * Σ asignaciones de la categoría `categoria` (una expresión SQL: una columna o un parámetro `::uuid`): las del periodo ≤ p, o
 * solo las del periodo p con `soloPeriodo` (A(c, p)). `periodo` es el primer día del mes, `YYYY-MM-01`. Una sola subconsulta
 * sobre `allocation`: nunca va unida con los movimientos (un cruce con `SUM` contaría doble).
 */
function sqlAsignado(spaceId: string, categoria: Sql, periodo: string, soloPeriodo: boolean): Sql {
  const filtro = soloPeriodo ? sql`a.period = ${periodo}::date` : sql`a.period <= ${periodo}::date`;
  return sql`(SELECT COALESCE(SUM(a.amount_cents), 0) FROM allocation a
      WHERE a.space_id = ${spaceId}::uuid AND a.category_id = ${categoria} AND ${filtro})`;
}

/**
 * Σ (gastos − reembolsos) de la categoría con `occurred_on` < primer día de p + 1 (acumulado: lo que entra en D), o solo los
 * del mes de p con `soloMes` (G(c, p)). Sin movimientos anulados ni de cuentas borradas (la cuenta y, si hay, la contracuenta:
 * `EXISTS`, nunca `IN (account_id, counter_account_id)`). Subconsulta separada de las asignaciones; `SUM` llega como numeric y
 * quien la usa la lleva a `bigint`.
 */
function sqlGastoNeto(spaceId: string, categoria: Sql, periodo: string, soloMes: boolean): Sql {
  const desde = soloMes ? sql`AND m.occurred_on >= ${periodo}::date` : empty;
  return sql`(SELECT COALESCE(SUM(CASE WHEN m.kind = 'expense' THEN m.amount_cents ELSE -m.amount_cents END), 0)
       FROM movement m
      WHERE m.space_id = ${spaceId}::uuid AND m.category_id = ${categoria}
        AND m.kind IN ('expense', 'refund') AND m.voided_at IS NULL
        ${desde}
        AND m.occurred_on < (${periodo}::date + INTERVAL '1 month')::date
        AND EXISTS (SELECT 1 FROM account c1
                     WHERE c1.id = m.account_id AND c1.space_id = m.space_id AND c1.deleted_at IS NULL)
        AND (m.counter_account_id IS NULL
             OR EXISTS (SELECT 1 FROM account c2
                         WHERE c2.id = m.counter_account_id AND c2.space_id = m.space_id
                           AND c2.deleted_at IS NULL)))`;
}

/** D(c, p) en centavos, como expresión `bigint`: Σ asignaciones con periodo ≤ p − Σ (gastos − reembolsos) hasta el fin de p (RN-04). */
function sqlDisponible(spaceId: string, periodo: string, categoria: Sql): Sql {
  return sql`(${sqlAsignado(spaceId, categoria, periodo, false)} - ${sqlGastoNeto(spaceId, categoria, periodo, false)})::bigint`;
}

/** D(c, p) de UNA categoría. Una categoría que no existe da 0 (no hay filas que sumar). */
export async function disponibleCategoria(
  tx: Tx,
  spaceId: string,
  categoryId: string,
  periodo: string,
): Promise<bigint> {
  const filas = await tx.$queryRaw<{ disponible: bigint }[]>`
    SELECT ${sqlDisponible(spaceId, periodo, sql`${categoryId}::uuid`)} AS disponible`;
  const f = filas[0];
  if (!f) throw new Error("disponibleCategoria sin fila");
  return f.disponible;
}

/** Las cifras de una categoría en un periodo: A(c, p), G(c, p), D(c, p) y la `version` de la celda (c, p). */
export type CifrasDelPlan = {
  readonly id: string;
  readonly name: string;
  readonly nameKey: string;
  readonly group: "needs" | "wants" | "savings" | "investment";
  readonly archived: boolean;
  readonly allocated: bigint;
  readonly spent: bigint;
  readonly available: bigint;
  readonly allocationVersion: number | null;
};

type CrudaCifras = {
  id: string;
  name: string;
  name_key: string;
  grp: CifrasDelPlan["group"];
  archived: boolean;
  asignado: bigint;
  gastado: bigint;
  disponible: bigint;
  version: number | null;
};

/**
 * A, G y D del periodo `periodo` (`YYYY-MM-01`) de TODAS las categorías del espacio (activas y archivadas), o solo de
 * `categoryId`. Una sola sentencia, dentro de la foto de quien la llama. Orden: `name_key` y id.
 */
export async function leerCifrasDelPlan(
  tx: Tx,
  spaceId: string,
  periodo: string,
  categoryId?: string,
): Promise<CifrasDelPlan[]> {
  const c = sql`c.id`;
  const filtro = categoryId === undefined ? empty : sql`AND c.id = ${categoryId}::uuid`;
  const filas = await tx.$queryRaw<CrudaCifras[]>`
    SELECT c.id::text AS id, c.name, c.name_key, c."group"::text AS grp, (c.archived_at IS NOT NULL) AS archived,
           ${sqlAsignado(spaceId, c, periodo, true)}::bigint AS asignado,
           ${sqlGastoNeto(spaceId, c, periodo, true)}::bigint AS gastado,
           ${sqlDisponible(spaceId, periodo, c)} AS disponible,
           (SELECT a.version FROM allocation a
             WHERE a.space_id = ${spaceId}::uuid AND a.category_id = c.id AND a.period = ${periodo}::date) AS version
      FROM category c
     WHERE c.space_id = ${spaceId}::uuid ${filtro}
     ORDER BY c.name_key, c.id`;
  return filas.map((f) => ({
    id: f.id,
    name: f.name,
    nameKey: f.name_key,
    group: f.grp,
    archived: f.archived,
    allocated: f.asignado,
    spent: f.gastado,
    available: f.disponible,
    allocationVersion: f.version,
  }));
}

/** RN-03: PA = E − Σ de TODAS las asignaciones del espacio (de cualquier periodo). Puede ser negativo (RN-17). */
export async function porAsignar(tx: Tx, spaceId: string): Promise<bigint> {
  const filas = await tx.$queryRaw<{ pa: bigint }[]>`
    SELECT (${sqlEntrada(spaceId)}
            - (SELECT COALESCE(SUM(a.amount_cents), 0) FROM allocation a WHERE a.space_id = ${spaceId}::uuid))::bigint AS pa`;
  const f = filas[0];
  if (!f) throw new Error("porAsignar sin fila");
  return f.pa;
}

/** W-8: lo que el espacio ya tiene. Solo cuentan los miembros, cuentas y categorías ACTIVOS; el ingreso, no anulado; la celda, ≠ 0. */
export type ConteoSetup = {
  readonly members: number;
  readonly accounts: number;
  readonly categories: number;
  readonly hasIncome: boolean;
  readonly hasAllocations: boolean;
};

export async function contarSetup(tx: Tx, spaceId: string): Promise<ConteoSetup> {
  const filas = await tx.$queryRaw<
    {
      members: number;
      accounts: number;
      categories: number;
      has_income: boolean;
      has_allocations: boolean;
    }[]
  >`
    SELECT (SELECT count(*) FROM membership WHERE space_id = ${spaceId}::uuid AND ended_at IS NULL)::int AS members,
           (SELECT count(*) FROM account
             WHERE space_id = ${spaceId}::uuid AND deleted_at IS NULL AND archived_at IS NULL)::int AS accounts,
           (SELECT count(*) FROM category WHERE space_id = ${spaceId}::uuid AND archived_at IS NULL)::int AS categories,
           EXISTS (SELECT 1 FROM movement
                    WHERE space_id = ${spaceId}::uuid AND kind = 'income' AND voided_at IS NULL) AS has_income,
           EXISTS (SELECT 1 FROM allocation
                    WHERE space_id = ${spaceId}::uuid AND amount_cents <> 0) AS has_allocations`;
  const f = filas[0];
  if (!f) throw new Error("contarSetup sin fila");
  return {
    members: f.members,
    accounts: f.accounts,
    categories: f.categories,
    hasIncome: f.has_income,
    hasAllocations: f.has_allocations,
  };
}

/**
 * RN-21 (EN-8): suma `delta` (negativo al archivar) a la celda (categoría, periodo). Nunca `upsert`:
 * si la celda existe, `UPDATE … WHERE version` (con `version + 1`); si no, `INSERT` con `delta`. Bajo el
 * bloqueo del espacio no puede haber choque; si lo hay (0 filas o violación de unicidad) es un error
 * inesperado (500), no un 409. La auditoría es `allocation/create` o `allocation/update` con
 * `amount_cents: [antes | null, después]` en centavos como texto.
 */
export async function sumarACeldaDeAsignacion(
  tx: Tx,
  spaceId: string,
  categoryId: string,
  periodo: string,
  delta: bigint,
  actorId: string,
): Promise<void> {
  const period = new Date(`${periodo}T00:00:00.000Z`);
  const celda = await tx.allocation.findFirst({
    where: { spaceId, categoryId, period },
    select: { id: true, amountCents: true, version: true },
  });
  if (!celda) {
    const { id } = await tx.allocation.create({
      data: {
        spaceId,
        categoryId,
        period,
        amountCents: delta,
        createdById: actorId,
        updatedById: actorId,
      },
      select: { id: true },
    });
    await auditar(tx, spaceId, actorId, "allocation", id, "create", {
      amount_cents: [null, delta.toString()],
    });
    return;
  }
  const { count } = await tx.allocation.updateMany({
    where: { id: celda.id, spaceId, version: celda.version },
    data: { amountCents: { increment: delta }, updatedById: actorId, version: { increment: 1 } },
  });
  if (count !== 1) throw new Error("celda de asignación cambió bajo el bloqueo del espacio");
  await auditar(tx, spaceId, actorId, "allocation", celda.id, "update", {
    amount_cents: [celda.amountCents.toString(), (celda.amountCents + delta).toString()],
  });
}
