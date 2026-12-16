/**
 * F5-06a · Propiedades de Estadísticas (UC-21) con fast-check y el generador único (`tests/generadores/operaciones.ts`):
 * P-11 (c20) y la parte de Estadísticas de P-6, P-7, P-8 y P-10 (c21). Filtros y rangos aleatorios. 200 corridas cada una
 * (`PROP_NUM_RUNS`); cada propiedad cuenta cuántas veces NO fue vacía y lo exige. El diferencial contra la base es de F5-06b.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  azarFiltrosArb,
  filtrosDeAzar,
  rangoConAncla,
  type AzarFiltros,
} from "../../../tests/generadores/filtros-estadisticas";
import {
  anularEInsertar,
  concretar,
  correrSecuencia,
  estadoInicial,
  historiaArb,
  opAbstractaArb,
  type OpAbstracta,
} from "../../../tests/generadores/operaciones";
import { aplicarOperacion, type EstadoEspacio } from "../espacio";
import {
  estadisticas,
  GRUPOS,
  type CatalogoEstadisticas,
  type FiltrosEstadisticas,
  type RangoEstadisticas,
  type ResultadoEstadisticas,
} from "./index";

const PERIODOS_TODOS: RangoEstadisticas = { from: "2026-05", to: "2026-11" };

const CORRIDAS = {
  numRuns: Number(process.env.PROP_NUM_RUNS ?? 200),
  // `PROP_SEED` fija la semilla (para medir tasas y reproducir); sin ella, la de fast-check.
  ...(process.env.PROP_SEED ? { seed: Number(process.env.PROP_SEED) } : {}),
};

/** Lo que el estado no guarda: el grupo de cada categoría (por posición) y un nombre por persona. */
function catalogoDe(e: EstadoEspacio): CatalogoEstadisticas {
  return {
    categorias: e.categorias.map((c, i) => ({
      id: c.id,
      name: c.id,
      nameKey: c.id,
      group: GRUPOS[i % GRUPOS.length]!,
    })),
    nombres: Object.fromEntries(
      e.cuentas.flatMap((c) =>
        c.holder.kind === "member" ? [[c.holder.profileId, `P-${c.holder.profileId}`]] : [],
      ),
    ),
  };
}
const calcular = (
  e: EstadoEspacio,
  f: FiltrosEstadisticas,
  r: RangoEstadisticas,
): ResultadoEstadisticas => estadisticas(e, f, r, catalogoDe(e));

const mesArb = fc.constantFrom(
  "2026-05",
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
  "2026-10",
  "2026-11",
);
const rangoArb: fc.Arbitrary<RangoEstadisticas> = fc
  .tuple(mesArb, mesArb)
  .map(([a, b]) => (a <= b ? { from: a, to: b } : { from: b, to: a }));
/**
 * F5-06b [c20]: los filtros ELIGEN DEL ESTADO de cada historia (`tests/generadores/filtros-estadisticas.ts`): presentes 1/3 de las
 * veces y, presentes, ids que existen (los de un gasto vivo de ese estado), sin inventados: con uno todo da 0 y la propiedad no probaría nada (D7 lo cubren c22 y F5-06a). Con la lista fija de F5-06a
 * (`a1`, `c1`, `ana`, `zz`…, presentes 1/5) solo ≈ 18 % de las corridas tenían gastos.
 */
const filtrosArb = azarFiltrosArb(0);
/** Los filtros del azar, contra el estado que la propiedad consulta (el grupo de cada categoría es el de `catalogoDe`). */
const filtrosDe = (e: EstadoEspacio, azar: AzarFiltros): FiltrosEstadisticas =>
  filtrosDeAzar(
    e,
    azar,
    (id) => GRUPOS[e.categorias.findIndex((c) => c.id === id) % GRUPOS.length]!,
  );

const suma = (xs: readonly { expensesCents: bigint }[]) =>
  xs.reduce((s, x) => s + x.expensesCents, 0n);
const historiaFinal = (h: readonly OpAbstracta[]): EstadoEspacio =>
  correrSecuencia(estadoInicial(), h).final;
const prefijoArb = fc.array(opAbstractaArb, { maxLength: 10 });
const prefijoDe = (ops: readonly OpAbstracta[]): EstadoEspacio =>
  correrSecuencia(estadoInicial(), ops).final;

