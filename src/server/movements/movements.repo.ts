/**
 * Repositorio de movimientos (F5-04a, UC-11, UC-12, UC-13, A-4, A-10, M-5, M-20, EN-14, ADR-006).
 *
 * Firma `(tx, spaceId, …)` sin excepciones: cada consulta filtra por el `spaceId` que recibe, y por el id
 * del recurso cuando hay uno (segunda capa contra el IDOR: lo de otro espacio no se encuentra). En esta
 * orden `moneo_app` solo INSERTA en `movement` y `audit_event` (`seguridad.md` §6.3): nada de UPDATE ni de
 * DELETE. La clave de idempotencia se BUSCA aquí, bajo el bloqueo del espacio; el UNIQUE
 * `movement_space_id_created_by_id_client_request_id_key` queda como red y su violación es un 500 (EN-28).
 */
import { randomUUID } from "node:crypto";
import type { GrupoCategoria } from "@/domain/categorias";
import type { FotoReferencias, TipoMovimientoNuevo } from "@/domain/movimientos";
import { auditar } from "../shared/db/auditoria";
import type { Tx } from "../shared/db/locks";

export type TipoCuenta = "savings" | "checking" | "wallet" | "cash" | "credit_card";

/** Un movimiento con todo lo que hace falta para armar `Movement` (nombres, titular y estados de archivo). */
export type FilaMovimiento = {
  readonly id: string;
  readonly kind: string;
  readonly direction: "inflow" | "outflow" | null;
  readonly amountCents: bigint;
  readonly account: {
    readonly id: string;
    readonly name: string;
    readonly archived: boolean;
    readonly holderKind: "member" | "shared";
    readonly holderProfileId: string | null;
    readonly holderDisplayName: string | null;
  };
  readonly counterAccount: {
    readonly id: string;
    readonly name: string;
    readonly archived: boolean;
  } | null;
  readonly category: {
    readonly id: string;
    readonly name: string;
    readonly group: GrupoCategoria;
    readonly archived: boolean;
  } | null;
  readonly subcategory: { readonly id: string; readonly name: string } | null;
  /** `YYYY-MM-DD`. */
  readonly occurredOn: string;
  readonly note: string | null;
  readonly createdById: string;
  readonly createdByName: string;
  readonly voided: boolean;
  readonly version: number;
};

type CrudaMovimiento = {
  id: string;
  kind: string;
  direction: "inflow" | "outflow" | null;
  amount_cents: bigint;
  account_id: string;
  account_name: string;
  account_archived: boolean;
  holder_kind: "member" | "shared";
  holder_profile_id: string | null;
  holder_name: string | null;
  counter_id: string | null;
  counter_name: string | null;
  counter_archived: boolean | null;
  category_id: string | null;
  category_name: string | null;
  category_group: GrupoCategoria | null;
  category_archived: boolean | null;
  subcategory_id: string | null;
  subcategory_name: string | null;
  occurred_on: string;
  note: string | null;
  created_by_id: string;
  created_by_name: string;
  voided: boolean;
  version: number;
};

function aFila(r: CrudaMovimiento): FilaMovimiento {
  return {
    id: r.id,
    kind: r.kind,
    direction: r.direction,
    amountCents: r.amount_cents,
    account: {
      id: r.account_id,
      name: r.account_name,
      archived: r.account_archived,
      holderKind: r.holder_kind,
      holderProfileId: r.holder_profile_id,
      holderDisplayName: r.holder_name,
    },
    counterAccount:
      r.counter_id === null
        ? null
        : { id: r.counter_id, name: r.counter_name ?? "", archived: r.counter_archived === true },
    category:
      r.category_id === null
        ? null
        : {
            id: r.category_id,
            name: r.category_name ?? "",
            group: r.category_group ?? "needs",
            archived: r.category_archived === true,
          },
    subcategory:
      r.subcategory_id === null ? null : { id: r.subcategory_id, name: r.subcategory_name ?? "" },
    occurredOn: r.occurred_on,
    note: r.note,
    createdById: r.created_by_id,
    createdByName: r.created_by_name,
    voided: r.voided,
    version: r.version,
  };
}

