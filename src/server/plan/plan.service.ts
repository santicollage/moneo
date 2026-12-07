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
 * F5-05b agrega las escrituras: E-42 (`fijarCelda`) y E-43 (`moverAsignacion`), bajo `withSpaceLock`, con las reglas de
 * `src/domain/plan/asignacion.ts`.
 */
import { formatCents, MAX_AMOUNT_CENTS } from "@/contracts/shared/money";
import type {
  SalidaAsignacionMovida,
  SalidaCategoryAfter,
  SalidaCeldaFijada,
  SalidaMesRepetido,
  SalidaPlan,
  SalidaVistaPreviaRepetir,
} from "@/contracts/plan";
import { totalesDeSaldos, type CuentaConSaldo } from "@/domain/cuentas";
import {
  decidirFijar,
  decidirMover,
  periodoAnterior,
  periodoEnRango,
  periodoRepetible,
  type CeldaActual,
} from "@/domain/plan/asignacion";
import {
  decidirRepetir,
  vistaPreviaDeRepetir,
  type VistaPreviaDeRepetir,
} from "@/domain/plan/repetir";
import { armarGrupos, estadoDeCifras } from "@/domain/plan/plan";
import { listarCuentas, miembrosActivos } from "../accounts/accounts.repo";
import type { Actor } from "../shared/auth/politica";
import { withSpaceLock, withSpaceRead, type Tx } from "../shared/db/locks";
import { ErrorApi } from "../shared/http/errores";
import { ahora as relojApp, fechaBogota } from "../shared/reloj";
import * as repo from "./plan.repo";

export type Dependencias = {
  ahora: () => Date;
  withSpaceRead: typeof withSpaceRead;
};
const porDefecto: Dependencias = { ahora: relojApp, withSpaceRead };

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
  if (!periodoEnRango(periodo, hoy)) throw new ErrorApi("period_out_of_range");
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

// ───────────────────────────── F5-05b: escrituras (E-42 y E-43) ─────────────────────────────

export type DependenciasEscritura = {
  ahora: () => Date;
  withSpaceLock: typeof withSpaceLock;
};
const porDefectoEscritura: DependenciasEscritura = { ahora: relojApp, withSpaceLock };

export type EntradaFijarCelda = { amount: bigint; version: number | null };
export type EntradaMoverAsignacion = {
  fromCategoryId: string;
  toCategoryId: string;
  amount: bigint;
  fromVersion: number | null;
  toVersion: number | null;
};

/**
 * `categoryAfter` de una categoría en el periodo `mes` (`YYYY-MM`): D y `status` salen de las MISMAS cifras que E-41
 * (`leerCifrasDelPlan` filtrada por la categoría, en la misma transacción) y del mismo `estadoDeCifras` del dominio (RN-19).
 * Lo usan E-29, E-30, E-31 (periodo actual) y E-42 (el de la ruta, D9).
 */
export async function categoryAfterDe(
  tx: Tx,
  spaceId: string,
  categoryId: string,
  mes: string,
): Promise<SalidaCategoryAfter> {
  const [cifras] = await repo.leerCifrasDelPlan(tx, spaceId, `${mes}-01`, categoryId);
  if (!cifras) throw new Error("categoryAfter de una categoría sin cifras");
  return {
    categoryId,
    period: mes,
    available: formatCents(cifras.available),
    status: estadoDeCifras(cifras),
  };
}

const aCeldaActual = (c: repo.CeldaGuardada | null): CeldaActual | null =>
  c ? { centavos: c.amountCents, version: c.version } : null;

/**
 * E-42 (UC-19, RN-16, EN-8, EN-29, D2, D3, D6, D9). `periodo` es `YYYY-MM` ya bien formado (`leerPeriodo`) y `categoryId` un
 * UUID en minúsculas. El rango del periodo lo decide el reloj de la app, leído ANTES de la transacción (EN-6). Bajo el
 * bloqueo del espacio: categoría que existe (404 canónico si no) → celda y PA → `decidirFijar` (versión → sin cambio →
 * archivada → PA) → escribir con su auditoría. Siempre 200 si no hay error; `categoryAfter` es el del periodo de la ruta.
 */
