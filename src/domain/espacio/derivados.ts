/**
 * Lo derivado de un estado del espacio (F5-04c, T-7): saldo de cada cuenta, E, PA y D(c, periodo actual). Se calcula
 * SOLO con las funciones que ya existían: `saldoDeCuenta` y `agregados` (cuentas/saldo) y `disponible` (plan/disponible).
 * Ninguna suma nueva: aquí solo se traduce el estado a la forma que esas funciones piden.
 */
import { agregados, saldoDeCuenta, type MovimientoSaldo } from "../cuentas/saldo";
import { disponible, type AsignacionDominio, type MovimientoDominio } from "../plan/disponible";
import { periodoAnterior } from "../plan/asignacion";
import { planDelPeriodo, type EntradaPlan, type PlanDominio } from "../plan/plan";
import { vistaPreviaDeRepetir, type VistaPreviaDeRepetir } from "../plan/repetir";
import type { Derivados, EstadoEspacio } from "./estado";

/** El periodo actual (`YYYY-MM-01`): el mes de «hoy» según el reloj de la app (RN-15). */
export function periodoActual(estado: EstadoEspacio): string {
  return `${estado.hoy.slice(0, 7)}-01`;
}

function paraSaldos(estado: EstadoEspacio): MovimientoSaldo[] {
  return estado.movimientos.map((m) => ({
    kind: m.kind,
    direction: m.direction,
    amountCents: m.amountCents,
    accountId: m.accountId,
    counterAccountId: m.counterAccountId,
    voided: m.voided,
  }));
}

/** Saldo de una cuenta del estado: saldo inicial + Σ patas no anuladas. Una cuenta que no existe es un error de uso. */
export function saldoDe(estado: EstadoEspacio, cuentaId: string): bigint {
  const cuenta = estado.cuentas.find((c) => c.id === cuentaId);
  if (!cuenta) throw new Error(`saldoDe: la cuenta ${cuentaId} no existe en el estado`);
  return saldoDeCuenta(cuenta.openingBalanceCents, cuentaId, paraSaldos(estado));
}

/** D(c, periodo) de una categoría (RN-04): la misma función que usa el plan. Sin `periodo`, el periodo actual. */
export function disponibleDe(
  estado: EstadoEspacio,
  categoryId: string,
  periodo: string = periodoActual(estado),
): bigint {
  const borradas = new Set(estado.cuentas.filter((c) => c.deleted).map((c) => c.id));
  const asignaciones: AsignacionDominio[] = estado.asignaciones
    .filter((a) => a.categoryId === categoryId)
    .map((a) => ({ periodo: a.periodo, centavos: a.centavos }));
  const movimientos: MovimientoDominio[] = estado.movimientos
    .filter((m) => m.categoryId === categoryId)
    .map((m) => ({
      kind: m.kind,
      amountCents: m.amountCents,
      occurredOn: m.occurredOn,
      voided: m.voided,
      cuentaBorrada: borradas.has(m.accountId),
      contraCuentaBorrada: m.counterAccountId !== null && borradas.has(m.counterAccountId),
    }));
  return disponible(asignaciones, movimientos, periodo);
}

export function derivados(estado: EstadoEspacio): Derivados {
  const vivas = estado.cuentas.filter((c) => !c.deleted);
  const saldos: Record<string, bigint> = {};
  for (const c of vivas) saldos[c.id] = saldoDe(estado, c.id);
  const { entradaCents } = agregados(
    estado.cuentas.map((c) => ({
      id: c.id,
      openingBalanceCents: c.openingBalanceCents,
      deleted: c.deleted,
    })),
    paraSaldos(estado),
  );
  const asignado = estado.asignaciones.reduce((s, a) => s + a.centavos, 0n);
  const disponibles: Record<string, bigint> = {};
  for (const c of estado.categorias) disponibles[c.id] = disponibleDe(estado, c.id);
  return { saldos, entradaCents, porAsignarCents: entradaCents - asignado, disponibles };
}

/** PA = E − Σ de todas las asignaciones (RN-03): lo que las reglas de E-42 comparan antes de subir una celda. */
export function porAsignarDe(estado: EstadoEspacio): bigint {
  const { entradaCents } = agregados(
    estado.cuentas.map((c) => ({
      id: c.id,
      openingBalanceCents: c.openingBalanceCents,
      deleted: c.deleted,
    })),
    paraSaldos(estado),
  );
  return entradaCents - estado.asignaciones.reduce((s, a) => s + a.centavos, 0n);
}

/**
 * El estado en la forma que pide la gemela del plan. El dominio del espacio no guarda nombres ni grupos: el nombre y la
 * `name_key` son el id y todas van al grupo `needs` (quien compara con E-41 lo hace por id, nunca por orden).
 */
export function entradaDePlan(estado: EstadoEspacio): EntradaPlan {
  return {
    categorias: estado.categorias.map((c) => ({
      id: c.id,
      name: c.id,
      nameKey: c.id,
      group: "needs" as const,
      archived: c.archived,
    })),
    cuentas: estado.cuentas.map((c) => ({
      id: c.id,
      openingBalanceCents: c.openingBalanceCents,
      deleted: c.deleted,
    })),
    asignaciones: estado.asignaciones,
    movimientos: estado.movimientos.map((m) => ({
      kind: m.kind,
      direction: m.direction,
      amountCents: m.amountCents,
      accountId: m.accountId,
      counterAccountId: m.counterAccountId,
      categoryId: m.categoryId,
      occurredOn: m.occurredOn,
      voided: m.voided,
    })),
  };
}

/** El plan del periodo actual del estado, por la gemela pura (`planDelPeriodo`). */
export function planActualDe(estado: EstadoEspacio): PlanDominio {
  return planDelPeriodo(entradaDePlan(estado), periodoActual(estado));
}

/**
 * La vista previa de repetir mes (E-44) del estado en `periodo` (`YYYY-MM-01`): la MISMA función de `plan/repetir` que usa el
 * servicio, con las celdas de `periodo` y de su periodo anterior y PA del estado. El dominio del espacio no guarda nombres: el
 * nombre es el id.
 */
export function vistaRepetirDe(estado: EstadoEspacio, periodo: string): VistaPreviaDeRepetir {
  const anterior = `${periodoAnterior(periodo.slice(0, 7))}-01`;
  const celda = (categoryId: string, p: string) =>
    estado.asignaciones.find((a) => a.categoryId === categoryId && a.periodo === p)?.centavos ?? 0n;
  return vistaPreviaDeRepetir(
    estado.categorias.map((c) => ({
      id: c.id,
      name: c.id,
      archived: c.archived,
      anteriorCents: celda(c.id, anterior),
      actualCents: celda(c.id, periodo),
    })),
    porAsignarDe(estado),
  );
}
