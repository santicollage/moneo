/**
 * Servicio del plan (F5-05a, E-41, UC-20, RN-03, RN-04, RN-17, RN-18, RN-19, EN-12, P-3, W-8, H4, EN-6).
 *
 * Recibe `actor` (nunca la petición). «Hoy» y el periodo actual salen del reloj de la app ANTES de abrir la transacción
 * (EN-6, EN-27). Toda la lectura corre en `withSpaceRead` (REPEATABLE READ, READ ONLY): PA, los D de todas las categorías,
 * los saldos y el conteo de `setup` salen de UNA sola foto (H4, M-4). El orden de las sentencias empieza por PA (no depende de
 * los gastos): la prueba de la foto (c17) pausa la lectura después de la primera.
 *
 * Los dos lados de P-3 salen de consultas distintas: `totalBalance` de los saldos de las cuentas activas (el mismo camino de
 * E-18: `accounts.repo` + `totalesDeSaldos`) y `unassignedPlusAvailable` de PA + Σ D del plan. Ninguno se calcula del otro.
 * Las reglas (estado, visibilidad, grupos, arrastre) viven en `src/domain/plan`; aquí solo se leen cifras y se dan formato.
 */
import { formatCents } from "@/contracts/shared/money";
import type { SalidaPlan } from "@/contracts/plan";
import { totalesDeSaldos, type CuentaConSaldo } from "@/domain/cuentas";
import { armarGrupos } from "@/domain/plan/plan";
import { listarCuentas, miembrosActivos } from "../accounts/accounts.repo";
import type { Actor } from "../shared/auth/politica";
import { withSpaceLock, withSpaceRead } from "../shared/db/locks";
import { ErrorApi } from "../shared/http/errores";
import { ahora as relojApp, fechaBogota } from "../shared/reloj";
import * as repo from "./plan.repo";

export type Dependencias = {
  ahora: () => Date;
  withSpaceRead: typeof withSpaceRead;
};
const porDefecto: Dependencias = { ahora: relojApp, withSpaceRead };

/** El primer periodo que existe (D6): la fecha mínima de apertura de F6-02. */
const PRIMER_PERIODO = "2000-01";

function espacioDe(actor: Actor): string {
  if (actor.spaceId === null) throw new Error("ruta del plan sin spaceId: no es `member`");
  return actor.spaceId;
}

/** E-41. `periodo` es `YYYY-MM` ya bien formado (`leerPeriodo`). */
export async function leerPlan(
  actor: Actor,
  periodo: string,
  d: Dependencias = porDefecto,
): Promise<SalidaPlan> {
  const spaceId = espacioDe(actor);
  const hoy = fechaBogota(d.ahora());
  const mesActual = hoy.slice(0, 7);
  // D6: decide el reloj de la app, no el CHECK de la base (que aceptaría un mes más).
  if (periodo < PRIMER_PERIODO || periodo > mesActual) throw new ErrorApi("period_out_of_range");
  const esActual = periodo === mesActual;

  const lectura = await d.withSpaceRead(spaceId, async (tx, id) => {
    const porAsignar = await repo.porAsignar(tx, id);
    const cifras = await repo.leerCifrasDelPlan(tx, id, `${periodo}-01`);
    if (!esActual) return { porAsignar, cifras, cuentas: null, miembros: null, setup: null };
    const cuentas = await listarCuentas(tx, id);
    const miembros = await miembrosActivos(tx, id);
    const setup = await repo.contarSetup(tx, id);
    return { porAsignar, cifras, cuentas, miembros, setup };
  });

  const { grupos, overspentCount, sumaDisponibles } = armarGrupos(lectura.cifras);
  let consistency: SalidaPlan["consistency"] = null;
  if (lectura.cuentas && lectura.miembros) {
    const conSaldo: CuentaConSaldo[] = lectura.cuentas.map((f) => ({
      id: f.id,
      holder:
        f.holderKind === "member" && f.holderProfileId !== null
          ? { kind: "member", profileId: f.holderProfileId }
          : { kind: "shared" },
      archived: f.archived,
      deleted: false,
      balanceCents: f.balanceCents,
    }));
    const totalBalance = totalesDeSaldos(conSaldo, lectura.miembros).totalCents;
    const conPlan = lectura.porAsignar + sumaDisponibles;
    consistency = {
      totalBalance: formatCents(totalBalance),
      unassignedPlusAvailable: formatCents(conPlan),
      difference: formatCents(totalBalance - conPlan),
    };
  }
  return {
    period: periodo,
    today: hoy,
    isCurrent: esActual,
    unassigned: formatCents(lectura.porAsignar),
    overspentCount,
    consistency,
    setup: lectura.setup,
    groups: grupos.map((g) => ({
      group: g.group,
      allocated: formatCents(g.allocated),
      spent: formatCents(g.spent),
      available: formatCents(g.available),
      categories: g.categories.map((c) => ({
        id: c.id,
        name: c.name,
        archived: c.archived,
        carryover: formatCents(c.carryover),
        allocated: formatCents(c.allocated),
        spent: formatCents(c.spent),
        available: formatCents(c.available),
        funds: formatCents(c.funds),
        status: c.status,
        allocationVersion: c.allocationVersion,
      })),
    })),
  };
}

// ───────────── F5-05b: escrituras (el cuerpo llega en el commit del código) ─────────────

export type DependenciasEscritura = {
  ahora: () => Date;
  withSpaceLock: typeof withSpaceLock;
};

export type EntradaFijarCelda = { amount: bigint; version: number | null };
export type EntradaMoverAsignacion = {
  fromCategoryId: string;
  toCategoryId: string;
  amount: bigint;
  fromVersion: number | null;
  toVersion: number | null;
};

/** E-42. */
export const fijarCelda: (
  actor: Actor,
  periodo: string,
  categoryId: string,
  entrada: EntradaFijarCelda,
  d?: DependenciasEscritura,
) => Promise<never> = () => Promise.reject(new Error("F5-05b: E-42 sin implementar"));

/** E-43. */
export const moverAsignacion: (
  actor: Actor,
  periodo: string,
  entrada: EntradaMoverAsignacion,
  d?: DependenciasEscritura,
) => Promise<never> = () => Promise.reject(new Error("F5-05b: E-43 sin implementar"));