export async function fijarCelda(
  actor: Actor,
  periodo: string,
  categoryId: string,
  entrada: EntradaFijarCelda,
  d: DependenciasEscritura = porDefectoEscritura,
): Promise<SalidaCeldaFijada> {
  const spaceId = espacioDe(actor);
  if (!periodoEnRango(periodo, fechaBogota(d.ahora()))) throw new ErrorApi("period_out_of_range");
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const categorias = await repo.estadoDeCategorias(tx, spaceId, [categoryId]);
    const categoria = categorias.get(categoryId);
    if (!categoria) throw new ErrorApi("not_found");
    const celda = await repo.leerCelda(tx, spaceId, categoryId, `${periodo}-01`);
    const decision = decidirFijar({
      celda: aCeldaActual(celda),
      versionEsperada: entrada.version,
      nuevo: entrada.amount,
      porAsignar: await repo.porAsignar(tx, spaceId),
      archivada: categoria.archived,
    });
    let monto = celda?.amountCents ?? 0n;
    let version = celda?.version ?? null;
    switch (decision.tipo) {
      case "conflicto_version":
        throw new ErrorApi("version_conflict");
      case "archivada":
        throw new ErrorApi("resource_archived", { field: "categoryId" });
      case "sin_por_asignar":
        throw new ErrorApi("insufficient_unassigned", {
          maxAssignable: formatCents(decision.maxAssignable),
        });
      case "sin_cambio":
        break;
      case "escribir":
        version = await repo.escribirCelda(
          tx,
          spaceId,
          categoryId,
          `${periodo}-01`,
          decision.despues,
          celda,
          actor.profileId,
        );
        monto = decision.despues;
        break;
    }
    return {
      cell: { categoryId, period: periodo, amount: formatCents(monto), version },
      unassigned: formatCents(await repo.porAsignar(tx, spaceId)),
      categoryAfter: await categoryAfterDe(tx, spaceId, categoryId, periodo),
    };
  });
}

/**
 * E-43 (UC-19, RN-16, RN-18, EN-8, D8). Mover no cambia PA y nunca responde `insufficient_unassigned`. Bajo el bloqueo:
 * `decidirMover` (referencias → archivadas → versiones → rango A-1, siempre primero el origen) → las dos celdas, cada una
 * con su INSERT o su UPDATE … WHERE version y su auditoría (primero el origen).
 */
export async function moverAsignacion(
  actor: Actor,
  periodo: string,
  entrada: EntradaMoverAsignacion,
  d: DependenciasEscritura = porDefectoEscritura,
): Promise<SalidaAsignacionMovida> {
  const spaceId = espacioDe(actor);
  if (!periodoEnRango(periodo, fechaBogota(d.ahora()))) throw new ErrorApi("period_out_of_range");
  const de = entrada.fromCategoryId.toLowerCase();
  const a = entrada.toCategoryId.toLowerCase();
  const primerDia = `${periodo}-01`;
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const categorias = await repo.estadoDeCategorias(tx, spaceId, [de, a]);
    const celdaOrigen = await repo.leerCelda(tx, spaceId, de, primerDia);
    const celdaDestino = await repo.leerCelda(tx, spaceId, a, primerDia);
    const decision = decidirMover({
      origen: {
        existe: categorias.has(de),
        archivada: categorias.get(de)?.archived === true,
        celda: aCeldaActual(celdaOrigen),
        versionEsperada: entrada.fromVersion,
      },
      destino: {
        existe: categorias.has(a),
        archivada: categorias.get(a)?.archived === true,
        celda: aCeldaActual(celdaDestino),
        versionEsperada: entrada.toVersion,
      },
      monto: entrada.amount,
      maximo: MAX_AMOUNT_CENTS,
    });
    switch (decision.tipo) {
      case "referencia_invalida":
        throw new ErrorApi("invalid_reference", { field: decision.campo });
      case "archivada":
        throw new ErrorApi("resource_archived", { field: decision.campo });
      case "conflicto_version":
        throw new ErrorApi("version_conflict");
      case "fuera_de_rango":
        throw new ErrorApi("amount_out_of_range", { field: decision.campo });
      case "escribir": {
        const versionOrigen = await repo.escribirCelda(
          tx,
          spaceId,
          de,
          primerDia,
          decision.origen.despues,
          celdaOrigen,
          actor.profileId,
        );
        const versionDestino = await repo.escribirCelda(
          tx,
          spaceId,
          a,
          primerDia,
          decision.destino.despues,
          celdaDestino,
          actor.profileId,
        );
        return {
          from: {
            categoryId: de,
            period: periodo,
            amount: formatCents(decision.origen.despues),
            version: versionOrigen,
          },
          to: {
            categoryId: a,
            period: periodo,
            amount: formatCents(decision.destino.despues),
            version: versionDestino,
          },
        };
      }
    }
  });
}

