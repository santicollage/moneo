/**
 * Servicio de movimientos (F5-04a, UC-11, UC-12, UC-13, A-4, A-10, A-13, RN-06, RN-15, M-4, M-11, EN-6, EN-27,
 * EN-28, CT-04, CT-07).
 *
 * Recibe `actor` (nunca la petición ni la sesión). «Hoy» y el periodo actual salen del reloj de la app ANTES
 * de abrir la transacción (EN-6, EN-27). La escritura va con `withSpaceLock` y, bajo el bloqueo y en este
 * orden: clave de idempotencia → referencias (A-10) → subcategoría de esa categoría → fechas (RN-06, M-20)
 * → insertar con su auditoría → `categoryAfter` con `disponibleCategoria` dentro de la MISMA transacción,
 * después de insertar (A-13). Las reglas viven en `src/domain/movimientos`; aquí solo se traducen a códigos
 * del catálogo. Nada de esto registra montos ni nombres: los errores llevan código y, a lo sumo, un campo.
 */
import {
  fechaEnRango,
  mismoCuerpo,
  periodoDe,
  primeraReferenciaInvalida,
  sentidoDe,
  titularDeCuenta,
  type CampoReferencia,
  type CuerpoMovimiento,
} from "@/domain/movimientos";
import { soloLectura } from "@/domain/cuentas";
import type {
  EntradaNuevoMovimiento,
  SalidaCategoryAfter,
  SalidaEntryContext,
  SalidaMovimiento,
  SalidaMovimientoCreado,
} from "@/contracts/movements";
import { formatCents } from "@/contracts/shared/money";
import { disponibleCategoria } from "../plan/plan.repo";
import type { Actor } from "../shared/auth/politica";
import { withSpaceLock, withSpaceRead, type Tx } from "../shared/db/locks";
import { ErrorApi } from "../shared/http/errores";
import { ahora as relojApp, fechaBogota } from "../shared/reloj";
import * as repo from "./movements.repo";

export type Dependencias = {
  ahora: () => Date;
  withSpaceLock: typeof withSpaceLock;
  withSpaceRead: typeof withSpaceRead;
};
const porDefecto: Dependencias = { ahora: relojApp, withSpaceLock, withSpaceRead };

function espacioDe(actor: Actor): string {
  if (actor.spaceId === null) throw new Error("ruta de movimientos sin spaceId: no es `member`");
  return actor.spaceId;
}

/** `Movement` desde la fila: `editable` y `readOnlyReason` salen SOLO de `soloLectura` (M-20, RN-21). */
function aSalida(f: repo.FilaMovimiento): SalidaMovimiento {
  const cuentas = new Map<string, { archived: boolean }>([[f.account.id, f.account]]);
  if (f.counterAccount) cuentas.set(f.counterAccount.id, f.counterAccount);
  const motivo = soloLectura(
    {
      voided: f.voided,
      accountId: f.account.id,
      counterAccountId: f.counterAccount?.id ?? null,
    },
    cuentas,
    f.category,
  );
  return {
    id: f.id,
    kind: f.kind as SalidaMovimiento["kind"],
    // El sentido solo sale en los ajustes: en los demás tipos lo da `kind`.
    ...(f.kind === "balance_adjustment" || f.kind === "closing_adjustment"
      ? { direction: f.direction ?? undefined }
      : {}),
    amount: formatCents(f.amountCents),
    account: { id: f.account.id, name: f.account.name },
    ...(f.counterAccount
      ? { toAccount: { id: f.counterAccount.id, name: f.counterAccount.name } }
      : {}),
    ...(f.category
      ? { category: { id: f.category.id, name: f.category.name, group: f.category.group } }
      : {}),
    ...(f.subcategory ? { subcategory: f.subcategory } : {}),
    occurredOn: f.occurredOn,
    note: f.note,
    holder: titularDeCuenta(f.account),
    createdBy: { profileId: f.createdById, displayName: f.createdByName },
    voided: f.voided,
    editable: motivo === null,
    ...(motivo ? { readOnlyReason: motivo } : {}),
    version: f.version,
  };
}

/** El cuerpo normalizado de la fila guardada, para compararlo con el de la petición (A-4). */
function cuerpoDeFila(f: repo.FilaMovimiento): CuerpoMovimiento {
  return {
    kind: f.kind,
    amountCents: f.amountCents,
    accountId: f.account.id,
    counterAccountId: f.counterAccount?.id ?? null,
    categoryId: f.category?.id ?? null,
    subcategoryId: f.subcategory?.id ?? null,
    occurredOn: f.occurredOn,
    note: f.note,
  };
}

type Normalizada = CuerpoMovimiento & { readonly kind: EntradaNuevoMovimiento["kind"] };

/** La entrada del contrato como el cuerpo normalizado: ids en minúscula, ausente = `null`, nota ya recortada. */
function normalizar(e: EntradaNuevoMovimiento): Normalizada {
  const id = (v: string | undefined): string | null => (v === undefined ? null : v.toLowerCase());
  const comun = { amountCents: e.amount, occurredOn: e.occurredOn, note: e.note ?? null };
  if (e.kind === "transfer") {
    return {
      ...comun,
      kind: e.kind,
      accountId: e.fromAccountId.toLowerCase(),
      counterAccountId: e.toAccountId.toLowerCase(),
      categoryId: null,
      subcategoryId: null,
    };
  }
  return {
    ...comun,
    kind: e.kind,
    accountId: e.accountId.toLowerCase(),
    counterAccountId: null,
    categoryId: e.kind === "income" ? null : e.categoryId.toLowerCase(),
    subcategoryId: e.kind === "income" ? null : id(e.subcategoryId),
  };
}

