/**
 * F5-06b [c20, c22] · Filtros aleatorios de Estadísticas (E-46) que ELIGEN DEL ESTADO FINAL de cada historia. Los comparten las
 * propiedades del dominio (`src/domain/estadisticas/propiedades.test.ts`) y el diferencial contra la base
 * (`tests/integration/api/estadisticas-diferencial.test.ts`). No entra al código de producción.
 *
 * Por qué: con una lista fija (`a1`, `c1`, `ana`, `zz`…) los filtros presentes casi nunca coincidían con los datos de la historia y
 * solo ≈ 18 % de las corridas tenían gastos (F5-06a). Aquí:
 *   - cada filtro está presente con probabilidad 1/3 (`quiere`);
 *   - presente, ≈ 80 % es un id que EXISTE en el estado final y, en las consultas «de inventados», el resto uno inventado (`zz<n>`; el diferencial lo traduce con `idReal`);
 *   - los ids que existen salen de un ANCLA (un gasto o reembolso vivo del estado final: su cuenta, su categoría, su subcategoría y el
 *     titular de su cuenta), así la conjunción de varios filtros no queda vacía por puro azar; la subcategoría sale 1 de cada 8 veces
 *     de la lista completa (a veces de otra categoría: D7, resultado vacío);
 *   - los inventados vienen juntos: en las consultas «de inventados» (1 de cada N; las propiedades del dominio usan 0, el diferencial 8),
 *     4 de cada 5 filtros presentes son inventados, para no vaciar por azar consultas que deberían tener datos.
 */
import fc from "fast-check";
import type { EstadoEspacio, MovimientoEspacio } from "@/domain/espacio";
import { GRUPOS, type FiltrosEstadisticas, type GrupoEstadisticas } from "@/domain/estadisticas";

/** Un filtro: ¿está?, ¿existe?, y cuál de los candidatos. */
export type AzarFiltro = { quiere: number; existe: number; pick: number };
export type AzarFiltros = {
  ancla: number;
  /** 0 → consulta «de inventados» (1 de cada N, parámetro de `azarFiltrosArb`). */
  inventados: number;
  /** En este orden: cuenta, grupo, categoría, subcategoría, titular, tendencia. */
  filtros: AzarFiltro[];
};

const azarFiltroArb: fc.Arbitrary<AzarFiltro> = fc.record({
  quiere: fc.nat(2), // 0 → presente (1/3)
  existe: fc.nat(4), // 0 → «no hace falta que exista» (1/5)
  pick: fc.nat(1000),
});
/**
 * `unaDeCada`: 1 de cada N consultas es «de inventados» (0 → ninguna: las propiedades del dominio, donde un id inventado deja todo en 0
 * y la propiedad pasaría sin probar nada; el diferencial usa 8).
 */
export const azarFiltrosArb = (unaDeCada: number): fc.Arbitrary<AzarFiltros> =>
  fc.record({
    ancla: fc.nat(1000),
    inventados: unaDeCada <= 0 ? fc.constant(1) : fc.nat(unaDeCada - 1),
    filtros: fc.array(azarFiltroArb, { minLength: 6, maxLength: 6 }),
  });

/** El gasto o reembolso vivo (no anulado, con la cuenta sin borrar) que da los ids que existen; `undefined` si no hay ninguno. */
export function anclaDe(estado: EstadoEspacio, azar: AzarFiltros): MovimientoEspacio | undefined {
  const gastos = estado.movimientos.filter(
    (m) =>
      !m.voided &&
      (m.kind === "expense" || m.kind === "refund") &&
      estado.cuentas.some((c) => c.id === m.accountId && !c.deleted),
  );
  const conSub = gastos.filter((m) => m.subcategoryId !== null);
  const candidatos = conSub.length > 0 ? conSub : gastos;
  return candidatos.length === 0 ? undefined : candidatos[azar.ancla % candidatos.length]!;
}