// ───────────────────────────── F5-05c: repetir el mes anterior (E-44 y E-45) ─────────────────────────────

export type EntradaRepetirMes = { fingerprint: string };

/** La vista previa del dominio en su forma de contrato (Dinero en texto). */
function aSalidaVista(periodo: string, v: VistaPreviaDeRepetir): SalidaVistaPreviaRepetir {
  return {
    period: periodo,
    previousPeriod: periodoAnterior(periodo),
    fingerprint: v.fingerprint,
    items: v.items.map((i) => ({
      categoryId: i.categoryId,
      name: i.name,
      amount: formatCents(i.amountCents),
    })),
    total: formatCents(v.totalCents),
    unassignedNow: formatCents(v.porAsignarAhoraCents),
    unassignedAfter: formatCents(v.porAsignarDespuesCents),
    shortfall: formatCents(v.faltanteCents),
    emptyReason: v.emptyReason,
  };
}

/** La MISMA lectura y la MISMA función del dominio para E-44 (foto) y E-45 (bajo el bloqueo): PA y las celdas de p−1 y de p. */
async function vistaDe(tx: Tx, spaceId: string, periodo: string): Promise<VistaPreviaDeRepetir> {
  const porAsignar = await repo.porAsignar(tx, spaceId);
  const categorias = await repo.leerCategoriasParaRepetir(
    tx,
    spaceId,
    `${periodo}-01`,
    `${periodoAnterior(periodo)}-01`,
  );
  return vistaPreviaDeRepetir(categorias, porAsignar);
}

/**
 * E-44 (UC-23, A-11). `periodo` es `YYYY-MM` ya bien formado (`leerPeriodo`). El rango (≥ `2000-02`, porque `2000-01` no tiene
 * periodo anterior, y ≤ el mes actual) lo decide el reloj de la app, leído ANTES de la transacción (EN-6). Lee en
 * `withSpaceRead`: PA y las celdas salen de UNA foto. No escribe.
 */
export async function vistaPreviaRepetir(
  actor: Actor,
  periodo: string,
  d: Dependencias = porDefecto,
): Promise<SalidaVistaPreviaRepetir> {
  const spaceId = espacioDe(actor);
  if (!periodoRepetible(periodo, fechaBogota(d.ahora()))) throw new ErrorApi("period_out_of_range");
  const vista = await d.withSpaceRead(spaceId, (tx, id) => vistaDe(tx, id, periodo));
  return aSalidaVista(periodo, vista);
}

/**
 * E-45 (UC-23, A-11, EN-29.3, D5, RN-16, EN-8). Bajo el bloqueo del espacio: recalcula la vista previa con la MISMA función →
 * conjunto vacío (200 `{ created: 0 }`, sin importar la huella) → huella distinta (409 `preview_stale` con la vista recalculada)
 * → PA (`faltaPorAsignar`, 409 `insufficient_unassigned` con `shortfall`) → una celda por categoría con `leerCelda` y
 * `escribirCelda` (INSERT sin fila, UPDATE … WHERE version con ella; nunca `upsert`) y su auditoría. Todo o nada: una sola
 * transacción.
 */
export async function repetirMes(
  actor: Actor,
  periodo: string,
  entrada: EntradaRepetirMes,
  d: DependenciasEscritura = porDefectoEscritura,
): Promise<SalidaMesRepetido> {
  const spaceId = espacioDe(actor);
  if (!periodoRepetible(periodo, fechaBogota(d.ahora()))) throw new ErrorApi("period_out_of_range");
  const primerDia = `${periodo}-01`;
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const vista = await vistaDe(tx, spaceId, periodo);
    const decision = decidirRepetir(vista, entrada.fingerprint);
    switch (decision.tipo) {
      case "vacio":
        return { created: 0, unassigned: formatCents(vista.porAsignarAhoraCents) };
      case "preview_stale":
        throw new ErrorApi("preview_stale", { preview: aSalidaVista(periodo, vista) });
      case "sin_por_asignar":
        throw new ErrorApi("insufficient_unassigned", {
          shortfall: formatCents(decision.faltanteCents),
        });
      case "escribir":
        for (const item of decision.items) {
          const celda = await repo.leerCelda(tx, spaceId, item.categoryId, primerDia);
          await repo.escribirCelda(
            tx,
            spaceId,
            item.categoryId,
            primerDia,
            item.amountCents,
            celda,
            actor.profileId,
          );
        }
        return {
          created: decision.items.length,
          unassigned: formatCents(await repo.porAsignar(tx, spaceId)),
        };
    }
  });
}