describe("RN-24 [c20] P-11 · Σ byCategory = Σ byGroup = Σ byHolder = totals.expenses", () => {
  it("para cualquier historia, filtros y rango aleatorios", () => {
    let conDatos = 0;
    let conTendencia = 0;
    let conFiltroYDatos = 0;
    fc.assert(
      fc.property(historiaArb(), filtrosArb, rangoArb, (historia, azar, rangoAzar) => {
        const final = historiaFinal(historia);
        const rango = rangoConAncla(final, azar, rangoAzar);
        const filtros = filtrosDe(final, azar);
        const r = calcular(final, filtros, rango);
        const total = r.totals.expensesCents;
        expect(suma(r.byCategory)).toBe(total);
        expect(suma(r.byGroup)).toBe(total);
        expect(suma(r.byHolder)).toBe(total);
        expect(r.byGroup.map((g) => g.group)).toEqual([...GRUPOS]);
        if (r.byCategory.length > 0) conDatos += 1;
        if (r.trend) conTendencia += 1;
        if (Object.keys(filtros).some((k) => k !== "trendCategoryId") && r.byCategory.length > 0)
          conFiltroYDatos += 1;
      }),
      CORRIDAS,
    );
    // Se imprime SIEMPRE (con `--reporter=verbose` queda guardada): las tasas con las que se midieron los pisos de S1.
    console.log(
      `[c20] P-11 numRuns=${CORRIDAS.numRuns} byCategory no vacío=${conDatos} (${((100 * conDatos) / CORRIDAS.numRuns).toFixed(1)} %) · filtro distinto de la tendencia y con datos=${conFiltroYDatos} (${((100 * conFiltroYDatos) / CORRIDAS.numRuns).toFixed(1)} %) · con tendencia=${conTendencia}`,
    );
    // Pisos: tasa medida con PROP_SEED 1–10 y 200 corridas (`Claude outputs/F5-06b/corridas/c20-tasas-10-semillas-v2.txt`): byCategory no
    // vacío 71,0–84,0 % (media ≈ 78 %) y «filtro distinto de la tendencia y con datos» 60,0–74,0 % (media ≈ 66 %). Pisos 0,6 y 0,3 × numRuns:
    // muy por debajo de la peor semilla, así que el azar no los rompe, y lejos de la vacuidad de F5-06a (≈ 18 %).
    expect(conDatos, "P-11 casi nunca vio gastos").toBeGreaterThanOrEqual(CORRIDAS.numRuns * 0.6);
    expect(conTendencia, "P-11 casi nunca pidió tendencia").toBeGreaterThanOrEqual(1);
    expect(
      conFiltroYDatos,
      "los filtros aleatorios casi nunca dejaron datos (¿ids que no existen?)",
    ).toBeGreaterThanOrEqual(CORRIDAS.numRuns * 0.3);
  });

  it("metamórfica: quitar las transferencias, los saldos iniciales y los ajustes no cambia expenses ni income", () => {
    let conIngresosEnTodo = 0;
    let conAlgoQueQuitar = 0;
    fc.assert(
      fc.property(historiaArb(), filtrosArb, rangoArb, (historia, azar, rango) => {
        const e = historiaFinal(historia);
        const filtros = filtrosDe(e, azar);
        const limpio: EstadoEspacio = {
          ...e,
          cuentas: e.cuentas.map((c) => ({ ...c, openingBalanceCents: 0n })),
          movimientos: e.movimientos.filter(
            (m) =>
              m.kind !== "transfer" &&
              m.kind !== "balance_adjustment" &&
              m.kind !== "closing_adjustment",
          ),
        };
        const con = calcular(e, filtros, rango);
        const sin = calcular(limpio, filtros, rango);
        expect(sin.totals.expensesCents).toBe(con.totals.expensesCents);
        expect(sin.totals.incomeCents).toBe(con.totals.incomeCents);
        expect(sin.byCategory).toEqual(con.byCategory);
        // F5-07d3 [c15]: la misma comparación SIN filtros y en TODO el rango. Con filtros aleatorios casi nunca
        // quedan ingresos que comparar (el piso viejo, numRuns / 100, no protegía nada).
        const conTodo = calcular(e, {}, PERIODOS_TODOS);
        const sinTodo = calcular(limpio, {}, PERIODOS_TODOS);
        expect(sinTodo.totals.expensesCents).toBe(conTodo.totals.expensesCents);
        expect(sinTodo.totals.incomeCents).toBe(conTodo.totals.incomeCents);
        expect(sinTodo.byCategory).toEqual(conTodo.byCategory);
        if ((conTodo.totals.incomeCents ?? 0n) > 0n) conIngresosEnTodo += 1;
        const enRango = (m: { occurredOn: string }) =>
          m.occurredOn.slice(0, 7) >= rango.from && m.occurredOn.slice(0, 7) <= rango.to;
        if (e.movimientos.some((m) => enRango(m) && !limpio.movimientos.includes(m)))
          conAlgoQueQuitar += 1;
      }),
      CORRIDAS,
    );
    console.log(
      `[c20] metamórfica numRuns=${CORRIDAS.numRuns} con algo que quitar=${conAlgoQueQuitar} con ingresos (sin filtros, todo el rango)=${conIngresosEnTodo}`,
    );
    expect(
      conAlgoQueQuitar,
      "la metamórfica casi nunca tuvo una transferencia o un ajuste que quitar en el rango",
    ).toBeGreaterThan(CORRIDAS.numRuns / 20);
    // Medido (F5-07d3): media 64 de 200 y mínimo 47 en 400 semillas; el piso es numRuns / 10.
    expect(
      conIngresosEnTodo,
      "la metamórfica sin filtros casi nunca vio ingresos en todo el rango",
    ).toBeGreaterThanOrEqual(CORRIDAS.numRuns / 10);
  });
});

