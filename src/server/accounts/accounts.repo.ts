/**
 * Repositorio de cuentas (F5-02, UC-09, UC-10, UC-16, RN-13, RN-23, M-5, M-6, M-20, EN-14).
 *
 * Firma `(tx, spaceId, …)` sin excepciones: cada consulta filtra por el `spaceId` que recibe, y por
 * el `id` de la cuenta cuando hay uno (segunda capa contra el IDOR: una cuenta de otro espacio no
 * se encuentra). Solo se escriben columnas con permiso de `moneo_app` (`seguridad.md` §6.3):
 * INSERT en `account`, `movement` y `audit_event`; UPDATE de `name`, `type`, `archived_at`,
 * `deleted_at`, `updated_at`, `updated_by_id` y `version` en `account`.
 *
 * El saldo NO se guarda (M-5): sale de `saldo inicial + Σ patas`. Una transferencia es una fila con
 * DOS patas, así que la suma es un `UNION ALL` de la pata de `account_id` y la de
 * `counter_account_id`; nunca un `JOIN … IN (account_id, counter_account_id)` (duplicaría filas).
 * `SUM(...)::bigint` hace que el saldo llegue como `bigint` y no como `string` ni `Decimal`.
 */
import { randomUUID } from "node:crypto";
import { raw, sql, type Sql } from "../shared/db/fragmentos";
import type { Tx } from "../shared/db/locks";

export type TipoCuenta = "savings" | "checking" | "wallet" | "cash" | "credit_card";

/** Una cuenta no borrada con su saldo. */
export type FilaCuenta = {
  readonly id: string;
  readonly name: string;
  readonly type: TipoCuenta;
  readonly holderKind: "member" | "shared";
  readonly holderProfileId: string | null;
  readonly holderDisplayName: string | null;
  /** `YYYY-MM-DD`. */
  readonly openedOn: string;
  readonly openingBalanceCents: bigint;
  readonly balanceCents: bigint;
  readonly archived: boolean;
  readonly version: number;
};

type CrudaCuenta = {
  id: string;
  name: string;
  type: TipoCuenta;
  holder_kind: "member" | "shared";
  holder_profile_id: string | null;
  holder_display_name: string | null;
  opened_on: string;
  opening_balance_cents: bigint;
  balance_cents: bigint;
  archived: boolean;
  version: number;
};

const aFila = (r: CrudaCuenta): FilaCuenta => ({
  id: r.id,
  name: r.name,
  type: r.type,
  holderKind: r.holder_kind,
  holderProfileId: r.holder_profile_id,
  holderDisplayName: r.holder_display_name,
  openedOn: r.opened_on,
  openingBalanceCents: r.opening_balance_cents,
  balanceCents: r.balance_cents,
  archived: r.archived,
  version: r.version,
});

/**
 * Cuentas no borradas del espacio con su saldo; con `accountId`, solo esa. Movimientos anulados no
 * cuentan en ninguna pata (ADR-006). Orden: las activas primero, luego por nombre y por id.
 */
async function consultarCuentas(
  tx: Tx,
  spaceId: string,
  accountId: string | null,
): Promise<FilaCuenta[]> {
  const filas = await tx.$queryRaw<CrudaCuenta[]>`
    WITH patas AS (
      SELECT account_id AS cuenta,
             CASE WHEN kind = 'transfer' OR direction = 'outflow' THEN -amount_cents ELSE amount_cents END AS efecto
        FROM movement
       WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL
      UNION ALL
      SELECT counter_account_id AS cuenta, amount_cents AS efecto
        FROM movement
       WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL AND counter_account_id IS NOT NULL
    )
    SELECT a.id::text AS id, a.name, a.type::text AS type, a.holder_kind::text AS holder_kind,
           a.holder_profile_id::text AS holder_profile_id, p.display_name AS holder_display_name,
           a.opened_on::text AS opened_on, a.opening_balance_cents,
           (a.opening_balance_cents + COALESCE((SELECT SUM(efecto) FROM patas WHERE cuenta = a.id), 0))::bigint
             AS balance_cents,
           (a.archived_at IS NOT NULL) AS archived, a.version
      FROM account a
      LEFT JOIN profile p ON p.id = a.holder_profile_id
     WHERE a.space_id = ${spaceId}::uuid AND a.deleted_at IS NULL
       AND (${accountId}::uuid IS NULL OR a.id = ${accountId}::uuid)
     ORDER BY (a.archived_at IS NOT NULL), lower(a.name), a.id`;
  return filas.map(aFila);
}