/** A-13: solo en gasto y reembolso, dentro de la misma transacción y DESPUÉS de insertar. */
async function categoryAfter(
  tx: Tx,
  spaceId: string,
  f: repo.FilaMovimiento,
  periodoActual: { mes: string; primerDia: string },
): Promise<SalidaCategoryAfter | undefined> {
  if ((f.kind !== "expense" && f.kind !== "refund") || f.category === null) return undefined;
  const disponible = await disponibleCategoria(tx, spaceId, f.category.id, periodoActual.primerDia);
  return {
    categoryId: f.category.id,
    period: periodoActual.mes,
    available: formatCents(disponible),
  };
}

async function respuesta(
  tx: Tx,
  spaceId: string,
  fila: repo.FilaMovimiento,
  periodoActual: { mes: string; primerDia: string },
): Promise<SalidaMovimientoCreado> {
  const despues = await categoryAfter(tx, spaceId, fila, periodoActual);
  return { movement: aSalida(fila), ...(despues ? { categoryAfter: despues } : {}) };
}

/**
 * E-29 (UC-11, UC-12, UC-13). `creado` distingue el 201 del 200 repetido (`Idempotent-Replayed: true`). Con la
 * clave ya usada por esta persona en este espacio: mismo cuerpo que la fila ACTUAL → 200 con el movimiento y
 * `categoryAfter` leídos ahora (aunque esté anulado o su cuenta archivada); otro cuerpo → 422
 * `idempotency_key_reused` con `movementId`. El choque con el UNIQUE de la clave NO se traduce: bajo el
 * bloqueo solo se llega a él con la búsqueda rota, y eso es un 500 (D3).
 */
export async function crearMovimiento(
  actor: Actor,
  clave: string,
  entrada: EntradaNuevoMovimiento,
  d: Dependencias = porDefecto,
): Promise<{ creado: boolean; cuerpo: SalidaMovimientoCreado }> {
  const hoy = fechaBogota(d.ahora());
  const periodoActual = periodoDe(hoy);
  const spaceId = espacioDe(actor);
  const cuerpo = normalizar(entrada);
  const claveNormal = clave.toLowerCase();
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const previo = await repo.buscarPorClave(tx, spaceId, actor.profileId, claveNormal);
    if (previo !== null) {
      const fila = await repo.leerMovimiento(tx, spaceId, previo);
      if (!fila) throw new Error("movimiento con clave sin fila legible");
      if (!mismoCuerpo(cuerpoDeFila(fila), cuerpo)) {
        throw new ErrorApi("idempotency_key_reused", { movementId: fila.id });
      }
      return { creado: false, cuerpo: await respuesta(tx, spaceId, fila, periodoActual) };
    }

    const foto = await repo.cargarReferencias(
      tx,
      spaceId,
      [cuerpo.accountId, ...(cuerpo.counterAccountId ? [cuerpo.counterAccountId] : [])],
      cuerpo.categoryId,
    );
    const invalida: CampoReferencia | null = primeraReferenciaInvalida(
      {
        kind: cuerpo.kind,
        accountId: cuerpo.accountId,
        counterAccountId: cuerpo.counterAccountId,
        categoryId: cuerpo.categoryId,
        subcategoryId: cuerpo.subcategoryId,
      },
      foto,
    );
    if (invalida) throw new ErrorApi("invalid_reference", { field: invalida });

    const aperturas = [cuerpo.accountId, cuerpo.counterAccountId]
      .filter((id): id is string => id !== null)
      .map((id) => foto.cuentas.get(id)!.openedOn);
    if (!fechaEnRango(cuerpo.occurredOn, hoy, aperturas)) {
      throw new ErrorApi("date_out_of_range", { field: "occurredOn" });
    }

    const id = await repo.insertarMovimiento(tx, spaceId, {
      kind: cuerpo.kind,
      direction: sentidoDe(cuerpo.kind),
      amountCents: cuerpo.amountCents,
      accountId: cuerpo.accountId,
      counterAccountId: cuerpo.counterAccountId,
      categoryId: cuerpo.categoryId,
      subcategoryId: cuerpo.subcategoryId,
      occurredOn: cuerpo.occurredOn,
      note: cuerpo.note,
      clientRequestId: claveNormal,
      actorId: actor.profileId,
    });
    const fila = await repo.leerMovimiento(tx, spaceId, id);
    if (!fila) throw new Error("movimiento recién insertado sin fila legible");
    return { creado: true, cuerpo: await respuesta(tx, spaceId, fila, periodoActual) };
  });
}

/** E-28: lo que el formulario de registro necesita en una sola lectura (una foto, `withSpaceRead`). */
export async function contextoRegistro(
  actor: Actor,
  d: Dependencias = porDefecto,
): Promise<SalidaEntryContext> {
  const hoy = fechaBogota(d.ahora());
  const { cuentas, categorias, recientes } = await d.withSpaceRead(
    espacioDe(actor),
    async (tx, spaceId) => ({
      cuentas: await repo.cuentasParaRegistro(tx, spaceId, actor.profileId),
      categorias: await repo.categoriasParaRegistro(tx, spaceId),
      recientes: await repo.recientesDelActor(tx, spaceId, actor.profileId),
    }),
  );
  return {
    today: hoy,
    accounts: cuentas.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      holder: titularDeCuenta(c),
      isMine: c.holderProfileId === actor.profileId,
    })),
    categories: categorias.map((c) => ({
      id: c.id,
      name: c.name,
      group: c.group,
      subcategories: c.subcategories.map((s) => ({ id: s.id, name: s.name })),
    })),
    recents: recientes.map((r) => ({ categoryId: r.categoryId, subcategoryId: r.subcategoryId })),
  };
}
