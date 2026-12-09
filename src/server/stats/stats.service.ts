/**
 * Servicio de Estadísticas (F5-06a, E-46, UC-21, EN-30).
 *
 * Recibe `actor` (nunca la petición). «Hoy» sale del reloj de la app ANTES de abrir la lectura (EN-6). Toda la lectura corre en
 * UN `withSpaceRead` (REPEATABLE READ, READ ONLY): totales, categorías, grupos, titulares y tendencia salen de una sola foto
 * (c18; el orden de las sentencias empieza por los totales y la prueba pausa la lectura después de la primera). Las reglas del
 * rango, el orden de los titulares y los periodos de la tendencia viven en `src/domain/estadisticas`; aquí solo se leen
 * cifras, se completan los ceros y se da formato.
 */
import { formatCents } from "@/contracts/shared/money";
import type { SalidaStats } from "@/contracts/stats";
import {
  armarPorTitular,
  GRUPOS,
  periodosDelRango,
  primerDiaDelMesSiguiente,
  resolverRango,
  type FiltrosEstadisticas,
  type GastoDeTitular,
} from "@/domain/estadisticas";
import { miembrosActivos } from "../accounts/accounts.repo";
import type { Actor } from "../shared/auth/politica";
import { withSpaceRead } from "../shared/db/locks";
import { ErrorApi } from "../shared/http/errores";
import { ahora as relojApp, fechaBogota } from "../shared/reloj";
import * as repo from "./stats.repo";

export type ConsultaStats = FiltrosEstadisticas & { from?: string; to?: string };

export type Dependencias = {
  ahora: () => Date;
  withSpaceRead: typeof withSpaceRead;
};
const porDefecto: Dependencias = { ahora: relojApp, withSpaceRead };

function espacioDe(actor: Actor): string {
  if (actor.spaceId === null) throw new Error("ruta de estadísticas sin spaceId: no es `member`");
  return actor.spaceId;
}

/** E-46. `consulta` ya viene validada y con los ids en minúsculas (`leerConsultaStats`). */
export async function leerEstadisticas(
  actor: Actor,
  consulta: ConsultaStats,
  d: Dependencias = porDefecto,
): Promise<SalidaStats> {
  const spaceId = espacioDe(actor);
  const { from, to, trendCategoryId, ...filtros } = consulta;
  const r = resolverRango(from, to, fechaBogota(d.ahora()));
  if (!r.ok) throw new ErrorApi(r.error);
  const rango = r.rango;
  const sqlRango = { desde: `${rango.from}-01`, hasta: primerDiaDelMesSiguiente(rango.to) };
  // D5 / EN-30: ingresos y ajustes no tienen categoría.
  const sinCategorias =
    filtros.group === undefined &&
    filtros.categoryId === undefined &&
    filtros.subcategoryId === undefined;

  const lectura = await d.withSpaceRead(spaceId, async (tx, id) => {
    // La primera sentencia son los totales: la prueba de la foto (c18) pausa aquí.
    const totales = await repo.leerTotales(tx, id, sqlRango, filtros);
    const categorias = await repo.leerPorCategoria(tx, id, sqlRango, filtros);
    const grupos = await repo.leerPorGrupo(tx, id, sqlRango, filtros);
    const titulares = await repo.leerPorTitular(tx, id, sqlRango, filtros);
    const serie =
      trendCategoryId === undefined
        ? null
        : await repo.leerTendencia(tx, id, sqlRango, filtros, trendCategoryId);
    const activos = await miembrosActivos(tx, id);
    const idsActivos = new Set(activos.map((a) => a.profileId));
    const faltan = titulares.flatMap((t) =>
      t.profileId !== null && !idsActivos.has(t.profileId) ? [t.profileId] : [],
    );
    const nombres = await repo.nombresDePerfiles(tx, id, faltan);
    return { totales, categorias, grupos, titulares, serie, activos, nombres };
  });

  const gastosDeTitular: GastoDeTitular[] = lectura.titulares.map((t) => ({
    holder:
      t.kind === "member" && t.profileId !== null
        ? { kind: "member", profileId: t.profileId }
        : { kind: "shared" },
    expensesCents: t.expensesCents,
  }));
  const nombres = {
    ...lectura.nombres,
    ...Object.fromEntries(lectura.activos.map((a) => [a.profileId, a.displayName])),
  };
  const porGrupo = new Map(lectura.grupos.map((g) => [g.group, g.expensesCents]));
  const porPeriodo = new Map((lectura.serie ?? []).map((s) => [s.period, s.expensesCents]));

  return {
    range: rango,
    totals: {
      income: sinCategorias ? formatCents(lectura.totales.incomeCents) : null,
      expenses: formatCents(lectura.totales.expensesCents),
      discrepancy: sinCategorias ? formatCents(lectura.totales.discrepancyCents) : null,
    },
    byCategory: lectura.categorias.map((c) => ({
      categoryId: c.categoryId,
      name: c.name,
      group: c.group,
      archived: c.archived,
      expenses: formatCents(c.expensesCents),
    })),
    byGroup: GRUPOS.map((group) => ({ group, expenses: formatCents(porGrupo.get(group) ?? 0n) })),
    byHolder: armarPorTitular(lectura.activos, nombres, gastosDeTitular).map((h) => ({
      holder:
        h.holder.kind === "member"
          ? {
              kind: "member" as const,
              profileId: h.holder.profileId,
              displayName: h.holder.displayName,
            }
          : { kind: "shared" as const },
      expenses: formatCents(h.expensesCents),
    })),
    trend:
      trendCategoryId === undefined
        ? null
        : {
            categoryId: trendCategoryId,
            series: periodosDelRango(rango).map((period) => ({
              period,
              expenses: formatCents(porPeriodo.get(period) ?? 0n),
            })),
          },
  };
}