export const listarCuentas = (tx: Tx, spaceId: string) => consultarCuentas(tx, spaceId, null);

/** Una cuenta no borrada de ESTE espacio, o `null` (de otro espacio, inexistente o borrada). */
export async function leerCuenta(
  tx: Tx,
  spaceId: string,
  accountId: string,
): Promise<FilaCuenta | null> {
  return (await consultarCuentas(tx, spaceId, accountId))[0] ?? null;
}

export type MiembroActivo = { readonly profileId: string; readonly displayName: string };

/** Miembros ACTIVOS del espacio (titulares posibles y filas de `byHolder`). */
export async function miembrosActivos(tx: Tx, spaceId: string): Promise<MiembroActivo[]> {
  const filas = await tx.membership.findMany({
    where: { spaceId, endedAt: null },
    select: { profile: { select: { id: true, displayName: true } } },
  });
  return filas.map((f) => ({ profileId: f.profile.id, displayName: f.profile.displayName }));
}

/** Una lista de ids de cuenta como arreglo de uuid, para `tocaCuentas`. */
export const idsEnLista = (ids: readonly string[]): Sql => sql`${[...ids]}::uuid[]`;

/**
 * M-20 / 11a-H2 · LA ÚNICA definición de qué movimientos «tocan» una cuenta (F5-04c, D-a): `account_id = ANY(X)` O
 * `counter_account_id = ANY(X)`, incluidos los anulados (RN-23: ni una anulada deja borrarla). `alias` es el de la tabla
 * `movement` en la consulta (texto fijo del código) y `cuentas` un arreglo de uuid (`idsEnLista` o una subconsulta
 * `ARRAY(SELECT …)`). La usan `movimientosQueTocan` (el conteo) y los filtros `accountId` y `holder` de la lista de
 * movimientos (E-26). Si alguna regla nueva necesita la misma pregunta, usa este fragmento; no escribas otro.
 */
export function tocaCuentas(alias: string, cuentas: Sql): Sql {
  if (!/^[a-z]{1,3}$/.test(alias)) throw new Error("alias de tabla inválido");
  const t = raw(alias);
  return sql`(${t}.account_id = ANY(${cuentas}) OR ${t}.counter_account_id = ANY(${cuentas}))`;
}

/** Cuántos movimientos tocan la cuenta (anulados incluidos). */
export async function movimientosQueTocan(
  tx: Tx,
  spaceId: string,
  accountId: string,
): Promise<number> {
  const filas = await tx.$queryRaw<{ n: number }[]>(
    sql`SELECT count(*)::int AS n FROM movement m
         WHERE m.space_id = ${spaceId}::uuid AND ${tocaCuentas("m", idsEnLista([accountId]))}`,
  );
  return filas[0]?.n ?? 0;
}

export type DatosCuentaNueva = {
  readonly name: string;
  readonly type: TipoCuenta;
  readonly holder: { kind: "member"; profileId: string } | { kind: "shared" };
  readonly openedOn: string;
  readonly openingBalanceCents: bigint;
  readonly actorId: string;
};

/** UC-09: la cuenta y su evento de auditoría. Devuelve el id nuevo. */
export async function insertarCuenta(
  tx: Tx,
  spaceId: string,
  d: DatosCuentaNueva,
): Promise<string> {
  const id = randomUUID();
  await tx.account.create({
    data: {
      id,
      spaceId,
      name: d.name,
      type: d.type,
      holderKind: d.holder.kind,
      holderProfileId: d.holder.kind === "member" ? d.holder.profileId : null,
      openedOn: new Date(`${d.openedOn}T00:00:00.000Z`),
      openingBalanceCents: d.openingBalanceCents,
      createdById: d.actorId,
      updatedById: d.actorId,
    },
    select: { id: true },
  });
  await auditar(tx, spaceId, d.actorId, "account", id, "create", {
    name: [null, d.name],
    type: [null, d.type],
    holderKind: [null, d.holder.kind],
    holderProfileId: [null, d.holder.kind === "member" ? d.holder.profileId : null],
    openedOn: [null, d.openedOn],
    openingBalanceCents: [null, d.openingBalanceCents.toString()],
  });
  return id;
}

