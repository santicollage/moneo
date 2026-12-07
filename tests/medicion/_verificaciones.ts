/**
 * Verificaciones y medidas de la carga del DR (F5-05d, c61), como el dueño y POR SQL escrito aquí: no se fían de la respuesta de un
 * servicio. Conteos exactos, P-1 (saldo total = PA + ΣD del periodo actual, archivadas incluidas), P-5 (toda cuenta archivada o
 * borrada tiene saldo 0) y tamaños (`pg_database_size` y `pg_total_relation_size` por tabla de `public`).
 */
import type pg from "pg";
import type { EstadoEspacio } from "@/domain/espacio";

export type Conteos = {
  movimientos: number;
  anulados: number;
  celdas: number;
  categoriasActivas: number;
  categoriasArchivadas: number;
  cuentas: number;
  /** Filas de `audit_event`: se reporta, no se compara con el plan (lo escriben los servicios). */
  auditoria: number;
};

export async function contar(c: pg.Client, spaceId: string): Promise<Conteos> {
  const r = await c.query<Record<keyof Conteos, string>>(
    `SELECT
       (SELECT count(*) FROM movement WHERE space_id = $1) AS movimientos,
       (SELECT count(*) FROM movement WHERE space_id = $1 AND voided_at IS NOT NULL) AS anulados,
       (SELECT count(*) FROM allocation WHERE space_id = $1) AS celdas,
       (SELECT count(*) FROM category WHERE space_id = $1 AND archived_at IS NULL) AS "categoriasActivas",
       (SELECT count(*) FROM category WHERE space_id = $1 AND archived_at IS NOT NULL) AS "categoriasArchivadas",
       (SELECT count(*) FROM account WHERE space_id = $1) AS cuentas,
       (SELECT count(*) FROM audit_event WHERE space_id = $1) AS auditoria`,
    [spaceId],
  );
  const f = r.rows[0]!;
  return {
    movimientos: Number(f.movimientos),
    anulados: Number(f.anulados),
    celdas: Number(f.celdas),
    categoriasActivas: Number(f.categoriasActivas),
    categoriasArchivadas: Number(f.categoriasArchivadas),
    cuentas: Number(f.cuentas),
    auditoria: Number(f.auditoria),
  };
}

/** Lo que el plan debe dejar en la base (sin `audit_event`), sacado del estado final del dominio. */
export function esperadosDelPlan(estado: EstadoEspacio): Omit<Conteos, "auditoria"> {
  return {
    movimientos: estado.movimientos.length,
    anulados: estado.movimientos.filter((m) => m.voided).length,
    celdas: estado.asignaciones.length,
    categoriasActivas: estado.categorias.filter((x) => !x.archived).length,
    categoriasArchivadas: estado.categorias.filter((x) => x.archived).length,
    cuentas: estado.cuentas.filter((x) => !x.deleted).length,
  };
}

/** Saldo de cada cuenta del espacio: apertura + sus patas no anuladas (la transferencia suma en destino y resta en origen). */
const SQL_SALDOS = `
  SELECT a.id, (a.archived_at IS NOT NULL) AS archivada, (a.deleted_at IS NOT NULL) AS borrada,
         a.opening_balance_cents + COALESCE((
           SELECT SUM(CASE
                 WHEN m.account_id = a.id AND m.kind IN ('income', 'refund') THEN m.amount_cents
                 WHEN m.account_id = a.id AND m.kind IN ('expense', 'transfer') THEN -m.amount_cents
                 WHEN m.counter_account_id = a.id AND m.kind = 'transfer' THEN m.amount_cents
                 WHEN m.account_id = a.id AND m.kind IN ('balance_adjustment', 'closing_adjustment')
                   THEN CASE WHEN m.direction = 'outflow' THEN -m.amount_cents ELSE m.amount_cents END
                 ELSE 0 END)
             FROM movement m
            WHERE m.space_id = a.space_id AND m.voided_at IS NULL
              AND (m.account_id = a.id OR m.counter_account_id = a.id)), 0) AS saldo
    FROM account a WHERE a.space_id = $1`;

export type ResultadoP1 = {
  saldoTotal: bigint;
  porAsignar: bigint;
  sumaDisponibles: bigint;
  diferencia: bigint;
};