/**
 * El azar → los filtros, con los ids del DOMINIO. `grupoDe` da el grupo de una categoría (el que existe es el de la del ancla).
 * `conTendencia` fuerza `trendCategoryId` (si no, sale con probabilidad 1/3 como los demás).
 */
export function filtrosDeAzar(
  estado: EstadoEspacio,
  azar: AzarFiltros,
  grupoDe: (categoryId: string) => GrupoEstadisticas,
  conTendencia = false,
): FiltrosEstadisticas {
  const cuentas = estado.cuentas.map((c) => c.id);
  const categorias = estado.categorias.map((c) => c.id);
  const subcategorias = estado.categorias.flatMap((c) => c.subcategorias.map((s) => s.id));
  const titulares = ["shared", "ana", "beto"];
  const ancla = anclaDe(estado, azar);
  const titularDelAncla = (() => {
    const h = estado.cuentas.find((c) => c.id === ancla?.accountId)?.holder;
    return h === undefined ? undefined : h.kind === "shared" ? "shared" : h.profileId;
  })();
  const inventado = (f: AzarFiltro) => azar.inventados === 0 && f.existe !== 0;
  const elegir = (
    f: AzarFiltro,
    existentes: readonly string[],
    delAncla?: string | null,
    /** Elecciones (de 8) que salen de la lista completa y no del ancla. */
    cruce = 0,
  ): string =>
    inventado(f) || existentes.length === 0
      ? `zz${f.pick}`
      : delAncla && f.pick % 8 >= cruce
        ? delAncla
        : existentes[f.pick % existentes.length]!;
  const [fCuenta, fGrupo, fCategoria, fSubcategoria, fTitular, fTendencia] = azar.filtros as [
    AzarFiltro,
    AzarFiltro,
    AzarFiltro,
    AzarFiltro,
    AzarFiltro,
    AzarFiltro,
  ];
  const presente = (f: AzarFiltro) => f.quiere === 0;
  const filtros: Record<string, string> = {};
  if (presente(fCuenta)) filtros.accountId = elegir(fCuenta, cuentas, ancla?.accountId);
  if (presente(fGrupo)) {
    // El grupo que existe es el de la categoría del ancla (o el de la primera, sin ancla); el «inventado», otro de los cuatro.
    const existente = grupoDe(ancla?.categoryId ?? categorias[0]!);
    const otros = GRUPOS.filter((g) => g !== existente);
    filtros.group = inventado(fGrupo) ? otros[fGrupo.pick % otros.length]! : existente;
  }
  if (presente(fCategoria)) {
    filtros.categoryId = elegir(fCategoria, categorias, ancla?.categoryId);
  }
  if (presente(fSubcategoria)) {
    filtros.subcategoryId = elegir(fSubcategoria, subcategorias, ancla?.subcategoryId, 1);
  }
  if (presente(fTitular)) filtros.holder = elegir(fTitular, titulares, titularDelAncla);
  if (presente(fTendencia) || conTendencia) {
    filtros.trendCategoryId = elegir(fTendencia, categorias, ancla?.categoryId);
  }
  return filtros as FiltrosEstadisticas;
}

/**
 * El rango aleatorio, ensanchado lo justo para incluir el mes del ancla (si tiene): el generador deja los gastos en los últimos
 * meses y la mayoría de los rangos cortos caería en meses sin datos. Sigue siendo un rango dentro de lo que el azar pidió.
 */
export function rangoConAncla<R extends { readonly from: string; readonly to: string }>(
  estado: EstadoEspacio,
  azar: AzarFiltros,
  rango: R,
): { from: string; to: string } {
  const ancla = anclaDe(estado, azar);
  if (ancla === undefined) return { from: rango.from, to: rango.to };
  const mes = ancla.occurredOn.slice(0, 7);
  return { from: mes < rango.from ? mes : rango.from, to: mes > rango.to ? mes : rango.to };
}
