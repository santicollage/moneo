/**
 * Servicio de cuentas (F5-02, UC-09, UC-10, UC-16, RN-12, RN-13, RN-23, EN-6, EN-7, EN-27, A-3, A-10).
 *
 * Recibe `actor` (nunca la petición ni la sesión). «Hoy» y «ahora» salen del reloj de la app ANTES de
 * abrir la transacción (EN-6, EN-27). Las escrituras van con `withSpaceLock`, comprueban `version`
 * (A-3), escriben `updated_by`, la versión siguiente y `audit_event` con el antes y el después. Las
 * reglas de negocio viven en `src/domain/cuentas`; aquí solo se traducen a códigos del catálogo.
 * Nada de esto registra montos ni nombres: los errores llevan código y, a lo sumo, un nombre de campo.
 */
import {
  aperturaEnRango,
  decidirAjuste,
  puedeArchivar,
  puedeBorrar,
  puedeDesarchivar,
  puedeEditar,
  totalesDeSaldos,
  type CuentaConSaldo,
} from "@/domain/cuentas";
import type {
  EntradaAjustarSaldo,
  EntradaCrearCuenta,
  EntradaEditarCuenta,
  EntradaSoloVersion,
  SalidaAjuste,
  SalidaCuenta,
  SalidaListaCuentas,
} from "@/contracts/accounts";
import { MAX_AMOUNT_CENTS, formatCents } from "@/contracts/shared/money";
import type { Actor } from "../shared/auth/politica";
import { withSpaceLock, withSpaceRead, type Tx } from "../shared/db/locks";
import { ErrorApi } from "../shared/http/errores";
import { ahora as relojApp, fechaBogota } from "../shared/reloj";
import * as repo from "./accounts.repo";

export type Dependencias = {
  ahora: () => Date;
  withSpaceLock: typeof withSpaceLock;
  withSpaceRead: typeof withSpaceRead;
};
const porDefecto: Dependencias = { ahora: relojApp, withSpaceLock, withSpaceRead };

function espacioDe(actor: Actor): string {
  if (actor.spaceId === null) throw new Error("ruta de cuentas sin spaceId: no es `member`");
  return actor.spaceId;
}

function titularSalida(f: repo.FilaCuenta): SalidaCuenta["holder"] {
  if (f.holderKind === "member" && f.holderProfileId !== null) {
    return {
      kind: "member",
      profileId: f.holderProfileId,
      displayName: f.holderDisplayName ?? "",
    };
  }
  return { kind: "shared" };
}

function aSalida(f: repo.FilaCuenta): SalidaCuenta {
  return {
    id: f.id,
    name: f.name,
    type: f.type,
    holder: titularSalida(f),
    openedOn: f.openedOn,
    openingBalance: formatCents(f.openingBalanceCents),
    balance: formatCents(f.balanceCents),
    archived: f.archived,
    version: f.version,
  };
}

/** Bajo el bloqueo: la cuenta de ESTE espacio y, si hay `version`, la comprobación de A-3. */
async function cargar(
  tx: Tx,
  spaceId: string,
  accountId: string,
  version?: number,
): Promise<repo.FilaCuenta> {
  const cuenta = await repo.leerCuenta(tx, spaceId, accountId);
  if (!cuenta) throw new ErrorApi("not_found");
  if (version !== undefined && cuenta.version !== version) throw new ErrorApi("version_conflict");
  return cuenta;
}

/** Aplica los cambios y devuelve la cuenta ya releída (con la versión nueva). */
async function escribir(
  tx: Tx,
  actor: Actor,
  antes: repo.FilaCuenta,
  cambios: repo.CambiosCuenta,
  accion: repo.AccionAuditoria,
  ahora: Date,
): Promise<SalidaCuenta> {
  const spaceId = espacioDe(actor);
  if (!(await repo.actualizarCuenta(tx, spaceId, antes, cambios, accion, actor.profileId, ahora))) {
    throw new ErrorApi("version_conflict");
  }
  return aSalida(await cargar(tx, spaceId, antes.id));
}