/** Un movimiento de ESTE espacio con sus nombres, o `null` (de otro espacio o inexistente). */
export async function leerMovimiento(
  tx: Tx,
  spaceId: string,
  movementId: string,
): Promise<FilaMovimiento | null> {
  const filas = await tx.$queryRaw<CrudaMovimiento[]>`
    SELECT m.id::text AS id, m.kind::text AS kind, m.direction::text AS direction, m.amount_cents,
           m.account_id::text AS account_id, a.name AS account_name,
           (a.archived_at IS NOT NULL) AS account_archived,
           a.holder_kind::text AS holder_kind, a.holder_profile_id::text AS holder_profile_id,
           hp.display_name AS holder_name,
           ca.id::text AS counter_id, ca.name AS counter_name, (ca.archived_at IS NOT NULL) AS counter_archived,
           c.id::text AS category_id, c.name AS category_name, c."group"::text AS category_group,
           (c.archived_at IS NOT NULL) AS category_archived,
           s.id::text AS subcategory_id, s.name AS subcategory_name,
           m.occurred_on::text AS occurred_on, m.note,
           m.created_by_id::text AS created_by_id, cp.display_name AS created_by_name,
           (m.voided_at IS NOT NULL) AS voided, m.version
      FROM movement m
      JOIN account a ON a.id = m.account_id AND a.space_id = m.space_id
      LEFT JOIN profile hp ON hp.id = a.holder_profile_id
      LEFT JOIN account ca ON ca.id = m.counter_account_id AND ca.space_id = m.space_id
      LEFT JOIN category c ON c.id = m.category_id AND c.space_id = m.space_id
      LEFT JOIN subcategory s ON s.id = m.subcategory_id AND s.space_id = m.space_id
      JOIN profile cp ON cp.id = m.created_by_id
     WHERE m.space_id = ${spaceId}::uuid AND m.id = ${movementId}::uuid`;
  const f = filas[0];
  return f ? aFila(f) : null;
}

/**
 * A-4 / M-11: el movimiento de ESTE espacio que esta persona ya creó con esa clave, o `null`. El alcance
 * de la clave es (espacio, quien registra): la de otra persona o la de otro espacio nunca coincide.
 */
export async function buscarPorClave(
  tx: Tx,
  spaceId: string,
  actorId: string,
  clave: string,
): Promise<string | null> {
  const fila = await tx.movement.findFirst({
    where: { spaceId, createdById: actorId, clientRequestId: clave },
    select: { id: true },
  });
  return fila?.id ?? null;
}

/**
 * La foto que necesita el dominio para validar referencias (A-10): las cuentas NO borradas de este espacio
 * entre las pedidas y la categoría pedida con todas sus subcategorías. Lo borrado, ajeno o inventado
 * simplemente no aparece.
 */
export async function cargarReferencias(
  tx: Tx,
  spaceId: string,
  cuentaIds: readonly string[],
  categoryId: string | null,
): Promise<FotoReferencias> {
  const cuentas = await tx.account.findMany({
    where: { spaceId, id: { in: [...cuentaIds] }, deletedAt: null },
    select: { id: true, archivedAt: true, openedOn: true },
  });
  const categoria =
    categoryId === null
      ? null
      : await tx.category.findFirst({
          where: { id: categoryId, spaceId },
          select: {
            archivedAt: true,
            subcategories: { select: { id: true, archivedAt: true } },
          },
        });
  return {
    cuentas: new Map(
      cuentas.map((c) => [
        c.id,
        { archived: c.archivedAt !== null, openedOn: c.openedOn.toISOString().slice(0, 10) },
      ]),
    ),
    categoria: categoria
      ? {
          archived: categoria.archivedAt !== null,
          subcategorias: new Map(
            categoria.subcategories.map((s) => [s.id, { archived: s.archivedAt !== null }]),
          ),
        }
      : null,
  };
}

export type DatosMovimientoNuevo = {
  readonly kind: TipoMovimientoNuevo;
  readonly direction: "inflow" | "outflow" | null;
  readonly amountCents: bigint;
  readonly accountId: string;
  readonly counterAccountId: string | null;
  readonly categoryId: string | null;
  readonly subcategoryId: string | null;
  /** `YYYY-MM-DD`. */
  readonly occurredOn: string;
  readonly note: string | null;
  readonly clientRequestId: string;
  readonly actorId: string;
};

/** UC-11, UC-12, UC-13: el movimiento y su evento de auditoría en la misma transacción. Devuelve el id nuevo. */
export async function insertarMovimiento(
  tx: Tx,
  spaceId: string,
  d: DatosMovimientoNuevo,
): Promise<string> {
  const id = randomUUID();
  await tx.movement.create({
    data: {
      id,
      spaceId,
      kind: d.kind,
      direction: d.direction,
      amountCents: d.amountCents,
      accountId: d.accountId,
      counterAccountId: d.counterAccountId,
      categoryId: d.categoryId,
      subcategoryId: d.subcategoryId,
      occurredOn: new Date(`${d.occurredOn}T00:00:00.000Z`),
      note: d.note,
      clientRequestId: d.clientRequestId,
      createdById: d.actorId,
      updatedById: d.actorId,
    },
    select: { id: true },
  });
  await auditar(tx, spaceId, d.actorId, "movement", id, "create", {
    kind: [null, d.kind],
    direction: [null, d.direction],
    amountCents: [null, d.amountCents.toString()],
    accountId: [null, d.accountId],
    counterAccountId: [null, d.counterAccountId],
    categoryId: [null, d.categoryId],
    subcategoryId: [null, d.subcategoryId],
    occurredOn: [null, d.occurredOn],
    note: [null, d.note],
  });
  return id;
}