const creacionArb = (tipo: OpAbstracta["tipo"]) =>
  opAbstractaArb.map((o): OpAbstracta => ({
    ...o,
    tipo,
    mala: false,
    fecha: { ...o.fecha, modo: "normal" },
  }));

describe("RN-23 [c21] P-6 · crear y anular un movimiento deja las estadísticas como estaban", () => {
  it("después de cualquier prefijo, con cualquier filtro y rango", () => {
    let vistos = 0;
    fc.assert(
      fc.property(
        prefijoArb,
        creacionArb("gasto"),
        filtrosArb,
        rangoArb,
        (prefijo, creacion, azar, rango) => {
          const antes = prefijoDe(prefijo);
          const c = concretar(antes, creacion);
          fc.pre(c !== null && c.op.tipo === "crear_movimiento");
          if (c?.op.tipo !== "crear_movimiento") return;
          const creada = aplicarOperacion(antes, c.op);
          fc.pre(creada.ok);
          const filtros = filtrosDe(creada.estado, azar);
          const anulada = aplicarOperacion(creada.estado, {
            tipo: "anular_movimiento",
            movementId: c.op.id,
          });
          expect(anulada.ok).toBe(true);
          expect(calcular(anulada.estado, filtros, rango)).toEqual(calcular(antes, filtros, rango));
          // No vacía de verdad: con ESTE filtro y ESTE rango, el gasto creado SÍ cambia las estadísticas mientras no se anula.
          const texto = (e: EstadoEspacio) =>
            JSON.stringify(calcular(e, filtros, rango), (_, v: unknown) =>
              typeof v === "bigint" ? v.toString() : v,
            );
          if (texto(creada.estado) !== texto(antes)) vistos += 1;
        },
      ),
      CORRIDAS,
    );
    console.log(`[c20] P-6 numRuns=${CORRIDAS.numRuns} gasto que cuenta=${vistos}`);
    expect(vistos, "P-6 casi nunca creó un gasto que cuente").toBeGreaterThan(
      CORRIDAS.numRuns / 10,
    );
  });
});

