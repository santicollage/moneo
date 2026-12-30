// F6-04a · Ver el Plan: la lógica pura de la pantalla (casos 4, 7 a 17, 21, 23 a 25 y 30 a 32).
import { describe, expect, it } from "vitest";
import type { SalidaEstadoCategoria, SalidaPlan } from "@/contracts/plan";
import { claves } from "./claves";
import {
  barraDe,
  buscarCategoria,
  enlaceRegistrarGasto,
  enlaceVerMovimientos,
  gruposConCategorias,
  leerMes,
  mesVecino,
  primerosPasos,
  puedeRegistrar,
  resumenDelPlan,
  textoDeFila,
} from "./plan";

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const plano = (t: string) => t.replaceAll("\u00a0", " ");

type Categoria = SalidaPlan["groups"][number]["categories"][number];
function categoria(
  n: number,
  status: SalidaEstadoCategoria = "normal",
  parcial: Partial<Categoria> = {},
): Categoria {
  return {
    id: id(n),
    name: `Cat ${n}`,
    archived: false,
    carryover: "0.00",
    allocated: "100000.00",
    spent: "10000.00",
    available: "90000.00",
    funds: "100000.00",
    status,
    allocationVersion: 1,
    ...parcial,
  };
}
const grupo = (
  group: SalidaPlan["groups"][number]["group"],
  categories: Categoria[],
): SalidaPlan["groups"][number] => ({
  group,
  allocated: "0.00",
  spent: "0.00",
  available: "0.00",
  categories,
});
function plan(parcial: Partial<SalidaPlan> = {}): SalidaPlan {
  return {
    period: "2026-12",
    today: "2026-12-29",
    isCurrent: true,
    unassigned: "0.00",
    overspentCount: 0,
    consistency: null,
    setup: null,
    groups: [],
    ...parcial,
  };
}
const descuadre = (difference: string) => ({
  totalBalance: "100.00",
  unassignedPlusAvailable: "100.00",
  difference,
});

describe("c4 mesVecino", () => {
  const HOY = "2026-12-29";
  it("c4 no hay mes siguiente al actual", () => {
    expect(mesVecino("2026-12", HOY, 1)).toBeNull();
  });
  it("c4 no hay mes anterior a 2000-01", () => {
    expect(mesVecino("2000-01", HOY, -1)).toBeNull();
    expect(mesVecino("2000-02", HOY, -1)).toBe("2000-01");
  });
  it("c4 desde un mes pasado llega al siguiente sin pasar del actual, y cruza el año", () => {
    expect(mesVecino("2026-11", HOY, 1)).toBe("2026-12");
    expect(mesVecino("2025-12", HOY, 1)).toBe("2026-01");
    expect(mesVecino("2026-01", HOY, -1)).toBe("2025-12");
  });
});

describe("c2 ?mes= es la única fuente del mes elegido", () => {
  const leer = (q: string) => leerMes(new URLSearchParams(q));
  it("c2 un mes válido se usa; lo que no vale o se repite, no", () => {
    expect(leer("mes=2026-11")).toBe("2026-11");
    for (const q of ["", "mes=2026-13", "mes=hola", "mes=2026-11&mes=2026-10"]) {
      expect(leer(q), q).toBeNull();
    }
  });
});

describe("c7 a c9 la franja", () => {
  it("c7 con dinero sin asignar", () => {
    const { franja } = resumenDelPlan(plan({ unassigned: "1250000.00" }));
    expect(franja.tipo).toBe("sin_asignar");
    expect(plano(franja.texto)).toBe("$ 1.250.000 sin asignar · Asígnalos a una categoría");
  });
  it("c8 en cero: «✓ Todo asignado»", () => {
    expect(resumenDelPlan(plan()).franja).toEqual({ tipo: "todo", texto: "✓ Todo asignado" });
  });
  it("c9 en negativo: cuánto se asignó de más, sin signo, también en un mes pasado", () => {
    for (const isCurrent of [true, false]) {
      const { franja } = resumenDelPlan(plan({ unassigned: "-30000.00", isCurrent }));
      expect(franja.tipo).toBe("negativo");
      expect(plano(franja.texto)).toBe("⊘ Asignaste $ 30.000 más de lo que tienes");
    }
  });
});