// ───────────────────────────── E-28: contexto de registro ─────────────────────────────

export type FilaCuentaRegistro = {
  readonly id: string;
  readonly name: string;
  readonly type: TipoCuenta;
  readonly holderKind: "member" | "shared";
  readonly holderProfileId: string | null;
  readonly holderDisplayName: string | null;
};

/**
 * Cuentas activas (ni archivadas ni borradas). Orden: las del actor, luego las compartidas, luego las del
 * otro miembro; cada grupo por nombre (y por id para que el orden sea total).
 */
export async function cuentasParaRegistro(
  tx: Tx,
  spaceId: string,
  actorId: string,
): Promise<FilaCuentaRegistro[]> {
  const filas = await tx.$queryRaw<
    {
      id: string;
      name: string;
      type: TipoCuenta;
      holder_kind: "member" | "shared";
      holder_profile_id: string | null;
      holder_name: string | null;
    }[]
  >`
    SELECT a.id::text AS id, a.name, a.type::text AS type, a.holder_kind::text AS holder_kind,
           a.holder_profile_id::text AS holder_profile_id, p.display_name AS holder_name
      FROM account a
      LEFT JOIN profile p ON p.id = a.holder_profile_id
     WHERE a.space_id = ${spaceId}::uuid AND a.deleted_at IS NULL AND a.archived_at IS NULL
     ORDER BY CASE WHEN a.holder_profile_id = ${actorId}::uuid THEN 0
                   WHEN a.holder_kind = 'shared' THEN 1 ELSE 2 END,
              lower(a.name), a.id`;
  return filas.map((f) => ({
    id: f.id,
    name: f.name,
    type: f.type,
    holderKind: f.holder_kind,
    holderProfileId: f.holder_profile_id,
    holderDisplayName: f.holder_name,
  }));
}

export type FilaCategoriaRegistro = {
  readonly id: string;
  readonly name: string;
  readonly group: GrupoCategoria;
  readonly subcategories: readonly { readonly id: string; readonly name: string }[];
};

/** Categorías activas con sus subcategorías activas, en el orden de E-32: grupo fijo, luego `name_key`. */
export async function categoriasParaRegistro(
  tx: Tx,
  spaceId: string,
): Promise<FilaCategoriaRegistro[]> {
  const filas = await tx.category.findMany({
    where: { spaceId, archivedAt: null },
    select: {
      id: true,
      name: true,
      group: true,
      subcategories: {
        where: { archivedAt: null },
        select: { id: true, name: true },
        orderBy: [{ nameKey: "asc" }, { id: "asc" }],
      },
    },
    orderBy: [{ group: "asc" }, { nameKey: "asc" }, { id: "asc" }],
  });
  return filas;
}

export type FilaReciente = { readonly categoryId: string; readonly subcategoryId: string | null };

/**
 * Hasta 8 pares distintos (categoría, subcategoría) de gastos y reembolsos creados por el actor, no
 * anulados, con la categoría (y la subcategoría, si tiene) activas; el más reciente de cada par manda.
 */
export async function recientesDelActor(
  tx: Tx,
  spaceId: string,
  actorId: string,
): Promise<FilaReciente[]> {
  const filas = await tx.$queryRaw<{ category_id: string; subcategory_id: string | null }[]>`
    SELECT m.category_id::text AS category_id, m.subcategory_id::text AS subcategory_id
      FROM movement m
      JOIN category c ON c.id = m.category_id AND c.space_id = m.space_id AND c.archived_at IS NULL
      LEFT JOIN subcategory s ON s.id = m.subcategory_id AND s.space_id = m.space_id
     WHERE m.space_id = ${spaceId}::uuid AND m.created_by_id = ${actorId}::uuid
       AND m.kind IN ('expense', 'refund') AND m.voided_at IS NULL
       AND (m.subcategory_id IS NULL OR s.archived_at IS NULL)
     GROUP BY m.category_id, m.subcategory_id
     ORDER BY MAX(m.created_at) DESC, m.category_id, m.subcategory_id
     LIMIT 8`;
  return filas.map((f) => ({ categoryId: f.category_id, subcategoryId: f.subcategory_id }));
}
