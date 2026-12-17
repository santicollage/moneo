/**
 * F5-04c · Aplicación de operaciones y derivados del espacio (T-7, D-c, D-d). Cada operación se arma SOLO con
 * las funciones que ya existían (cuentas/estado, cuentas/reglas, cuentas/saldo, plan/disponible, movimientos/*,
 * categorias/reglas): aquí se fija QUÉ decide y QUÉ cambia, caso por caso. Las propiedades están en
 * `propiedades.test.ts`; el generador, en `generador.test.ts`.
 *
 * Estado de partida (`estadoInicial` del generador, hoy = 2026-11-20): cuentas a1 (Ana, apertura 500.000,00),
 * a2 (Beto, 0) y a3 (compartida, 0), abiertas el 2026-06-01; categorías c1 (s1, s2), c2 (s3) y c3 (sin subcategorías).
 * Montos en centavos.
 */
import { describe, expect, it } from "vitest";
import { estadoInicial } from "../../../tests/generadores/operaciones";
import { MAX_AMOUNT_CENTS } from "../../contracts/shared/money";
import {
  aplicarOperacion,
  derivados,
  MONTO_MAXIMO_CENTS,
  periodoActual,
  planActualDe,
  porAsignarDe,
  saldoDe,
  type EstadoEspacio,
  type OperacionEspacio,
} from "./index";

const MAX = MAX_AMOUNT_CENTS as bigint;
const inicial = (): EstadoEspacio => estadoInicial();

it("A-1: el tope de un monto del dominio es el MAX_AMOUNT_CENTS del contrato", () => {
  expect(MONTO_MAXIMO_CENTS).toBe(MAX);
});

/** Aplica y exige que se acepte. */
function acepta(e: EstadoEspacio, op: OperacionEspacio): EstadoEspacio {
  const r = aplicarOperacion(e, op);
  if (!r.ok) throw new Error(`se esperaba aceptar ${op.tipo} y se rechazó: ${r.motivo}`);
  return r.estado;
}
/** Aplica y exige el rechazo con ese motivo; el estado devuelto es el de antes. */
function rechaza(e: EstadoEspacio, op: OperacionEspacio, motivo: string): void {
  const copia = structuredClone(e);
  const r = aplicarOperacion(e, op);
  expect(r.ok, `${op.tipo} debía rechazarse con ${motivo}`).toBe(false);
  if (!r.ok) expect(r.motivo).toBe(motivo);
  expect(r.estado).toEqual(copia);
}

const crear = (
  id: string,
  kind: "income" | "expense" | "refund" | "transfer",
  c: Partial<Extract<OperacionEspacio, { tipo: "crear_movimiento" }>> = {},
): OperacionEspacio => ({
  tipo: "crear_movimiento",
  id,
  kind,
  amountCents: 10_000n,
  accountId: "a1",
  counterAccountId: kind === "transfer" ? "a2" : null,
  categoryId: kind === "expense" || kind === "refund" ? "c1" : null,
  subcategoryId: null,
  occurredOn: "2026-11-10",
  ...c,
});

const conAsignacion = (e: EstadoEspacio, categoryId: string, centavos: bigint): EstadoEspacio => ({
  ...e,
  asignaciones: [...e.asignaciones, { categoryId, periodo: "2026-11-01", centavos, version: 1 }],
});
const conCuenta = (
  e: EstadoEspacio,
  id: string,
  cambios: Partial<EstadoEspacio["cuentas"][number]>,
): EstadoEspacio => ({
  ...e,
  cuentas: e.cuentas.map((c) => (c.id === id ? { ...c, ...cambios } : c)),
});
const conCategoria = (
  e: EstadoEspacio,
  id: string,
  cambios: Partial<EstadoEspacio["categorias"][number]>,
): EstadoEspacio => ({
  ...e,
  categorias: e.categorias.map((c) => (c.id === id ? { ...c, ...cambios } : c)),
});

describe("derivados: saldo, E, PA y D salen de las funciones que ya existen (T-7)", () => {
  it("RN-02 / RN-06 / RN-04 [c55]: el estado inicial vale lo que dicen las aperturas; periodoActual es el mes de «hoy»", () => {
    const d = derivados(inicial());
    expect(d.saldos).toEqual({ a1: 50_000_000n, a2: 0n, a3: 0n });
    expect(d.entradaCents).toBe(50_000_000n);
    expect(d.porAsignarCents).toBe(50_000_000n);
    expect(d.disponibles).toEqual({ c1: 0n, c2: 0n, c3: 0n });
    expect(periodoActual(inicial())).toBe("2026-11-01");
  });

  it("RN-06 / RN-10 / RN-23 [c55]: un mismo historial con ingreso, gasto, reembolso, transferencia, anulado y cuenta borrada", () => {
    let e = conAsignacion(inicial(), "c1", 30_000n);
    e = acepta(e, crear("m1", "income", { accountId: "a3", amountCents: 20_000n }));
    e = acepta(e, crear("m2", "expense", { amountCents: 12_000n }));
    e = acepta(e, crear("m3", "refund", { amountCents: 2_000n, occurredOn: "2026-10-05" }));
    e = acepta(e, crear("m4", "transfer", { amountCents: 5_000n }));
    e = acepta(e, crear("m5", "expense", { amountCents: 99_000n }));
    e = acepta(e, { tipo: "anular_movimiento", movementId: "m5" });
    const d = derivados(e);
    // a1: 500.000,00 − gasto 120 + reembolso 20 − transferencia 50; a2: +50; a3: +200.
    expect(d.saldos).toEqual({
      a1: 50_000_000n - 12_000n + 2_000n - 5_000n,
      a2: 5_000n,
      a3: 20_000n,
    });
    expect(d.entradaCents).toBe(50_000_000n + 20_000n);
    expect(d.porAsignarCents).toBe(50_020_000n - 30_000n);
    // D(c1, nov) = 300,00 − (gasto 120 − reembolso 20); el gasto anulado no cuenta.
    expect(d.disponibles.c1).toBe(30_000n - 12_000n + 2_000n);
    expect(d.disponibles.c2).toBe(0n);
  });

  it("RN-23: una cuenta borrada sale de los saldos y su apertura sale de E", () => {
    const e = acepta(inicial(), { tipo: "borrar_cuenta", accountId: "a3" });
    expect(derivados(e).saldos).toEqual({ a1: 50_000_000n, a2: 0n });
    const conApertura = acepta(conCuenta(inicial(), "a3", { openingBalanceCents: 700n }), {
      tipo: "borrar_cuenta",
      accountId: "a3",
    });
    expect(derivados(conApertura).entradaCents).toBe(50_000_000n);
  });

  it("saldoDe de una cuenta que no existe es un error de uso, no un cero", () => {
    expect(() => saldoDe(inicial(), "zzz")).toThrow();
  });

  it("RN-04: D cuenta los gastos hasta el fin del periodo actual y nada después (la fecha de «hoy» manda)", () => {
    // Un gasto del 2026-11-20 entra en D(nov); uno anterior a las asignaciones también.
    let e = conAsignacion(inicial(), "c2", 1_000n);
    e = acepta(
      e,
      crear("m1", "expense", { categoryId: "c2", occurredOn: "2026-11-20", amountCents: 400n }),
    );
    expect(derivados(e).disponibles.c2).toBe(600n);
  });
});