describe("c10 y c11 sobregiros", () => {
  const groups = [
    grupo("needs", [categoria(1, "overspent"), categoria(2)]),
    grupo("wants", [categoria(3, "overspent")]),
  ];
  it("c10 lleva id y nombre de cada una, en el orden de E-41", () => {
    expect(resumenDelPlan(plan({ overspentCount: 2, groups })).sobregiros).toEqual([
      { id: id(1), nombre: "Cat 1" },
      { id: id(3), nombre: "Cat 3" },
    ]);
  });
  it("c11 sin sobregiros, vacío", () => {
    expect(resumenDelPlan(plan({ groups: [grupo("needs", [categoria(2)])] })).sobregiros).toEqual(
      [],
    );
  });
});

describe("c12 a c14 descuadre", () => {
  it("c12 en el mes actual y con diferencia", () => {
    const r = resumenDelPlan(plan({ consistency: descuadre("5000.00") }));
    expect(plano(r.descuadre ?? "")).toBe(
      "⊘ Las cuentas y el plan no cuadran por $ 5.000. Es un error de Moneo, no tuyo. Repórtalo.",
    );
  });
  it("c13 sin diferencia o sin consistency no sale", () => {
    expect(resumenDelPlan(plan({ consistency: descuadre("0.00") })).descuadre).toBeNull();
    expect(resumenDelPlan(plan({ consistency: null })).descuadre).toBeNull();
  });
  it("c14 en un mes pasado no sale aunque venga con diferencia", () => {
    const pasado = plan({ isCurrent: false, consistency: descuadre("5000.00") });
    expect(resumenDelPlan(pasado).descuadre).toBeNull();
  });
});

describe("c15 y c16 grupos", () => {
  it("c15 c16 en el orden de E-41, sin los vacíos y sin reordenar las filas", () => {
    const p = plan({
      groups: [
        grupo("needs", [categoria(2), categoria(1)]),
        grupo("wants", []),
        grupo("savings", [categoria(3)]),
        grupo("investment", []),
      ],
    });
    expect(gruposConCategorias(p).map((g) => [g.group, g.categories.map((c) => c.id)])).toEqual([
      ["needs", [id(2), id(1)]],
      ["savings", [id(3)]],
    ]);
  });
});

describe("c17 texto y barra de la fila", () => {
  it.each([
    ["normal", "90000.00", "quedan $ 90.000"],
    ["threshold", "12000.00", "⚠ Queda $ 12.000"],
    ["fully_spent", "0.00", "✓ Usado completo"],
    ["overspent", "-30000.00", "⊘ Sobregiro −$ 30.000"],
    ["no_funds", "0.00", "Sin fondos este mes"],
  ] as const)("c17 %s con %s disponible", (status, available, esperado) => {
    expect(plano(textoDeFila(categoria(1, status, { available })))).toBe(esperado);
  });

  const barra = (status: SalidaEstadoCategoria, spent: string, funds: string) =>
    barraDe(categoria(1, status, { spent, funds }));
  it("c17 normal y umbral: gastado sobre fondos", () => {
    expect(barra("normal", "25000.00", "100000.00")).toEqual({ porcentaje: 25, tono: "normal" });
    expect(barra("threshold", "90000.00", "100000.00")).toEqual({ porcentaje: 90, tono: "umbral" });
  });
  it("c17 usado completo y sobregiro: llena", () => {
    expect(barra("fully_spent", "100.00", "100.00")).toEqual({ porcentaje: 100, tono: "completa" });
    expect(barra("overspent", "10.00", "0.00")).toEqual({ porcentaje: 100, tono: "sobregiro" });
  });
  it("c17 sin fondos no hay barra, aunque el disponible sea cero", () => {
    expect(barraDe(categoria(1, "no_funds", { spent: "0.00", funds: "0.00" }))).toBeNull();
  });
  it("c17 con más reembolsos que gastos la barra queda vacía", () => {
    expect(barra("normal", "-10.00", "100.00")).toEqual({ porcentaje: 0, tono: "normal" });
  });
});