/** E-18. Las activas y las archivadas; las borradas no. Los totales suman solo las activas. */
export async function listarCuentas(
  actor: Actor,
  d: Dependencias = porDefecto,
): Promise<SalidaListaCuentas> {
  const { filas, miembros } = await d.withSpaceRead(espacioDe(actor), async (tx, spaceId) => ({
    filas: await repo.listarCuentas(tx, spaceId),
    miembros: await repo.miembrosActivos(tx, spaceId),
  }));
  const conSaldo: CuentaConSaldo[] = filas.map((f) => ({
    id: f.id,
    holder:
      f.holderKind === "member" && f.holderProfileId !== null
        ? { kind: "member", profileId: f.holderProfileId }
        : { kind: "shared" },
    archived: f.archived,
    deleted: false,
    balanceCents: f.balanceCents,
  }));
  const t = totalesDeSaldos(conSaldo, miembros);
  return {
    totals: {
      total: formatCents(t.totalCents),
      byHolder: t.byHolder.map((h) => ({ holder: h.holder, balance: formatCents(h.balanceCents) })),
    },
    accounts: filas.map(aSalida),
  };
}

/** E-19. */
export async function leerCuenta(
  actor: Actor,
  accountId: string,
  d: Dependencias = porDefecto,
): Promise<SalidaCuenta> {
  const fila = await d.withSpaceRead(espacioDe(actor), (tx, spaceId) =>
    repo.leerCuenta(tx, spaceId, accountId),
  );
  if (!fila) throw new ErrorApi("not_found");
  return aSalida(fila);
}

/**
 * E-20 (UC-09). `date_out_of_range` con el reloj de la app (antes del bloqueo); el titular debe ser
 * miembro ACTIVO de este espacio (A-10): otro espacio, un UUID inventado y una membresía terminada
 * dan el mismo 422 `invalid_reference`, sin distinguir cuál fue.
 */
export async function crearCuenta(
  actor: Actor,
  entrada: EntradaCrearCuenta,
  d: Dependencias = porDefecto,
): Promise<SalidaCuenta> {
  const hoy = fechaBogota(d.ahora());
  if (!aperturaEnRango(entrada.openedOn, hoy)) {
    throw new ErrorApi("date_out_of_range", { field: "openedOn" });
  }
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    if (entrada.holder.kind === "member") {
      const activos = new Set((await repo.miembrosActivos(tx, spaceId)).map((m) => m.profileId));
      if (!activos.has(entrada.holder.profileId.toLowerCase())) {
        throw new ErrorApi("invalid_reference", { field: "holder.profileId" });
      }
    }
    const id = await repo.insertarCuenta(tx, spaceId, {
      name: entrada.name,
      type: entrada.type,
      holder:
        entrada.holder.kind === "member"
          ? { kind: "member", profileId: entrada.holder.profileId.toLowerCase() }
          : { kind: "shared" },
      openedOn: entrada.openedOn,
      openingBalanceCents: entrada.openingBalance,
      actorId: actor.profileId,
    });
    return aSalida(await cargar(tx, spaceId, id));
  });
}

/** E-21 (UC-10). Solo `name` y `type` (M-6); una cuenta archivada no se edita (RN-21, caso 18). */
export async function editarCuenta(
  actor: Actor,
  accountId: string,
  entrada: EntradaEditarCuenta,
  d: Dependencias = porDefecto,
): Promise<SalidaCuenta> {
  const ahora = d.ahora();
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const cuenta = await cargar(tx, spaceId, accountId, entrada.version);
    const motivo = puedeEditar(cuenta.archived);
    if (motivo) throw new ErrorApi(motivo);
    return escribir(tx, actor, cuenta, { name: entrada.name, type: entrada.type }, "update", ahora);
  });
}

/** E-22 (RN-13). Solo con saldo exactamente 0. Si ya estaba archivada, no hay nada que escribir. */
export async function archivarCuenta(
  actor: Actor,
  accountId: string,
  entrada: EntradaSoloVersion,
  d: Dependencias = porDefecto,
): Promise<SalidaCuenta> {
  const ahora = d.ahora();
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const cuenta = await cargar(tx, spaceId, accountId, entrada.version);
    if (cuenta.archived) return aSalida(cuenta);
    const motivo = puedeArchivar(cuenta.balanceCents);
    if (motivo) throw new ErrorApi(motivo);
    return escribir(tx, actor, cuenta, { archived: true }, "archive", ahora);
  });
}