/** P-1: Σ saldos de las cuentas no borradas = PA + ΣD de TODAS las categorías (archivadas incluidas) en el periodo actual. */
export async function verificarP1(
  c: pg.Client,
  spaceId: string,
  periodoActual01: string,
  primerDiaSiguiente: string,
): Promise<ResultadoP1> {
  const r = await c.query<{ saldo_total: string; pa: string; suma_d: string }>(
    `WITH saldos AS (${SQL_SALDOS}),
          e AS (
            SELECT COALESCE((SELECT SUM(opening_balance_cents) FROM account WHERE space_id = $1 AND deleted_at IS NULL), 0)
                 + COALESCE((SELECT SUM(amount_cents) FROM movement WHERE space_id = $1 AND voided_at IS NULL AND kind = 'income'), 0)
                 + COALESCE((SELECT SUM(CASE WHEN direction = 'outflow' THEN -amount_cents ELSE amount_cents END)
                               FROM movement WHERE space_id = $1 AND voided_at IS NULL
                                AND kind IN ('balance_adjustment', 'closing_adjustment')), 0) AS e),
          asig AS (SELECT COALESCE(SUM(amount_cents), 0) AS a FROM allocation WHERE space_id = $1),
          disp AS (
            SELECT COALESCE(SUM(
                     COALESCE((SELECT SUM(al.amount_cents) FROM allocation al
                                WHERE al.space_id = $1 AND al.category_id = ca.id AND al.period <= $2::date), 0)
                   - COALESCE((SELECT SUM(CASE WHEN m.kind = 'expense' THEN m.amount_cents
                                               WHEN m.kind = 'refund' THEN -m.amount_cents ELSE 0 END)
                                 FROM movement m
                                WHERE m.space_id = $1 AND m.category_id = ca.id AND m.voided_at IS NULL
                                  AND m.occurred_on < $3::date), 0)), 0) AS d
              FROM category ca WHERE ca.space_id = $1)
      SELECT (SELECT COALESCE(SUM(saldo), 0) FROM saldos WHERE NOT borrada)::text AS saldo_total,
             (e.e - asig.a)::text AS pa,
             disp.d::text AS suma_d
        FROM e, asig, disp`,
    [spaceId, periodoActual01, primerDiaSiguiente],
  );
  const f = r.rows[0]!;
  const saldoTotal = BigInt(f.saldo_total);
  const porAsignar = BigInt(f.pa);
  const sumaDisponibles = BigInt(f.suma_d);
  return {
    saldoTotal,
    porAsignar,
    sumaDisponibles,
    diferencia: saldoTotal - (porAsignar + sumaDisponibles),
  };
}

export type ResultadoP5 = {
  cuentasArchivadasOBorradas: number;
  conSaldoDistintoDeCero: { id: string; saldo: string }[];
};

/** P-5: toda cuenta archivada o borrada tiene saldo 0. Con cero cuentas archivadas o borradas, la prueba es vacía y se dice. */
export async function verificarP5(c: pg.Client, spaceId: string): Promise<ResultadoP5> {
  const r = await c.query<{ id: string; saldo: string }>(
    `WITH saldos AS (${SQL_SALDOS}) SELECT id, saldo::text FROM saldos WHERE archivada OR borrada`,
    [spaceId],
  );
  return {
    cuentasArchivadasOBorradas: r.rows.length,
    conSaldoDistintoDeCero: r.rows.filter((f) => BigInt(f.saldo) !== 0n),
  };
}

export type Tamanos = { baseBytes: bigint; tablas: Record<string, bigint> };

export async function medirTamanos(c: pg.Client): Promise<Tamanos> {
  const db = await c.query<{ b: string }>("SELECT pg_database_size(current_database())::text AS b");
  const t = await c.query<{ relname: string; b: string }>(
    `SELECT c.relname, pg_total_relation_size(c.oid)::text AS b
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname`,
  );
  return {
    baseBytes: BigInt(db.rows[0]!.b),
    tablas: Object.fromEntries(t.rows.map((f) => [f.relname, BigInt(f.b)])),
  };
}

export type DeltaTamanos = { totalBytes: bigint; porTabla: Record<string, bigint> };
export function restarTamanos(despues: Tamanos, antes: Tamanos): DeltaTamanos {
  const porTabla: Record<string, bigint> = {};
  for (const [k, v] of Object.entries(despues.tablas)) porTabla[k] = v - (antes.tablas[k] ?? 0n);
  return { totalBytes: despues.baseBytes - antes.baseBytes, porTabla };
}