describe("c20 a c25 la hoja", () => {
  const p = plan({ groups: [grupo("wants", [categoria(1)])] });
  it("c20 encuentra la categoría y su grupo; una que no está no abre nada", () => {
    expect(buscarCategoria(p, id(1))).toEqual({ group: "wants", categoria: categoria(1) });
    expect(buscarCategoria(p, id(9))).toBeNull();
    expect(buscarCategoria(p, null)).toBeNull();
  });
  it("c21 c23 c24 «Registrar gasto» solo en el mes actual y sin archivar", () => {
    expect(puedeRegistrar(p, categoria(1))).toBe(true);
    expect(puedeRegistrar(plan({ isCurrent: false }), categoria(1))).toBe(false);
    expect(puedeRegistrar(p, categoria(1, "normal", { archived: true }))).toBe(false);
  });
  it("c22 c25 los destinos", () => {
    expect(enlaceRegistrarGasto(id(1))).toBe(`/movimiento/nuevo?tipo=gasto&categoria=${id(1)}`);
    expect(enlaceVerMovimientos("2026-11", id(1))).toBe(
      `/cuentas/movimientos?mes=2026-11&categoria=${id(1)}`,
    );
  });
});

describe("c30 a c32 primeros pasos", () => {
  const nada = { members: 1, accounts: 0, categories: 0, hasIncome: false, hasAllocations: false };
  it("c30 c32 los cinco, sin hacer; «Asignar el ingreso» lleva la nota", () => {
    expect(primerosPasos(nada)).toEqual([
      { nombre: "Invitar a tu pareja", hecho: false, nota: null },
      { nombre: "Crear las cuentas", hecho: false, nota: null },
      { nombre: "Revisar categorías", hecho: false, nota: null },
      { nombre: "Registrar el ingreso del mes", hecho: false, nota: null },
      { nombre: "Asignar el ingreso", hecho: false, nota: "después del ingreso" },
    ]);
  });
  it.each([
    [{ members: 2 }, 0],
    [{ accounts: 1 }, 1],
    [{ categories: 1 }, 2],
    [{ hasIncome: true }, 3],
    [{ hasAllocations: true }, 4],
  ])("c30 %o marca solo su paso", (cambio, indice) => {
    const marcas = primerosPasos({ ...nada, ...cambio })?.map((x) => x.hecho);
    expect(marcas).toEqual([0, 1, 2, 3, 4].map((i) => i === indice));
  });
  const todo = { members: 2, accounts: 1, categories: 1, hasIncome: true, hasAllocations: true };
  it.each([1, 2])("c30 con los cuatro obligatorios y %i miembro(s), la lista no aparece", (m) => {
    expect(primerosPasos({ ...todo, members: m })).toBeNull();
  });
  it.each([
    [{ accounts: 0 }, 1],
    [{ categories: 0 }, 2],
    [{ hasIncome: false }, 3],
    [{ hasAllocations: false }, 4],
  ])("c30 si solo falta %o salen los cinco, con pareja y sin ella", (falta, indice) => {
    for (const members of [1, 2]) {
      const marcas = primerosPasos({ ...todo, ...falta, members })?.map((x) => x.hecho);
      expect(marcas).toEqual([0, 1, 2, 3, 4].map((i) => (i === 0 ? members === 2 : i !== indice)));
    }
  });
  it("c31 sin setup no hay lista", () => {
    expect(primerosPasos(null)).toBeNull();
  });
  it("c32 ya asignado: sin nota", () => {
    expect(primerosPasos({ ...nada, hasAllocations: true })?.[4]?.nota).toBeNull();
  });
});

describe("la caché del plan", () => {
  it("cada espacio y cada mes tienen su clave, y empieza por el espacio", () => {
    expect(claves.plan("e1", "2026-12")).toEqual(["e1", "plan", "2026-12"]);
    expect(claves.plan("e1", "2026-11")).not.toEqual(claves.plan("e1", "2026-12"));
  });
});