/** E-23 (RN-13). El titular debe seguir siendo miembro activo; la compartida siempre se puede. */
export async function desarchivarCuenta(
  actor: Actor,
  accountId: string,
  entrada: EntradaSoloVersion,
  d: Dependencias = porDefecto,
): Promise<SalidaCuenta> {
  const ahora = d.ahora();
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const cuenta = await cargar(tx, spaceId, accountId, entrada.version);
    if (!cuenta.archived) return aSalida(cuenta);
    const activos = new Set((await repo.miembrosActivos(tx, spaceId)).map((m) => m.profileId));
    const motivo = puedeDesarchivar(
      cuenta.holderKind === "member" && cuenta.holderProfileId !== null
        ? { kind: "member", profileId: cuenta.holderProfileId }
        : { kind: "shared" },
      activos,
    );
    if (motivo) throw new ErrorApi(motivo);
    return escribir(tx, actor, cuenta, { archived: false }, "unarchive", ahora);
  });
}

/** E-24 (RN-23, M-20). Sin ningún movimiento que la toque, ni anulado, por ninguna de las dos columnas. */
export async function borrarCuenta(
  actor: Actor,
  accountId: string,
  entrada: EntradaSoloVersion,
  d: Dependencias = porDefecto,
): Promise<void> {
  const ahora = d.ahora();
  const spaceId = espacioDe(actor);
  await d.withSpaceLock(actor, spaceId, async (tx) => {
    const cuenta = await cargar(tx, spaceId, accountId, entrada.version);
    const motivo = puedeBorrar(await repo.movimientosQueTocan(tx, spaceId, accountId));
    if (motivo) throw new ErrorApi(motivo);
    if (
      !(await repo.actualizarCuenta(
        tx,
        spaceId,
        cuenta,
        { deleted: true },
        "delete",
        actor.profileId,
        ahora,
      ))
    ) {
      throw new ErrorApi("version_conflict");
    }
  });
}

/**
 * E-25 (UC-16, EN-7). Las reglas bajo el bloqueo y en este orden: archivada → saldo actual = objetivo
 * (200, no escribe) → saldo actual ≠ esperado (409) → |diferencia| > máximo (422) → crear el ajuste
 * con fecha de HOY según el reloj de la app. El 201 y el 200 los distingue `creado`.
 */
export async function ajustarSaldo(
  actor: Actor,
  accountId: string,
  entrada: EntradaAjustarSaldo,
  d: Dependencias = porDefecto,
): Promise<{ creado: boolean; cuerpo: SalidaAjuste }> {
  const hoy = fechaBogota(d.ahora());
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const cuenta = await cargar(tx, spaceId, accountId);
    const decision = decidirAjuste({
      archivada: cuenta.archived,
      saldoActualCents: cuenta.balanceCents,
      objetivoCents: entrada.targetBalance,
      esperadoCents: entrada.expectedBalance,
      maximoCents: MAX_AMOUNT_CENTS,
    });
    switch (decision.tipo) {
      case "archivada":
        throw new ErrorApi("resource_archived");
      case "sin_cambio":
        return { creado: false, cuerpo: { difference: "0.00", movement: null } };
      case "conflicto":
        throw new ErrorApi("balance_changed");
      case "fuera_de_rango":
        throw new ErrorApi("amount_out_of_range", { field: "targetBalance" });
      case "crear": {
        const id = await repo.insertarAjuste(tx, spaceId, {
          accountId,
          direction: decision.direction,
          amountCents: decision.montoCents,
          occurredOn: hoy,
          actorId: actor.profileId,
          saldoAntesCents: cuenta.balanceCents,
          saldoDespuesCents: entrada.targetBalance,
        });
        return {
          creado: true,
          cuerpo: {
            difference: formatCents(decision.diferenciaCents),
            movement: {
              id,
              kind: "balance_adjustment" as const,
              direction: decision.direction,
              amount: formatCents(decision.montoCents),
              accountId,
              occurredOn: hoy,
            },
          },
        };
      }
    }
  });
}