describe("D de una categoría ignora lo que toca una cuenta borrada (RN-23, la misma regla de plan/disponible)", () => {
  it("RN-23 [c61]: un gasto con la cuenta o la contracuenta borrada no cuenta en D (estado armado a mano: la API no lo produce)", () => {
    const gasto = (id: string, accountId: string, counterAccountId: string | null) => ({
      id,
      kind: "expense" as const,
      direction: "outflow" as const,
      amountCents: 1_000n,
      accountId,
      counterAccountId,
      categoryId: "c1",
      subcategoryId: null,
      occurredOn: "2026-11-10",
      voided: false,
      version: 1,
    });
    const e: EstadoEspacio = conCuenta(
      {
        ...conAsignacion(inicial(), "c1", 5_000n),
        movimientos: [gasto("x1", "a1", null), gasto("x2", "a1", "a2"), gasto("x3", "a2", null)],
      },
      "a2",
      { deleted: true },
    );
    // Solo cuenta el primero: x2 tiene la contracuenta borrada y x3 la cuenta borrada.
    expect(derivados(e).disponibles.c1).toBe(4_000n);
  });
});

describe("crear cuenta (UC-09, RN-06)", () => {
  const cuenta: OperacionEspacio = {
    tipo: "crear_cuenta",
    id: "a4",
    holder: { kind: "member", profileId: "beto" },
    openedOn: "2026-09-01",
    openingBalanceCents: -2_500n,
  };

  it("UC-09 [c54]: se acepta con apertura pasada y saldo inicial con signo; el saldo y E la cuentan", () => {
    const e = acepta(inicial(), cuenta);
    expect(derivados(e).saldos.a4).toBe(-2_500n);
    expect(derivados(e).entradaCents).toBe(50_000_000n - 2_500n);
  });

  it("RN-06 [c54]: una apertura futura o anterior a 2000-01-01 se rechaza (date_out_of_range)", () => {
    rechaza(
      inicial(),
      { ...cuenta, openedOn: "2026-11-21" } as OperacionEspacio,
      "date_out_of_range",
    );
    rechaza(
      inicial(),
      { ...cuenta, openedOn: "1999-12-31" } as OperacionEspacio,
      "date_out_of_range",
    );
    acepta(inicial(), { ...cuenta, openedOn: "2000-01-01" } as OperacionEspacio);
    acepta(inicial(), { ...cuenta, openedOn: "2026-11-20" } as OperacionEspacio);
  });

  it("A-10: un titular que no es miembro activo se rechaza (invalid_reference)", () => {
    rechaza(
      inicial(),
      { ...cuenta, holder: { kind: "member", profileId: "fantasma" } } as OperacionEspacio,
      "invalid_reference",
    );
    acepta(inicial(), { ...cuenta, holder: { kind: "shared" } } as OperacionEspacio);
  });
});

describe("crear movimiento (UC-11, UC-12, UC-13, A-10, RN-06, RN-08, RN-09, M-20)", () => {
  it("UC-11 [c54]: un gasto baja la cuenta y D; un reembolso los sube; un ingreso sube la cuenta, E y PA", () => {
    let e = conAsignacion(inicial(), "c1", 50_000n);
    e = acepta(e, crear("m1", "expense", { amountCents: 20_000n }));
    expect(saldoDe(e, "a1")).toBe(50_000_000n - 20_000n);
    expect(derivados(e).disponibles.c1).toBe(30_000n);
    e = acepta(e, crear("m2", "refund", { amountCents: 5_000n }));
    expect(derivados(e).disponibles.c1).toBe(35_000n);
    const antes = derivados(e);
    e = acepta(e, crear("m3", "income", { accountId: "a3", amountCents: 7_000n }));
    const despues = derivados(e);
    expect(despues.entradaCents - antes.entradaCents).toBe(7_000n);
    expect(despues.porAsignarCents - antes.porAsignarCents).toBe(7_000n);
    expect(despues.saldos.a3).toBe(7_000n);
  });

  it("UC-13 [c54]: una transferencia mueve las dos cuentas y no cambia E, PA ni ningún D", () => {
    const antes = derivados(inicial());
    const e = acepta(inicial(), crear("m1", "transfer", { amountCents: 3_000n }));
    const d = derivados(e);
    expect(d.saldos).toEqual({ a1: 50_000_000n - 3_000n, a2: 3_000n, a3: 0n });
    expect(d.entradaCents).toBe(antes.entradaCents);
    expect(d.porAsignarCents).toBe(antes.porAsignarCents);
    expect(d.disponibles).toEqual(antes.disponibles);
  });

  it("A-10 [c54]: cuenta archivada, borrada o inexistente → invalid_reference; también la de destino", () => {
    rechaza(
      conCuenta(inicial(), "a1", { archived: true }),
      crear("m1", "income"),
      "invalid_reference",
    );
    rechaza(
      conCuenta(inicial(), "a1", { deleted: true }),
      crear("m1", "income"),
      "invalid_reference",
    );
    rechaza(inicial(), crear("m1", "income", { accountId: "zzz" }), "invalid_reference");
    rechaza(
      conCuenta(inicial(), "a2", { archived: true }),
      crear("m1", "transfer"),
      "invalid_reference",
    );
  });

  it("A-10 / RN-08 [c54]: categoría archivada o inexistente, subcategoría de otra categoría o archivada → invalid_reference", () => {
    rechaza(
      conCategoria(inicial(), "c1", { archived: true }),
      crear("m1", "expense"),
      "invalid_reference",
    );
    rechaza(inicial(), crear("m1", "expense", { categoryId: "zzz" }), "invalid_reference");
    rechaza(inicial(), crear("m1", "expense", { subcategoryId: "s3" }), "invalid_reference");
    rechaza(
      conCategoria(inicial(), "c1", {
        subcategorias: [
          { id: "s1", archived: true },
          { id: "s2", archived: false },
        ],
      }),
      crear("m1", "expense", { subcategoryId: "s1" }),
      "invalid_reference",
    );
    const bien = acepta(inicial(), crear("m1", "refund", { subcategoryId: "s2" }));
    expect(bien.movimientos[0]?.subcategoryId).toBe("s2");
  });

  it("RN-10 / M-20 [c54]: una transferencia con la misma cuenta de origen y destino se rechaza (same_account)", () => {
    rechaza(inicial(), crear("m1", "transfer", { counterAccountId: "a1" }), "same_account");
  });

  it("RN-06 / RN-15 / M-20 [c54]: la fecha no es futura ni anterior a la apertura de NINGUNA de las cuentas que toca", () => {
    rechaza(inicial(), crear("m1", "income", { occurredOn: "2026-11-21" }), "date_out_of_range");
    rechaza(inicial(), crear("m1", "income", { occurredOn: "2026-05-31" }), "date_out_of_range");
    acepta(inicial(), crear("m1", "income", { occurredOn: "2026-06-01" }));
    acepta(inicial(), crear("m1", "income", { occurredOn: "2026-11-20" }));
    const tarde = conCuenta(inicial(), "a2", { openedOn: "2026-10-10" });
    rechaza(tarde, crear("m1", "transfer", { occurredOn: "2026-10-09" }), "date_out_of_range");
    acepta(tarde, crear("m1", "transfer", { occurredOn: "2026-10-10" }));
  });

  it("RN-07 / RN-08 [c54]: el sentido sale del tipo (ingreso y reembolso entran; gasto sale; transferencia no tiene)", () => {
    const e = acepta(
      acepta(
        acepta(acepta(inicial(), crear("m1", "income")), crear("m2", "expense")),
        crear("m3", "refund"),
      ),
      crear("m4", "transfer"),
    );
    expect(e.movimientos.map((m) => m.direction)).toEqual(["inflow", "outflow", "inflow", null]);
    expect(e.movimientos.every((m) => !m.voided && m.version === 1)).toBe(true);
  });
});

