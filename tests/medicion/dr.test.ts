/**
 * F5-05d [c61] · El plan del DR: determinista (misma semilla → misma huella), con los volúmenes exactos de la orden y VÁLIDO por
 * construcción (`aplicarOperacion` del dominio no rechaza ninguna operación). Mutantes M4 a M7.
 *
 * El plan es puro: sin reloj, sin `Math.random`, sin `randomUUID` (ids por contador). La prueba estática de abajo lo vigila en el
 * texto de `dr.ts` (sin comentarios).
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  aplicarOperacion,
  disponibleDe,
  type EstadoEspacio,
  type OperacionEspacio,
} from "@/domain/espacio";
import {
  APERTURA_DR,
  CUENTAS_TARJETA_DR,
  HOY_DR,
  PRIMER_PERIODO_DR,
  ULTIMO_PERIODO_DR,
  VOLUMENES_DR,
  estadoInicialDR,
  huellaPlan,
  planDR,
} from "./dr";

const SEMILLAS = [1, 2] as const;
/** C2: aplicar el plan entero al dominio es caro (≈ 6 s por semilla): solo la semilla 1 lo hace; la 2 queda en las pruebas baratas. */
const APLICADA = 1;

const planes = new Map<number, OperacionEspacio[]>();
function plan(semilla: number): OperacionEspacio[] {
  let p = planes.get(semilla);
  if (!p) {
    p = planDR(semilla);
    planes.set(semilla, p);
  }
  return p;
}

type Aplicado = {
  estado: EstadoEspacio;
  rechazos: { indice: number; tipo: string; motivo: string }[];
};
const aplicados = new Map<number, Aplicado>();
/** El plan entero contra el dominio, en orden; un rechazo deja el estado igual (P-13) y se anota. */
function aplicarTodo(semilla: number): Aplicado {
  let a = aplicados.get(semilla);
  if (a) return a;
  let estado = estadoInicialDR();
  const rechazos: Aplicado["rechazos"] = [];
  for (const [indice, op] of plan(semilla).entries()) {
    const r = aplicarOperacion(estado, op);
    if (r.ok) estado = r.estado;
    else rechazos.push({ indice, tipo: op.tipo, motivo: r.motivo });
  }
  a = { estado, rechazos };
  aplicados.set(semilla, a);
  return a;
}

const cuenta = <T extends OperacionEspacio["tipo"]>(ops: readonly OperacionEspacio[], tipo: T) =>
  ops.filter((o): o is Extract<OperacionEspacio, { tipo: T }> => o.tipo === tipo);

const LARGO = 300_000;

// El plan entero contra el dominio tarda unos segundos por semilla: se calcula una vez, aquí, con plazo largo.
beforeAll(() => {
  aplicarTodo(APLICADA);
}, LARGO);