describe("RN-20 [c21] P-7 · editar = anular + crear con el valor nuevo", () => {
  it("cualquier edición aceptada, con cualquier filtro y rango", () => {
    let aceptadas = 0;
    fc.assert(
      fc.property(
        prefijoArb,
        creacionArb("editar"),
        filtrosArb,
        rangoArb,
        (prefijo, o, azar, rango) => {
          const antes = prefijoDe(prefijo);
          const c = concretar(antes, o);
          fc.pre(c !== null && c.op.tipo === "editar_movimiento");
          if (c?.op.tipo !== "editar_movimiento") return;
          const r = aplicarOperacion(antes, c.op);
          fc.pre(r.ok);
          const filtros = filtrosDe(r.estado, azar);
          expect(calcular(r.estado, filtros, rango)).toEqual(
            calcular(anularEInsertar(antes, c.op.movementId, c.op.cambios), filtros, rango),
          );
          aceptadas += 1;
        },
      ),
      CORRIDAS,
    );
    console.log(`[c20] P-7 numRuns=${CORRIDAS.numRuns} ediciones aceptadas=${aceptadas}`);
    expect(aceptadas, "P-7 casi nunca aceptó una edición").toBeGreaterThan(CORRIDAS.numRuns / 10);
  });
});

describe("RN-18 [c21] P-8 y P-10, parte de Estadísticas", () => {
  it("P-8: agregar una transferencia aceptada no cambia income ni expenses (ni nada por categoría)", () => {
    let aceptadas = 0;
    fc.assert(
      fc.property(
        prefijoArb,
        creacionArb("transferencia"),
        filtrosArb,
        rangoArb,
        (prefijo, o, azar, rango) => {
          const antes = prefijoDe(prefijo);
          const c = concretar(antes, o);
          fc.pre(c !== null);
          if (c === null) return;
          const r = aplicarOperacion(antes, c.op);
          fc.pre(r.ok && r.estado.movimientos.length === antes.movimientos.length + 1);
          const filtros = filtrosDe(r.estado, azar);
          expect(calcular(r.estado, filtros, rango)).toEqual(calcular(antes, filtros, rango));
          aceptadas += 1;
        },
      ),
      CORRIDAS,
    );
    console.log(`[c20] P-8 numRuns=${CORRIDAS.numRuns} transferencias aceptadas=${aceptadas}`);
    expect(aceptadas, "P-8 casi nunca aceptó una transferencia").toBeGreaterThan(
      CORRIDAS.numRuns / 10,
    );
  });

  it("P-10: agregar un ajuste no cambia income ni expenses y mueve discrepancy de su periodo exactamente en su monto con signo", () => {
    let conCambio = 0;
    fc.assert(
      fc.property(prefijoArb, creacionArb("ajustar"), (prefijo, o) => {
        const antes = prefijoDe(prefijo);
        const c = concretar(antes, o);
        fc.pre(c !== null && c.op.tipo === "ajustar_saldo");
        if (c === null) return;
        const r = aplicarOperacion(antes, c.op);
        fc.pre(r.ok && r.estado.movimientos.length === antes.movimientos.length + 1);
        const nuevo = r.estado.movimientos[r.estado.movimientos.length - 1]!;
        expect(nuevo.kind).toBe("balance_adjustment");
        const firmado = nuevo.direction === "outflow" ? -nuevo.amountCents : nuevo.amountCents;
        const suyo = { from: nuevo.occurredOn.slice(0, 7), to: nuevo.occurredOn.slice(0, 7) };
        const a = calcular(antes, {}, suyo);
        const d = calcular(r.estado, {}, suyo);
        expect(d.totals.discrepancyCents! - a.totals.discrepancyCents!).toBe(firmado);
        expect(d.totals.incomeCents).toBe(a.totals.incomeCents);
        expect(d.totals.expensesCents).toBe(a.totals.expensesCents);
        // En cualquier otro periodo del rango largo, la discrepancia solo cambia si el rango incluye el suyo.
        const todo = calcular(r.estado, {}, PERIODOS_TODOS).totals.discrepancyCents!;
        expect(todo - calcular(antes, {}, PERIODOS_TODOS).totals.discrepancyCents!).toBe(firmado);
        conCambio += 1;
      }),
      CORRIDAS,
    );
    console.log(`[c20] P-10 numRuns=${CORRIDAS.numRuns} ajustes que escriben=${conCambio}`);
    expect(conCambio, "P-10 casi nunca vio un ajuste que escribe").toBeGreaterThan(
      CORRIDAS.numRuns / 10,
    );
  });
});