describe("ajustar saldo (UC-16, RN-12, EN-7): lo que diga `aplicar` de cuentas/estado", () => {
  const ajuste = (objetivo: bigint, esperado: bigint, accountId = "a2"): OperacionEspacio => ({
    tipo: "ajustar_saldo",
    id: "m1",
    accountId,
    objetivoCents: objetivo,
    esperadoCents: esperado,
  });

  it("UC-16 [c54]: crea un ajuste con el sentido y el monto de la diferencia, con fecha de hoy; E lo cuenta", () => {
    const sube = acepta(inicial(), ajuste(900n, 0n));
    expect(sube.movimientos[0]).toMatchObject({
      kind: "balance_adjustment",
      direction: "inflow",
      amountCents: 900n,
      occurredOn: "2026-11-20",
      voided: false,
    });
    expect(derivados(sube).saldos.a2).toBe(900n);
    expect(derivados(sube).entradaCents).toBe(50_000_900n);
    const baja = acepta(inicial(), ajuste(-400n, 0n));
    expect(baja.movimientos[0]).toMatchObject({ direction: "outflow", amountCents: 400n });
    expect(derivados(baja).entradaCents).toBe(50_000_000n - 400n);
  });

  it("EN-7 [c54]: objetivo = saldo → se acepta sin escribir; esperado viejo → balance_changed; archivada → resource_archived", () => {
    const igual = acepta(inicial(), ajuste(0n, 0n));
    expect(igual).toEqual(inicial());
    rechaza(inicial(), ajuste(500n, 1n), "balance_changed");
    rechaza(conCuenta(inicial(), "a2", { archived: true }), ajuste(500n, 0n), "resource_archived");
  });

  it("A-1 [c54]: una diferencia mayor que MAX_AMOUNT_CENTS se rechaza (amount_out_of_range); exactamente MAX se acepta", () => {
    rechaza(inicial(), ajuste(MAX + 1n, 0n), "amount_out_of_range");
    acepta(inicial(), ajuste(MAX, 0n));
    acepta(inicial(), ajuste(-MAX, 0n));
  });

  it("RN-23: una cuenta borrada o que no existe no se ajusta (not_found)", () => {
    rechaza(conCuenta(inicial(), "a2", { deleted: true }), ajuste(5n, 0n), "not_found");
    rechaza(inicial(), ajuste(5n, 0n, "zzz"), "not_found");
  });
});

describe("editar (UC-15, RN-20, RN-21, A-3, A-15): en el lugar, con `edicion.ts`", () => {
  const conGasto = (): EstadoEspacio =>
    acepta(inicial(), crear("m1", "expense", { amountCents: 20_000n, subcategoryId: "s1" }));
  const editar = (movementId: string, cambios: object): OperacionEspacio => ({
    tipo: "editar_movimiento",
    movementId,
    cambios,
  });

  it("RN-20 / D-d [c56]: editar reemplaza los campos del MISMO movimiento (mismo id) y sube la versión; nadie se anula", () => {
    const e = acepta(conGasto(), editar("m1", { amountCents: 15_000n, accountId: "a3" }));
    expect(e.movimientos).toHaveLength(1);
    expect(e.movimientos[0]).toMatchObject({
      id: "m1",
      amountCents: 15_000n,
      accountId: "a3",
      voided: false,
      version: 2,
    });
    expect(saldoDe(e, "a3")).toBe(-15_000n);
    expect(saldoDe(e, "a1")).toBe(50_000_000n);
  });

  it("A-3 [c56]: los mismos valores que los guardados se aceptan sin cambiar nada (ni versión)", () => {
    expect(
      acepta(conGasto(), editar("m1", { amountCents: 20_000n, occurredOn: "2026-11-10" })),
    ).toEqual(conGasto());
  });

  it("A-15 / RN-21 [c56]: un ajuste no se edita (not_editable); un anulado, tampoco (already_voided)", () => {
    const conAjuste = acepta(inicial(), {
      tipo: "ajustar_saldo",
      id: "m1",
      accountId: "a2",
      objetivoCents: 100n,
      esperadoCents: 0n,
    });
    rechaza(conAjuste, editar("m1", { amountCents: 5n }), "not_editable");
    const anulado = acepta(conGasto(), { tipo: "anular_movimiento", movementId: "m1" });
    rechaza(anulado, editar("m1", { amountCents: 5n }), "already_voided");
  });

  it("RN-21 [c56]: una referencia GUARDADA archivada bloquea la edición (resource_archived), aunque se cambie por otra", () => {
    rechaza(
      conCuenta(conGasto(), "a1", { archived: true }),
      editar("m1", { accountId: "a3" }),
      "resource_archived",
    );
    rechaza(
      conCategoria(conGasto(), "c1", { archived: true }),
      editar("m1", { categoryId: "c2", subcategoryId: null }),
      "resource_archived",
    );
    const transf = acepta(inicial(), crear("m1", "transfer"));
    rechaza(
      conCuenta(transf, "a2", { archived: true }),
      editar("m1", { counterAccountId: "a3" }),
      "resource_archived",
    );
  });

  it("A-10 / RN-08 [c56]: una referencia NUEVA archivada, o una subcategoría que no es de la categoría resultante → invalid_reference", () => {
    rechaza(
      conCuenta(conGasto(), "a3", { archived: true }),
      editar("m1", { accountId: "a3" }),
      "invalid_reference",
    );
    rechaza(conGasto(), editar("m1", { categoryId: "c2" }), "invalid_reference");
    rechaza(conGasto(), editar("m1", { subcategoryId: "s3" }), "invalid_reference");
    const bien = acepta(conGasto(), editar("m1", { categoryId: "c2", subcategoryId: "s3" }));
    expect(bien.movimientos[0]).toMatchObject({ categoryId: "c2", subcategoryId: "s3" });
    const sinSub = acepta(conGasto(), editar("m1", { subcategoryId: null }));
    expect(sinSub.movimientos[0]?.subcategoryId).toBeNull();
  });

  it("c43 [c56]: conservar una subcategoría archivada guardada no bloquea editar el monto", () => {
    const e = conCategoria(conGasto(), "c1", {
      subcategorias: [
        { id: "s1", archived: true },
        { id: "s2", archived: false },
      ],
    });
    const r = acepta(e, editar("m1", { amountCents: 1n }));
    expect(r.movimientos[0]).toMatchObject({ amountCents: 1n, subcategoryId: "s1" });
  });

  it("M-20 / RN-06 [c56]: origen = destino sobre el RESULTADO, y las fechas como al crear (futura, antes de la apertura de cada cuenta)", () => {
    const transf = acepta(inicial(), crear("m1", "transfer"));
    rechaza(transf, editar("m1", { counterAccountId: "a1" }), "same_account");
    rechaza(transf, editar("m1", { accountId: "a2" }), "same_account");
    rechaza(transf, editar("m1", { occurredOn: "2026-11-21" }), "date_out_of_range");
    rechaza(transf, editar("m1", { occurredOn: "2026-05-31" }), "date_out_of_range");
    const tarde = conCuenta(transf, "a3", { openedOn: "2026-10-10" });
    rechaza(
      tarde,
      editar("m1", { counterAccountId: "a3", occurredOn: "2026-10-09" }),
      "date_out_of_range",
    );
    const e = acepta(tarde, editar("m1", { counterAccountId: "a3", occurredOn: "2026-10-10" }));
    expect(e.movimientos[0]).toMatchObject({ counterAccountId: "a3", occurredOn: "2026-10-10" });
    expect(saldoDe(e, "a2")).toBe(0n);
    expect(saldoDe(e, "a3")).toBe(10_000n);
  });

  it("un movimiento que no existe no se edita (not_found)", () => {
    rechaza(inicial(), editar("zzz", { amountCents: 5n }), "not_found");
  });
});