export type CambiosCuenta = {
  readonly name?: string;
  readonly type?: TipoCuenta;
  /** `true` archiva (`archived_at = ahora`), `false` desarchiva. */
  readonly archived?: boolean;
  /** `true` borra (`deleted_at = ahora`; también limpia `archived_at`: CHECK de exclusión). */
  readonly deleted?: boolean;
};

export type AccionAuditoria = "update" | "archive" | "unarchive" | "delete";

/**
 * Escribe los cambios con `version` como guarda (A-3) y sube la versión. `false` si no hay una cuenta
 * no borrada de este espacio con esa versión: bajo el bloqueo del espacio no debería pasar, y el
 * servicio lo trata como `version_conflict`. El evento guarda `[antes, después]` de lo que cambió.
 */
export async function actualizarCuenta(
  tx: Tx,
  spaceId: string,
  antes: FilaCuenta,
  cambios: CambiosCuenta,
  accion: AccionAuditoria,
  actorId: string,
  ahora: Date,
): Promise<boolean> {
  const { count } = await tx.account.updateMany({
    where: { id: antes.id, spaceId, version: antes.version, deletedAt: null },
    data: {
      ...(cambios.name !== undefined ? { name: cambios.name } : {}),
      ...(cambios.type !== undefined ? { type: cambios.type } : {}),
      ...(cambios.archived !== undefined ? { archivedAt: cambios.archived ? ahora : null } : {}),
      ...(cambios.deleted ? { deletedAt: ahora, archivedAt: null } : {}),
      updatedById: actorId,
      version: { increment: 1 },
    },
  });
  if (count === 0) return false;
  const changes: Record<string, [unknown, unknown]> = {
    version: [antes.version, antes.version + 1],
  };
  if (cambios.name !== undefined && cambios.name !== antes.name) {
    changes.name = [antes.name, cambios.name];
  }
  if (cambios.type !== undefined && cambios.type !== antes.type) {
    changes.type = [antes.type, cambios.type];
  }
  if (cambios.archived !== undefined) changes.archived = [antes.archived, cambios.archived];
  if (cambios.deleted) {
    changes.deleted = [false, true];
    // CT-07: borrar una cuenta archivada también limpia `archived_at` (CHECK de exclusión); la historia lo dice.
    if (antes.archived) changes.archived = [true, false];
  }
  await auditar(tx, spaceId, actorId, "account", antes.id, accion, changes);
  return true;
}

export type DatosAjuste = {
  readonly accountId: string;
  readonly direction: "inflow" | "outflow";
  readonly amountCents: bigint;
  /** `YYYY-MM-DD`: hoy según el reloj de la app (caso 28). */
  readonly occurredOn: string;
  readonly actorId: string;
  readonly saldoAntesCents: bigint;
  readonly saldoDespuesCents: bigint;
};

/** E-25: el único movimiento que crea la API en F5-02. Devuelve su id. */
export async function insertarAjuste(tx: Tx, spaceId: string, d: DatosAjuste): Promise<string> {
  const id = randomUUID();
  await tx.movement.create({
    data: {
      id,
      spaceId,
      kind: "balance_adjustment",
      direction: d.direction,
      amountCents: d.amountCents,
      accountId: d.accountId,
      occurredOn: new Date(`${d.occurredOn}T00:00:00.000Z`),
      createdById: d.actorId,
      updatedById: d.actorId,
    },
    select: { id: true },
  });
  await auditar(tx, spaceId, d.actorId, "movement", id, "create", {
    kind: [null, "balance_adjustment"],
    direction: [null, d.direction],
    amountCents: [null, d.amountCents.toString()],
    accountId: [null, d.accountId],
    occurredOn: [null, d.occurredOn],
    // El antes y el después del saldo de la cuenta, en centavos como texto (ADR-006).
    accountBalanceCents: [d.saldoAntesCents.toString(), d.saldoDespuesCents.toString()],
  });
  return id;
}

async function auditar(
  tx: Tx,
  spaceId: string,
  actorId: string,
  entity: "account" | "movement",
  entityId: string,
  action: "create" | AccionAuditoria,
  changes: Record<string, unknown>,
): Promise<void> {
  await tx.auditEvent.create({
    data: { spaceId, actorId, entity, entityId, action, changes: changes as object },
    select: { id: true },
  });
}