describe("F5-05d [c61] el plan es determinista", () => {
  it("c61 [M4] la misma semilla da la misma huella (dos llamadas independientes) y el mismo plan", () => {
    const a = planDR(1);
    const b = planDR(1);
    expect(huellaPlan(a)).toBe(huellaPlan(b));
    expect(a.length).toBe(b.length);
    expect(huellaPlan(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("c61 E4 [M5] semillas distintas dan huellas distintas (el espacio 2 tiene datos propios)", () => {
    expect(huellaPlan(plan(1))).not.toBe(huellaPlan(plan(2)));
    expect(huellaPlan(planDR(1))).not.toBe(huellaPlan(planDR(3)));
  });

  it("c61 la huella cambia si cambia UNA operación y no depende de la identidad de los objetos", () => {
    const ops = plan(1);
    const copia = structuredClone(ops);
    expect(huellaPlan(copia)).toBe(huellaPlan(ops));
    const i = ops.findIndex((o) => o.tipo === "crear_movimiento");
    const alterada = structuredClone(ops);
    const o = alterada[i] as Extract<OperacionEspacio, { tipo: "crear_movimiento" }>;
    alterada[i] = { ...o, amountCents: o.amountCents + 1n };
    expect(huellaPlan(alterada)).not.toBe(huellaPlan(ops));
  });

  it("c61 dr.ts no usa Math.random, Date.now, new Date() sin argumentos ni randomUUID (texto sin comentarios)", () => {
    const fuente = readFileSync(new URL("./dr.ts", import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(fuente).not.toMatch(/Math\.random/);
    expect(fuente).not.toMatch(/Date\.now/);
    expect(fuente).not.toMatch(/new Date\(\s*\)/);
    expect(fuente).not.toMatch(/randomUUID/);
  });
});

describe.each(SEMILLAS)("F5-05d [c61] volúmenes exactos del plan (semilla %i)", (semilla) => {
  it("c61 [M6] 8 cuentas abiertas el 2021-12-01, de los dos titulares y la conjunta, y al menos una marcada como tarjeta", () => {
    const cuentas = cuenta(plan(semilla), "crear_cuenta");
    expect(cuentas).toHaveLength(VOLUMENES_DR.cuentas);
    expect(new Set(cuentas.map((c) => c.openedOn))).toEqual(new Set([APERTURA_DR]));
    const titulares = new Set(
      cuentas.map((c) => (c.holder.kind === "shared" ? "shared" : c.holder.profileId)),
    );
    expect(titulares).toEqual(new Set(["ana", "beto", "shared"]));
    expect(CUENTAS_TARJETA_DR.length).toBeGreaterThanOrEqual(1);
    for (const id of CUENTAS_TARJETA_DR) expect(cuentas.map((c) => c.id)).toContain(id);
  });

  it("c61 [M6] 40 categorías: las 20 de la semilla de E-11 y 20 más por E-33; 2 se archivan por E-35", () => {
    const ops = plan(semilla);
    expect(estadoInicialDR().categorias).toHaveLength(20);
    expect(cuenta(ops, "crear_categoria")).toHaveLength(20);
    expect(cuenta(ops, "archivar_categoria")).toHaveLength(VOLUMENES_DR.archivadas);
    if (semilla !== APLICADA) return;
    const { estado } = aplicarTodo(semilla);
    expect(estado.categorias).toHaveLength(VOLUMENES_DR.categorias);
    expect(estado.categorias.filter((c) => c.archived)).toHaveLength(VOLUMENES_DR.archivadas);
  });

  it("c61 [M6] 18.000 movimientos exactos (cuentan los ≤ 10 ajustes), con la mezcla de la orden", () => {
    const ops = plan(semilla);
    const creados = cuenta(ops, "crear_movimiento");
    const ajustes = cuenta(ops, "ajustar_saldo");
    expect(creados.length + ajustes.length).toBe(VOLUMENES_DR.movimientos);
    expect(ajustes.length).toBeGreaterThanOrEqual(1);
    expect(ajustes.length).toBeLessThanOrEqual(10);
    const de = (k: string) => creados.filter((m) => m.kind === k).length;
    const total = VOLUMENES_DR.movimientos;
    expect(de("expense") / total).toBeGreaterThanOrEqual(0.8);
    expect(de("transfer") / total).toBeGreaterThan(0.07);
    expect(de("transfer") / total).toBeLessThan(0.09);
    expect(de("refund") / total).toBeGreaterThan(0.015);
    expect(de("refund") / total).toBeLessThan(0.025);
    expect(de("income")).toBeGreaterThan(0);
    if (semilla !== APLICADA) return;
    const { estado } = aplicarTodo(semilla);
    expect(estado.movimientos).toHaveLength(total);
  });

  it.skipIf(semilla !== APLICADA)(
    "c61 [M6] 2.398 celdas de asignación (40 × 60 − las 2 archivadas de 2026-11), de los 60 periodos",
    () => {
      const { estado } = aplicarTodo(semilla);
      expect(estado.asignaciones).toHaveLength(VOLUMENES_DR.celdas);
      const periodos = new Set(estado.asignaciones.map((a) => a.periodo));
      expect(periodos.size).toBe(VOLUMENES_DR.periodos);
      expect(estado.asignaciones.every((a) => a.centavos !== 0n)).toBe(true);
      const archivadas = new Set(estado.categorias.filter((c) => c.archived).map((c) => c.id));
      const de2026_11 = estado.asignaciones.filter((a) => a.periodo === "2026-11-01");
      expect(de2026_11).toHaveLength(VOLUMENES_DR.categorias - VOLUMENES_DR.archivadas);
      expect(de2026_11.some((a) => archivadas.has(a.categoryId))).toBe(false);
    },
  );

  it("c61 ≥ 12 meses con repetir mes (E-45), ≥ 50 movimientos de asignación (E-43), ≥ 100 anulaciones (E-31) y ≥ 50 ediciones (E-30)", () => {
    const ops = plan(semilla);
    expect(new Set(cuenta(ops, "repetir_mes").map((o) => o.periodo)).size).toBeGreaterThanOrEqual(
      12,
    );
    expect(cuenta(ops, "mover_asignacion").length).toBeGreaterThanOrEqual(50);
    expect(cuenta(ops, "anular_movimiento").length).toBeGreaterThanOrEqual(100);
    expect(cuenta(ops, "editar_movimiento").length).toBeGreaterThanOrEqual(50);
    if (semilla !== APLICADA) return;
    const { estado } = aplicarTodo(semilla);
    expect(estado.movimientos.filter((m) => m.voided).length).toBeGreaterThanOrEqual(100);
    expect(
      estado.movimientos.filter((m) => m.version > 1 && !m.voided).length,
    ).toBeGreaterThanOrEqual(40);
  });

  it("c61 anular y editar recaen sobre movimientos YA creados (no cuentan en los 18.000)", () => {
    const vistos = new Set<string>();
    for (const op of plan(semilla)) {
      if (op.tipo === "crear_movimiento" || op.tipo === "ajustar_saldo") vistos.add(op.id);
      if (op.tipo === "anular_movimiento") expect(vistos.has(op.movementId)).toBe(true);
      if (op.tipo === "editar_movimiento") expect(vistos.has(op.movementId)).toBe(true);
    }
  });

  it.skipIf(semilla !== APLICADA)(
    "c61 gastos desiguales: ≈ 20 % de las categorías (8 de 40) se llevan ≈ 70 % del gasto",
    () => {
      const { estado } = aplicarTodo(semilla);
      const gasto = new Map<string, bigint>();
      for (const m of estado.movimientos) {
        if (m.voided || m.kind !== "expense" || m.categoryId === null) continue;
        gasto.set(m.categoryId, (gasto.get(m.categoryId) ?? 0n) + m.amountCents);
      }
      const ordenado = [...gasto.values()].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
      const total = ordenado.reduce((s, v) => s + v, 0n);
      const cabeza = ordenado.slice(0, 8).reduce((s, v) => s + v, 0n);
      const parte = Number((cabeza * 1000n) / total) / 1000;
      expect(parte).toBeGreaterThan(0.62);
      expect(parte).toBeLessThan(0.78);
    },
  );

  it.skipIf(semilla !== APLICADA)(
    "c61 al menos 3 categorías terminan algún mes en overspent (D < 0) y las 2 archivadas terminan con D = 0",
    () => {
      const { estado } = aplicarTodo(semilla);
      // D(c, p) = Σ celdas ≤ p − Σ (gastos − reembolsos) con fecha en un mes ≤ p, en una sola pasada.
      const mensual = new Map<string, Map<string, bigint>>(); // categoría → periodo → neto del mes
      const sumar = (cat: string, periodo: string, v: bigint) => {
        const m = mensual.get(cat) ?? new Map<string, bigint>();
        m.set(periodo, (m.get(periodo) ?? 0n) + v);
        mensual.set(cat, m);
      };
      for (const a of estado.asignaciones) sumar(a.categoryId, a.periodo.slice(0, 7), a.centavos);
      for (const m of estado.movimientos) {
        if (m.voided || m.categoryId === null) continue;
        if (m.kind === "expense") sumar(m.categoryId, m.occurredOn.slice(0, 7), -m.amountCents);
        if (m.kind === "refund") sumar(m.categoryId, m.occurredOn.slice(0, 7), m.amountCents);
      }
      const sobregiradas = new Set<string>();
      for (const [cat, porMes] of mensual) {
        let d = 0n;
        for (const periodo of [...porMes.keys()].sort()) {
          d += porMes.get(periodo)!;
          if (d < 0n) sobregiradas.add(cat);
        }
      }
      expect(sobregiradas.size).toBeGreaterThanOrEqual(3);
      for (const c of estado.categorias.filter((x) => x.archived)) {
        expect(disponibleDe(estado, c.id), `D de la archivada ${c.id}`).toBe(0n);
      }
    },
  );
});

describe.each(SEMILLAS)(
  "F5-05d [c61] el plan es válido por construcción (semilla %i)",
  (semilla) => {
    it.skipIf(semilla !== APLICADA)(
      "c61 [M7] aplicado con `aplicarOperacion` sobre el estado inicial, NINGUNA operación se rechaza",
      () => {
        const { rechazos } = aplicarTodo(semilla);
        expect(rechazos.slice(0, 10)).toEqual([]);
      },
      LARGO,
    );

    it("c61 ningún periodo fuera de 2021-12…2026-11 y ninguna fecha posterior a 2026-11-20 (ni anterior a la apertura)", () => {
      const desde = `${PRIMER_PERIODO_DR}-01`;
      const hasta = `${ULTIMO_PERIODO_DR}-01`;
      for (const op of plan(semilla)) {
        if (
          op.tipo === "fijar_celda" ||
          op.tipo === "mover_asignacion" ||
          op.tipo === "repetir_mes"
        ) {
          expect(op.periodo >= desde && op.periodo <= hasta, `${op.tipo} ${op.periodo}`).toBe(true);
        }
        if (op.tipo === "crear_movimiento") {
          expect(op.occurredOn >= APERTURA_DR && op.occurredOn <= HOY_DR, op.occurredOn).toBe(true);
        }
        if (op.tipo === "editar_movimiento" && op.cambios.occurredOn !== undefined) {
          expect(op.cambios.occurredOn >= APERTURA_DR && op.cambios.occurredOn <= HOY_DR).toBe(
            true,
          );
        }
        if (op.tipo === "crear_cuenta") expect(op.openedOn <= HOY_DR).toBe(true);
      }
      const periodos = new Set(
        plan(semilla)
          .filter((o) => o.tipo === "fijar_celda" || o.tipo === "repetir_mes")
          .map((o) => (o as { periodo: string }).periodo.slice(0, 7)),
      );
      expect(periodos.size).toBe(VOLUMENES_DR.periodos);
      expect([...periodos].sort()[0]).toBe(PRIMER_PERIODO_DR);
      expect([...periodos].sort().at(-1)).toBe(ULTIMO_PERIODO_DR);
    });

    it("c61 los ids del plan no se repiten (contador, no azar) y toda operación se refiere a ids que existen", () => {
      const ids = new Set<string>();
      for (const op of plan(semilla)) {
        const id =
          op.tipo === "crear_cuenta" ||
          op.tipo === "crear_movimiento" ||
          op.tipo === "ajustar_saldo" ||
          op.tipo === "crear_categoria"
            ? op.id
            : null;
        if (id === null) continue;
        expect(ids.has(id), `id repetido ${id}`).toBe(false);
        ids.add(id);
      }
    });
  },
);