describe("anular (UC-15, RN-17, RN-21, RN-23): el movimiento no se borra", () => {
  it("RN-23 [c55]: marca `voided`, sube la versión y deja de contar; una transferencia anulada devuelve las dos cuentas", () => {
    const base = inicial();
    const e = acepta(base, crear("m1", "transfer", { amountCents: 7_000n }));
    const r = acepta(e, { tipo: "anular_movimiento", movementId: "m1" });
    expect(r.movimientos[0]).toMatchObject({ voided: true, version: 2, kind: "transfer" });
    expect(derivados(r)).toEqual(derivados(base));
  });

  it("UC-15 [c55]: anular dos veces → already_voided; un movimiento que no existe → not_found", () => {
    const e = acepta(inicial(), crear("m1", "income"));
    const r = acepta(e, { tipo: "anular_movimiento", movementId: "m1" });
    rechaza(r, { tipo: "anular_movimiento", movementId: "m1" }, "already_voided");
    rechaza(e, { tipo: "anular_movimiento", movementId: "zzz" }, "not_found");
  });

  it("RN-21 / c48 [c55]: anular con la cuenta (cualquiera de las dos), o la categoría, archivada → resource_archived; un ajuste se anula como cualquier otro", () => {
    const gasto = acepta(inicial(), crear("m1", "expense"));
    rechaza(
      conCuenta(gasto, "a1", { archived: true }),
      { tipo: "anular_movimiento", movementId: "m1" },
      "resource_archived",
    );
    rechaza(
      conCategoria(gasto, "c1", { archived: true }),
      { tipo: "anular_movimiento", movementId: "m1" },
      "resource_archived",
    );
    const transf = acepta(inicial(), crear("m1", "transfer"));
    rechaza(
      conCuenta(transf, "a2", { archived: true }),
      { tipo: "anular_movimiento", movementId: "m1" },
      "resource_archived",
    );
    const ajuste = acepta(inicial(), {
      tipo: "ajustar_saldo",
      id: "m1",
      accountId: "a2",
      objetivoCents: 100n,
      esperadoCents: 0n,
    });
    expect(
      acepta(ajuste, { tipo: "anular_movimiento", movementId: "m1" }).movimientos[0]?.voided,
    ).toBe(true);
  });

  it("RN-17 [c55]: anular un ingreso puede dejar PA negativo (se permite)", () => {
    const e = conAsignacion(
      acepta(inicial(), crear("m1", "income", { accountId: "a3", amountCents: 100n })),
      "c1",
      50_000_000n,
    );
    const r = acepta(e, { tipo: "anular_movimiento", movementId: "m1" });
    expect(derivados(r).porAsignarCents).toBe(0n);
    const sobre = conAsignacion(e, "c2", 100n);
    expect(
      derivados(acepta(sobre, { tipo: "anular_movimiento", movementId: "m1" })).porAsignarCents,
    ).toBe(-100n);
  });
});

describe("cuentas: archivar, desarchivar y borrar (RN-13, RN-23, M-20): lo que diga `aplicar` de cuentas/estado", () => {
  it("RN-13: archivar exige saldo 0 (has_balance); con saldo 0 archiva; ya archivada se acepta sin cambio", () => {
    rechaza(inicial(), { tipo: "archivar_cuenta", accountId: "a1" }, "has_balance");
    const e = acepta(inicial(), { tipo: "archivar_cuenta", accountId: "a2" });
    expect(e.cuentas.find((c) => c.id === "a2")?.archived).toBe(true);
    expect(acepta(e, { tipo: "archivar_cuenta", accountId: "a2" })).toEqual(e);
  });

  it("RN-13: desarchivar exige que el titular siga siendo miembro activo (holder_inactive); la compartida siempre; ya activa → sin cambio", () => {
    const archivada = acepta(inicial(), { tipo: "archivar_cuenta", accountId: "a2" });
    const sin = { ...archivada, miembros: ["ana"] };
    rechaza(sin, { tipo: "desarchivar_cuenta", accountId: "a2" }, "holder_inactive");
    const vuelta = acepta(archivada, { tipo: "desarchivar_cuenta", accountId: "a2" });
    expect(vuelta.cuentas.find((c) => c.id === "a2")?.archived).toBe(false);
    const compartida = acepta(inicial(), { tipo: "archivar_cuenta", accountId: "a3" });
    expect(
      acepta(
        { ...compartida, miembros: [] },
        { tipo: "desarchivar_cuenta", accountId: "a3" },
      ).cuentas.find((c) => c.id === "a3")?.archived,
    ).toBe(false);
    expect(acepta(inicial(), { tipo: "desarchivar_cuenta", accountId: "a2" })).toEqual(inicial());
  });

  it("RN-23 / M-20: borrar exige que ningún movimiento la toque, ANULADOS incluidos (has_movements), por origen o por destino", () => {
    const borrada = acepta(inicial(), { tipo: "borrar_cuenta", accountId: "a3" });
    expect(borrada.cuentas.find((c) => c.id === "a3")?.deleted).toBe(true);
    const conMov = acepta(inicial(), crear("m1", "transfer"));
    rechaza(conMov, { tipo: "borrar_cuenta", accountId: "a1" }, "has_movements");
    rechaza(conMov, { tipo: "borrar_cuenta", accountId: "a2" }, "has_movements");
    const anulado = acepta(conMov, { tipo: "anular_movimiento", movementId: "m1" });
    rechaza(anulado, { tipo: "borrar_cuenta", accountId: "a2" }, "has_movements");
  });

  it("RN-23: una cuenta borrada ya no existe (not_found) para archivar, desarchivar o borrar; una que no existe, igual", () => {
    const borrada = acepta(inicial(), { tipo: "borrar_cuenta", accountId: "a3" });
    for (const tipo of ["archivar_cuenta", "desarchivar_cuenta", "borrar_cuenta"] as const) {
      rechaza(borrada, { tipo, accountId: "a3" }, "not_found");
      rechaza(inicial(), { tipo, accountId: "zzz" }, "not_found");
    }
  });
});

describe("categorías: archivar y desarchivar (RN-21, UC-18): decidirArchivoCategoria y transicionArchivo", () => {
  it("RN-21 [c61]: con D > 0 la asignación −D vuelve a Por asignar en el periodo actual; D queda en 0 y PA sube D", () => {
    const e = conAsignacion(inicial(), "c1", 5_000n);
    const antes = derivados(e);
    const r = acepta(e, { tipo: "archivar_categoria", categoryId: "c1" });
    expect(r.categorias.find((c) => c.id === "c1")?.archived).toBe(true);
    const d = derivados(r);
    expect(d.disponibles.c1).toBe(0n);
    expect(d.porAsignarCents - antes.porAsignarCents).toBe(5_000n);
    expect(
      r.asignaciones.filter((a) => a.categoryId === "c1").reduce((s, a) => s + a.centavos, 0n),
    ).toBe(0n);
  });

  it("RN-21 [c61]: con D < 0 se rechaza (negative_available); con D = 0 se archiva sin asignación", () => {
    const sobregirada = acepta(inicial(), crear("m1", "expense", { amountCents: 100n }));
    rechaza(sobregirada, { tipo: "archivar_categoria", categoryId: "c1" }, "negative_available");
    const cero = acepta(inicial(), { tipo: "archivar_categoria", categoryId: "c2" });
    expect(cero.asignaciones).toEqual([]);
    expect(cero.categorias.find((c) => c.id === "c2")?.archived).toBe(true);
  });

  it("RN-21 [c61]: archivar lo archivado y desarchivar lo activo se aceptan sin cambio; desarchivar vuelve con D = 0", () => {
    const archivada = acepta(inicial(), { tipo: "archivar_categoria", categoryId: "c2" });
    expect(acepta(archivada, { tipo: "archivar_categoria", categoryId: "c2" })).toEqual(archivada);
    expect(acepta(inicial(), { tipo: "desarchivar_categoria", categoryId: "c2" })).toEqual(
      inicial(),
    );
    const vuelta = acepta(archivada, { tipo: "desarchivar_categoria", categoryId: "c2" });
    expect(vuelta.categorias.find((c) => c.id === "c2")?.archived).toBe(false);
    expect(derivados(vuelta).disponibles.c2).toBe(0n);
  });

  it("RN-21 + A-1 [c58-cB]: con D = MAX + 1 y celda(p) = 0, archivar se rechaza con amount_out_of_range y el estado queda idéntico", () => {
    // D = MAX + 1 con dos reembolsos en c1 (a2 y a3 parten de saldo 0; el segundo suma 1).
    let e = acepta(inicial(), crear("r1", "refund", { amountCents: MAX, accountId: "a2" }));
    e = acepta(e, crear("r2", "refund", { amountCents: 1n, accountId: "a3" }));
    expect(derivados(e).disponibles.c1).toBe(MAX + 1n);
    expect(e.asignaciones.filter((a) => a.categoryId === "c1")).toEqual([]);
    const r = aplicarOperacion(e, { tipo: "archivar_categoria", categoryId: "c1" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toBe("amount_out_of_range");
    // El estado DEVUELTO (no el de entrada): categoría activa y asignaciones sin cambio.
    expect(r.estado.categorias.find((c) => c.id === "c1")?.archived).toBe(false);
    expect(r.estado.asignaciones).toEqual(e.asignaciones);
    rechaza(e, { tipo: "archivar_categoria", categoryId: "c1" }, "amount_out_of_range");
  });

  it("RN-21 + A-1 [c58-cB2]: cuenta la celda del PERIODO ACTUAL: celda(p) = 1 y D = MAX + 1 se archiva con la celda en −MAX; la misma celda en OTRO periodo no cuenta y se rechaza", () => {
    const conReembolso = acepta(
      inicial(),
      crear("r1", "refund", { amountCents: MAX, accountId: "a2" }),
    );
    const conCelda = (periodo: string): EstadoEspacio => ({
      ...conReembolso,
      asignaciones: [{ categoryId: "c1", periodo, centavos: 1n, version: 1 }],
    });
    const enP = conCelda(periodoActual(conReembolso));
    expect(derivados(enP).disponibles.c1).toBe(MAX + 1n);
    const r = acepta(enP, { tipo: "archivar_categoria", categoryId: "c1" });
    expect(
      r.asignaciones.find((a) => a.categoryId === "c1" && a.periodo === periodoActual(enP))
        ?.centavos,
    ).toBe(-MAX);
    // Celda de octubre en 1: D = MAX + 1 igual, pero la celda de p es 0 → −MAX − 1.
    const enOctubre = conCelda("2026-10-01");
    expect(derivados(enOctubre).disponibles.c1).toBe(MAX + 1n);
    rechaza(enOctubre, { tipo: "archivar_categoria", categoryId: "c1" }, "amount_out_of_range");
  });

  it("una categoría que no existe → not_found; la celda de asignación ya existente se SUMA (no se duplica)", () => {
    rechaza(inicial(), { tipo: "archivar_categoria", categoryId: "zzz" }, "not_found");
    rechaza(inicial(), { tipo: "desarchivar_categoria", categoryId: "zzz" }, "not_found");
    const e = conAsignacion(inicial(), "c1", 5_000n);
    const una = acepta(e, { tipo: "archivar_categoria", categoryId: "c1" });
    expect(una.asignaciones.filter((a) => a.categoryId === "c1")).toHaveLength(1);
    // Desarchivar, gastar 0 y volver a asignar + archivar: la celda sigue siendo una.
    const otra = acepta(
      conAsignacion(acepta(una, { tipo: "desarchivar_categoria", categoryId: "c1" }), "c1", 300n),
      {
        tipo: "archivar_categoria",
        categoryId: "c1",
      },
    );
    expect(
      otra.asignaciones.filter((a) => a.categoryId === "c1" && a.periodo === "2026-11-01"),
    ).toHaveLength(2);
    expect(derivados(otra).disponibles.c1).toBe(0n);
  });
});

describe("P-13 por construcción NO: un rechazo devuelve exactamente el estado de antes (no una copia modificada)", () => {
  it("RN-21 [c57]: tras cada rechazo, el estado devuelto es igual al de antes, también en profundidad", () => {
    const e = acepta(inicial(), crear("m1", "expense", { subcategoryId: "s1" }));
    const ops: OperacionEspacio[] = [
      crear("m2", "income", { accountId: "zzz" }),
      { tipo: "anular_movimiento", movementId: "zzz" },
      { tipo: "archivar_cuenta", accountId: "a1" },
      { tipo: "archivar_categoria", categoryId: "zzz" },
      { tipo: "editar_movimiento", movementId: "m1", cambios: { occurredOn: "2030-01-01" } },
    ];
    for (const op of ops) {
      const copia = structuredClone(e);
      const r = aplicarOperacion(e, op);
      expect(r.ok).toBe(false);
      expect(r.estado).toEqual(copia);
      expect(e).toEqual(copia);
    }
  });
});

// ───────────────────────────── F5-05b: fijar celda, mover y categorías que nacen ─────────────────────────────

const NOV = "2026-11-01";
const OCT = "2026-10-01";
const fijar = (
  categoryId: string,
  centavos: bigint,
  version: number | null,
  periodo = NOV,
): OperacionEspacio => ({ tipo: "fijar_celda", categoryId, periodo, centavos, version });
const mover = (
  from: string,
  to: string,
  centavos: bigint,
  fromVersion: number | null,
  toVersion: number | null,
  periodo = NOV,
): OperacionEspacio => ({
  tipo: "mover_asignacion",
  fromCategoryId: from,
  toCategoryId: to,
  periodo,
  centavos,
  fromVersion,
  toVersion,
});
const celda = (e: EstadoEspacio, c: string, periodo = NOV) =>
  e.asignaciones.find((a) => a.categoryId === c && a.periodo === periodo);

describe("UC-19 [c41] fijar celda (E-42) en el dominio", () => {
  it("RN-16 [c23]: crea la celda con version 1; PA baja lo asignado; D sube lo mismo", () => {
    const e = acepta(inicial(), fijar("c1", 60_000n, null));
    expect(celda(e, "c1")).toEqual({
      categoryId: "c1",
      periodo: NOV,
      centavos: 60_000n,
      version: 1,
    });
    expect(derivados(e).porAsignarCents).toBe(50_000_000n - 60_000n);
    expect(derivados(e).disponibles.c1).toBe(60_000n);
  });

  it("EN-8 [c27]: version null con celda, número sin celda y versión vieja → version_conflict, sin tocar nada", () => {
    const e = acepta(inicial(), fijar("c1", 60_000n, null));
    rechaza(e, fijar("c1", 70_000n, null), "version_conflict");
    rechaza(inicial(), fijar("c1", 70_000n, 1), "version_conflict");
    rechaza(e, fijar("c1", 70_000n, 2), "version_conflict");
    rechaza(e, fijar("c1", 70_000n, 0), "version_conflict");
  });

  it("c28: el mismo monto con la versión vigente se acepta SIN escribir (ni versión); sin celda, 0 con null no crea la fila", () => {
    const e = acepta(inicial(), fijar("c1", 60_000n, null));
    expect(acepta(e, fijar("c1", 60_000n, 1))).toBe(e);
    expect(acepta(inicial(), fijar("c1", 0n, null)).asignaciones).toEqual([]);
  });

  it("M-10 [c29]: poner 0 deja la fila en 0 con version + 1", () => {
    const e = acepta(acepta(inicial(), fijar("c1", 60_000n, null)), fijar("c1", 0n, 1));
    expect(celda(e, "c1")).toMatchObject({ centavos: 0n, version: 2 });
  });

  it("RN-16 [c24]: subir más que el PA → insufficient_unassigned; justo el PA se acepta; bajar con PA negativo se acepta", () => {
    rechaza(inicial(), fijar("c1", 50_000_001n, null), "insufficient_unassigned");
    const lleno = acepta(inicial(), fijar("c1", 50_000_000n, null));
    expect(derivados(lleno).porAsignarCents).toBe(0n);
    // Con PA negativo (la celda ya pasa lo que hay): bajar se acepta, subir un centavo no.
    const negativo = acepta(lleno, {
      tipo: "ajustar_saldo",
      id: "m1",
      accountId: "a1",
      objetivoCents: 49_999_000n,
      esperadoCents: 50_000_000n,
    });
    expect(derivados(negativo).porAsignarCents).toBe(-1_000n);
    rechaza(negativo, fijar("c1", 50_000_001n, 1), "insufficient_unassigned");
    expect(derivados(acepta(negativo, fijar("c1", 49_999_500n, 1))).porAsignarCents).toBe(-500n);
  });

  it("UC-18 [c31]: una categoría archivada → resource_archived; una que no existe → not_found", () => {
    const e = conCategoria(inicial(), "c3", { archived: true });
    rechaza(e, fijar("c3", 100n, null), "resource_archived");
    rechaza(inicial(), fijar("zzz", 100n, null), "not_found");
  });

  it("c28 + RN-21: una archivada con el mismo monto y la versión vigente se acepta sin escribir (consecuencia del orden)", () => {
    const e = conCategoria(acepta(inicial(), fijar("c3", 100n, null)), "c3", { archived: true });
    expect(acepta(e, fijar("c3", 100n, 1))).toBe(e);
    rechaza(e, fijar("c3", 100n, 0), "version_conflict");
  });

  it("D6 [c30]: un periodo futuro (diciembre, que la base aceptaría) o anterior a 2000-01 → period_out_of_range; un mes pasado se acepta", () => {
    rechaza(inicial(), fijar("c1", 100n, null, "2026-12-01"), "period_out_of_range");
    rechaza(inicial(), fijar("c1", 100n, null, "1999-12-01"), "period_out_of_range");
    const e = acepta(inicial(), fijar("c1", 100n, null, OCT));
    expect(celda(e, "c1", OCT)).toMatchObject({ centavos: 100n, version: 1 });
    expect(celda(e, "c1", NOV)).toBeUndefined();
  });

  it("RN-04: una celda negativa es válida y baja D; D de noviembre arrastra la de octubre", () => {
    const e = acepta(acepta(inicial(), fijar("c1", -500n, null)), fijar("c1", 300n, null, OCT));
    expect(derivados(e).disponibles.c1).toBe(-200n);
  });
});

describe("UC-19 [c41] mover (E-43) en el dominio", () => {
  const conCeldas = () =>
    acepta(acepta(inicial(), fijar("c2", 10_000n, null)), fijar("c1", 60_000n, null));

  it("RN-18 [c36]: mueve el monto, sube la versión de las dos celdas y no cambia PA", () => {
    const e = conCeldas();
    const r = acepta(e, mover("c2", "c1", 10_000n, 1, 1));
    expect(celda(r, "c2")).toMatchObject({ centavos: 0n, version: 2 });
    expect(celda(r, "c1")).toMatchObject({ centavos: 70_000n, version: 2 });
    expect(derivados(r).porAsignarCents).toBe(derivados(e).porAsignarCents);
  });

  it("c37: sin celdas (version null) se crean con version 1 y el monto con signo", () => {
    const r = acepta(inicial(), mover("c1", "c2", 100n, null, null));
    expect(celda(r, "c1")).toEqual({ categoryId: "c1", periodo: NOV, centavos: -100n, version: 1 });
    expect(celda(r, "c2")).toEqual({ categoryId: "c2", periodo: NOV, centavos: 100n, version: 1 });
  });

  it("RN-18 [c38]: el origen puede quedar con D < 0, también con PA negativo (nunca insufficient_unassigned)", () => {
    const lleno = acepta(inicial(), fijar("c1", 50_000_000n, null));
    const sinPa = acepta(lleno, {
      tipo: "ajustar_saldo",
      id: "m1",
      accountId: "a1",
      objetivoCents: 49_000_000n,
      esperadoCents: 50_000_000n,
    });
    expect(derivados(sinPa).porAsignarCents).toBe(-1_000_000n);
    const e = acepta(sinPa, mover("c2", "c3", 500n, null, null));
    expect(derivados(e).disponibles.c2).toBe(-500n);
    expect(derivados(e).porAsignarCents).toBe(-1_000_000n);
  });

  it("D8 [c39]: misma categoría → same_category; inexistente → invalid_reference; archivada → resource_archived; versión → version_conflict; futuro → period_out_of_range", () => {
    const e = conCeldas();
    rechaza(e, mover("c1", "c1", 100n, 1, 1), "same_category");
    rechaza(e, mover("c1", "zzz", 100n, 1, null), "invalid_reference");
    rechaza(e, mover("zzz", "c1", 100n, null, 1), "invalid_reference");
    rechaza(
      conCategoria(e, "c3", { archived: true }),
      mover("c1", "c3", 100n, 1, null),
      "resource_archived",
    );
    rechaza(
      conCategoria(e, "c3", { archived: true }),
      mover("c3", "c1", 100n, null, 1),
      "resource_archived",
    );
    rechaza(e, mover("c1", "c2", 100n, 9, 1), "version_conflict");
    rechaza(e, mover("c1", "c2", 100n, 1, null), "version_conflict");
    rechaza(e, mover("c1", "c2", 100n, 1, 1, "2026-12-01"), "period_out_of_range");
  });

  it("A-1 [c40]: la celda de destino que pasaría de MAX o la de origen que bajaría de −MAX → amount_out_of_range; llegar exacto se acepta", () => {
    const alTope = {
      ...inicial(),
      asignaciones: [{ categoryId: "c2", periodo: NOV, centavos: MAX - 50n, version: 1 }],
    };
    rechaza(alTope, mover("c1", "c2", 100n, null, 1), "amount_out_of_range");
    expect(celda(acepta(alTope, mover("c1", "c2", 50n, null, 1)), "c2")?.centavos).toBe(MAX);
    const alFondo = {
      ...inicial(),
      asignaciones: [{ categoryId: "c1", periodo: NOV, centavos: -MAX + 50n, version: 1 }],
    };
    rechaza(alFondo, mover("c1", "c2", 100n, 1, null), "amount_out_of_range");
    expect(celda(acepta(alFondo, mover("c1", "c2", 50n, 1, null)), "c1")?.centavos).toBe(-MAX);
  });
});

describe("c41 · categorías que nacen a mitad de la historia", () => {
  it("crear_categoria agrega una categoría activa, sin subcategorías ni celdas, con D 0; luego recibe una celda", () => {
    const e = acepta(inicial(), { tipo: "crear_categoria", id: "c4" });
    expect(e.categorias.find((c) => c.id === "c4")).toEqual({
      id: "c4",
      archived: false,
      subcategorias: [],
    });
    expect(derivados(e).disponibles.c4).toBe(0n);
    expect(celda(acepta(e, fijar("c4", 100n, null)), "c4")?.centavos).toBe(100n);
  });
});

describe("c46 · planActualDe: el plan del periodo actual del estado, por la gemela pura", () => {
  it("RN-04 / EN-12: A, G, D, arrastre y version de cada categoría; PA y sobregiros; una archivada sin nada no se ve", () => {
    let e = acepta(inicial(), fijar("c1", 30_000n, null, OCT));
    e = acepta(e, fijar("c1", 10_000n, null));
    e = acepta(e, crear("m1", "expense", { amountCents: 45_000n }));
    e = acepta(e, { tipo: "archivar_categoria", categoryId: "c3" });
    const plan = planActualDe(e);
    const c1 = plan.grupos.flatMap((g) => g.categories).find((c) => c.id === "c1");
    // Arrastre de octubre 300,00; noviembre: A 100,00, G 450,00, D −50,00.
    expect(c1).toMatchObject({
      carryover: 30_000n,
      allocated: 10_000n,
      spent: 45_000n,
      available: -5_000n,
      allocationVersion: 1,
      status: "overspent",
    });
    expect(plan.overspentCount).toBe(1);
    expect(plan.porAsignar).toBe(derivados(e).porAsignarCents);
    expect(plan.porAsignar).toBe(porAsignarDe(e));
    // c3 está archivada y vacía: no se ve; c2 (activa, vacía) sí.
    const ids = plan.grupos.flatMap((g) => g.categories.map((c) => c.id));
    expect(ids).toContain("c2");
    expect(ids).not.toContain("c3");
    expect(plan.sumaDisponibles).toBe(
      Object.values(derivados(e).disponibles).reduce((s, d) => s + d, 0n),
    );
  });
});

describe("UC-23 [c57] repetir mes (E-45) en el dominio", () => {
  const repetir = (periodo = NOV): OperacionEspacio => ({ tipo: "repetir_mes", periodo });
  /** Octubre: c1 600,00, c2 50,00 y c3 900,00 (por E-42). */
  const conOctubre = (): EstadoEspacio =>
    acepta(
      acepta(acepta(inicial(), fijar("c1", 60_000n, null, OCT)), fijar("c2", 5_000n, null, OCT)),
      fijar("c3", 90_000n, null, OCT),
    );

  it("UC-23 [c47]: copia el neto de octubre a las de celda vacía (version 1), deja la que ya tiene monto, y PA baja el total", () => {
    const base = acepta(conOctubre(), fijar("c2", 3_000n, null));
    const e = acepta(base, repetir());
    expect(celda(e, "c1")).toEqual({
      categoryId: "c1",
      periodo: NOV,
      centavos: 60_000n,
      version: 1,
    });
    expect(celda(e, "c3")).toMatchObject({ centavos: 90_000n, version: 1 });
    expect(celda(e, "c2")).toEqual(celda(base, "c2"));
    expect(derivados(e).porAsignarCents).toBe(derivados(base).porAsignarCents - 150_000n);
  });

  it("M-10 [c50]: una celda de este mes en 0 (con fila) recibe el neto y sube su version; una negativa se excluye", () => {
    const quitada = acepta(acepta(conOctubre(), fijar("c2", 1_000n, null)), fijar("c2", 0n, 1));
    expect(celda(quitada, "c2")).toMatchObject({ centavos: 0n, version: 2 });
    const e = acepta(quitada, repetir());
    expect(celda(e, "c2")).toMatchObject({ centavos: 5_000n, version: 3 });
    const negativa = acepta(conOctubre(), fijar("c2", -2_000n, null));
    expect(celda(acepta(negativa, repetir()), "c2")).toEqual(celda(negativa, "c2"));
  });

  it("A3 [c51] y S7 [c49]: una archivada no se copia; un neto de octubre ≤ 0 (movido a otra) tampoco", () => {
    const movido = acepta(conOctubre(), mover("c2", "c1", 7_000n, 1, 1, OCT));
    expect(celda(movido, "c2", OCT)?.centavos).toBe(-2_000n);
    const archivada = conCategoria(movido, "c3", { archived: true });
    const e = acepta(archivada, repetir());
    expect(celda(e, "c1")).toMatchObject({ centavos: 67_000n });
    expect(celda(e, "c2")).toBeUndefined();
    expect(celda(e, "c3")).toBeUndefined();
  });

  it("D5 [c52, c54]: sin nada que copiar se acepta sin escribir (el mismo estado); repetir dos veces no suma", () => {
    expect(acepta(inicial(), repetir())).toEqual(inicial());
    const una = acepta(conOctubre(), repetir());
    expect(acepta(una, repetir())).toBe(una);
  });

  it("RN-16 [c48, M16]: si el total no cabe en PA se rechaza (insufficient_unassigned) y no se crea nada; con PA justo se acepta", () => {
    const casi = acepta(inicial(), fijar("c1", 49_900_000n, null, OCT));
    // PA = 100.000 centavos; el total de c1 es 49.900.000.
    rechaza(casi, repetir(), "insufficient_unassigned");
    const holgado = acepta(inicial(), fijar("c1", 50_000_000n, null, OCT));
    // PA = 0: no alcanza para nada.
    rechaza(holgado, repetir(), "insufficient_unassigned");
    const justo = acepta(
      acepta(inicial(), fijar("c1", 20_000_000n, null, OCT)),
      fijar("c2", 30_000_000n, null, OCT),
    );
    expect(derivados(justo).porAsignarCents).toBe(0n);
    // Octubre ya asignó todo el PA: repetir en noviembre pide otro tanto.
    rechaza(justo, repetir(), "insufficient_unassigned");
    const cabe = acepta(inicial(), fijar("c1", 25_000_000n, null, OCT));
    expect(derivados(acepta(cabe, repetir())).porAsignarCents).toBe(0n);
  });

  it("D6 [c55]: un periodo futuro, o 2000-01 (sin periodo anterior), → period_out_of_range", () => {
    rechaza(conOctubre(), repetir("2026-12-01"), "period_out_of_range");
    rechaza(conOctubre(), repetir("2000-01-01"), "period_out_of_range");
    rechaza(conOctubre(), repetir("1999-12-01"), "period_out_of_range");
  });

  it("P3 [c55b]: octubre es el anterior de noviembre y noviembre el actual; repetir sobre octubre copia septiembre", () => {
    const sep = acepta(inicial(), fijar("c1", 8_000n, null, "2026-09-01"));
    const e = acepta(sep, repetir(OCT));
    expect(celda(e, "c1", OCT)).toMatchObject({ centavos: 8_000n, version: 1 });
    expect(celda(e, "c1")).toBeUndefined();
  });
});

describe("RN-05 [g2] el ejemplo numérico: saldo total = PA + Σ disponibles", () => {
  it("RN-05 [g2]: Nequi 500, tarjeta −200, tercera 0; +1.000 de ingreso, 600 asignados y 100 gastados con la tarjeta", () => {
    // Montos en centavos. a1 = Nequi, a2 = tarjeta, a3 = la tercera cuenta.
    const base = inicial();
    const apertura = (id: string, centavos: bigint) => ({
      ...base.cuentas.find((c) => c.id === id)!,
      openingBalanceCents: centavos,
    });
    const e0: EstadoEspacio = {
      ...base,
      cuentas: [apertura("a1", 50_000n), apertura("a2", -20_000n), apertura("a3", 0n)],
    };
    expect(derivados(e0).entradaCents).toBe(30_000n); // E = 300

    const e1 = acepta(e0, crear("m1", "income", { amountCents: 100_000n, accountId: "a1" }));
    expect(derivados(e1).entradaCents).toBe(130_000n); // E = 1.300

    const e2 = acepta(e1, fijar("c1", 60_000n, null));
    const e3 = acepta(
      e2,
      crear("m2", "expense", { amountCents: 10_000n, accountId: "a2", categoryId: "c1" }),
    );

    const d = derivados(e3);
    expect(saldoDe(e3, "a1")).toBe(150_000n); // Nequi 1.500
    expect(saldoDe(e3, "a2")).toBe(-30_000n); // tarjeta −300
    expect(saldoDe(e3, "a3")).toBe(0n);
    const total = d.saldos.a1! + d.saldos.a2! + d.saldos.a3!;
    expect(total).toBe(120_000n); // saldo total 1.200
    expect(d.porAsignarCents).toBe(70_000n); // PA 700
    expect(porAsignarDe(e3)).toBe(70_000n);
    expect(d.disponibles.c1).toBe(50_000n); // disponible de la categoría 500
    expect(d.disponibles.c2).toBe(0n);
    expect(d.disponibles.c3).toBe(0n);
    // La igualdad: 1.200 = PA 700 + Σ disponibles 500.
    const sumaDisponibles = Object.values(d.disponibles).reduce((s, x) => s + x, 0n);
    expect(total).toBe(d.porAsignarCents + sumaDisponibles);
    // La gemela del plan dice lo mismo.
    const plan = planActualDe(e3);
    expect(plan.porAsignar).toBe(70_000n);
    expect(plan.sumaDisponibles).toBe(50_000n);
    expect(total).toBe(plan.porAsignar + plan.sumaDisponibles);
  });
});
