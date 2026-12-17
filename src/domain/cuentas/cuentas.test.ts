/**
 * F5-02 · Dominio de cuentas (casos U de `Claude outputs/F5-02/casos.md`). Montos en centavos.
 * El título de cada prueba empieza por su origen (RN, EN, M, ADR) y lleva el número de caso.
 */
import { describe, expect, it } from "vitest";
import {
  agregados,
  aperturaEnRango,
  cuadraElInvariante,
  decidirAjuste,
  efectoEnCuenta,
  puedeArchivar,
  puedeBorrar,
  puedeDesarchivar,
  puedeEditar,
  saldoDeCuenta,
  soloLectura,
  totalesDeSaldos,
  type CuentaConSaldo,
  type MovimientoSaldo,
} from "./index";

const pesos = (n: number) => BigInt(n) * 100n;
const MAX = 99_999_999_999n;

const mov = (p: Partial<MovimientoSaldo> & Pick<MovimientoSaldo, "kind" | "accountId">) =>
  ({
    direction: null,
    amountCents: 1n,
    counterAccountId: null,
    voided: false,
    ...p,
  }) satisfies MovimientoSaldo;

const gasto = (accountId: string, monto: bigint, voided = false) =>
  mov({ kind: "expense", direction: "outflow", amountCents: monto, accountId, voided });
const ingreso = (accountId: string, monto: bigint) =>
  mov({ kind: "income", direction: "inflow", amountCents: monto, accountId });
const transferencia = (de: string, a: string, monto: bigint, voided = false) =>
  mov({ kind: "transfer", amountCents: monto, accountId: de, counterAccountId: a, voided });

describe("saldo por patas", () => {
  it("RN-02 [c1]: Nequi Ana 500, Bancolombia Beto 300 y Tarjeta Beto −200 → total 600, Ana 500, Beto 100, compartida 0", () => {
    const cuenta = (
      id: string,
      holder: CuentaConSaldo["holder"],
      saldo: number,
    ): CuentaConSaldo => ({
      id,
      holder,
      archived: false,
      deleted: false,
      balanceCents: pesos(saldo),
    });
    const t = totalesDeSaldos(
      [
        cuenta("nequi", { kind: "member", profileId: "ana" }, 500),
        cuenta("banco", { kind: "member", profileId: "beto" }, 300),
        cuenta("tarjeta", { kind: "member", profileId: "beto" }, -200),
      ],
      [
        { profileId: "beto", displayName: "Beto" },
        { profileId: "ana", displayName: "Ana" },
      ],
    );
    expect(t.totalCents).toBe(pesos(600));
    expect(t.byHolder.map((h) => [h.holder.kind, h.balanceCents])).toEqual([
      ["member", pesos(500)],
      ["member", pesos(100)],
      ["shared", 0n],
    ]);
    // Orden: miembros por nombre (Ana antes que Beto aunque llegaron al revés), compartida al final.
    expect(
      t.byHolder.map((h) => (h.holder.kind === "member" ? h.holder.displayName : "shared")),
    ).toEqual(["Ana", "Beto", "shared"]);
  });

  it("RN-02 límite [c2]: 500 menos un gasto de 700 → −200, sin error", () => {
    expect(saldoDeCuenta(pesos(500), "nequi", [gasto("nequi", pesos(700))])).toBe(pesos(-200));
  });

  it("RN-10 / M-20 [c3]: la transferencia resta en el origen y suma en el destino; el total no cambia", () => {
    const t = transferencia("nequi", "banco", pesos(300));
    expect(efectoEnCuenta(t, "nequi")).toBe(pesos(-300));
    expect(efectoEnCuenta(t, "banco")).toBe(pesos(300));
    expect(efectoEnCuenta(t, "otra")).toBe(0n);
    // El destino SOLO recibió esa transferencia: su saldo es inicial + 300 (la pata destino cuenta).
    expect(saldoDeCuenta(pesos(300), "banco", [t])).toBe(pesos(600));
    expect(saldoDeCuenta(pesos(500), "nequi", [t])).toBe(pesos(200));
  });

  it("RN-10 sobrepago [c4]: tarjeta en −250 que recibe 300 queda en +50", () => {
    expect(
      saldoDeCuenta(pesos(-250), "tarjeta", [transferencia("nequi", "tarjeta", pesos(300))]),
    ).toBe(pesos(50));
  });

  it("ADR-006 [c5]: un movimiento anulado no cuenta; una transferencia anulada no cuenta en ninguna de las dos cuentas", () => {
    expect(saldoDeCuenta(pesos(500), "nequi", [gasto("nequi", pesos(100), true)])).toBe(pesos(500));
    const anulada = transferencia("nequi", "banco", pesos(300), true);
    expect(saldoDeCuenta(pesos(500), "nequi", [anulada])).toBe(pesos(500));
    expect(saldoDeCuenta(pesos(300), "banco", [anulada])).toBe(pesos(300));
  });

  it("RN-12: un ajuste outflow resta y uno inflow suma en su cuenta", () => {
    const aj = (direction: "inflow" | "outflow") =>
      mov({ kind: "balance_adjustment", direction, amountCents: pesos(20), accountId: "a" });
    expect(saldoDeCuenta(0n, "a", [aj("inflow")])).toBe(pesos(20));
    expect(saldoDeCuenta(0n, "a", [aj("outflow")])).toBe(pesos(-20));
  });
});

describe("totales por titular", () => {
  const miembros = [
    { profileId: "ana", displayName: "Ana" },
    { profileId: "beto", displayName: "Beto" },
  ];
  const c = (p: Partial<CuentaConSaldo> & { id: string }): CuentaConSaldo => ({
    holder: { kind: "shared" },
    archived: false,
    deleted: false,
    balanceCents: 0n,
    ...p,
  });

  it("E-18 [c6]: las archivadas y las borradas no suman al total ni al titular", () => {
    const t = totalesDeSaldos(
      [
        c({ id: "1", balanceCents: pesos(10) }),
        c({ id: "2", balanceCents: pesos(1000), archived: true }),
        c({ id: "3", balanceCents: pesos(1000), deleted: true }),
      ],
      miembros,
    );
    expect(t.totalCents).toBe(pesos(10));
    expect(t.byHolder.at(-1)).toEqual({ holder: { kind: "shared" }, balanceCents: pesos(10) });
  });

  it("[decide 7 = A] [c7]: siempre un elemento por miembro activo y «compartida», aunque valgan 0", () => {
    const t = totalesDeSaldos([], miembros);
    expect(t.totalCents).toBe(0n);
    expect(t.byHolder).toHaveLength(3);
    expect(t.byHolder.map((h) => h.balanceCents)).toEqual([0n, 0n, 0n]);
    expect(t.byHolder.at(-1)?.holder.kind).toBe("shared");
  });

  it("P-3 ejemplo [c8]: total = Σ byHolder", () => {
    const t = totalesDeSaldos(
      [
        c({ id: "1", holder: { kind: "member", profileId: "ana" }, balanceCents: pesos(7) }),
        c({ id: "2", balanceCents: pesos(-3) }),
      ],
      miembros,
    );
    expect(t.byHolder.reduce((s, h) => s + h.balanceCents, 0n)).toBe(t.totalCents);
  });
});

describe("agregados e invariante", () => {
  it("RN-06 [c11]: la apertura entra a E y no a los ingresos; una tarjeta con −200 baja E", () => {
    const a = agregados(
      [
        { id: "nu", openingBalanceCents: pesos(800), deleted: false },
        { id: "tc", openingBalanceCents: pesos(-200), deleted: false },
      ],
      [],
    );
    expect(a.entradaCents).toBe(pesos(600));
    expect(a.ingresosCents).toBe(0n);
  });

  it("RN-23 [c21]: la apertura de una cuenta borrada sale de E (que puede quedar negativo)", () => {
    const a = agregados([{ id: "x", openingBalanceCents: pesos(500), deleted: true }], []);
    expect(a.entradaCents).toBe(0n);
    const b = agregados([{ id: "tc", openingBalanceCents: pesos(-200), deleted: false }], []);
    expect(b.entradaCents).toBe(pesos(-200));
  });

  it("CT-08 [c35]: cuadra si todas las patas caen en cuentas vivas y no cuadra si una cae en una borrada", () => {
    const cuentas = [
      { id: "a", openingBalanceCents: pesos(100), deleted: false },
      { id: "b", openingBalanceCents: pesos(50), deleted: false },
    ];
    const movs = [
      ingreso("a", pesos(30)),
      gasto("b", pesos(20)),
      transferencia("a", "b", pesos(40)),
    ];
    const suma = (cs: typeof cuentas) =>
      cs.reduce((s, c) => s + saldoDeCuenta(c.openingBalanceCents, c.id, movs), 0n);
    expect(cuadraElInvariante(suma(cuentas), agregados(cuentas, movs))).toBe(true);
    // «b» borrada con la transferencia hacia ella todavía en la tabla: la pata destino se pierde.
    const rota = [cuentas[0]!, { ...cuentas[1]!, deleted: true }];
    const sumaViva = rota
      .filter((c) => !c.deleted)
      .reduce((s, c) => s + saldoDeCuenta(c.openingBalanceCents, c.id, movs), 0n);
    expect(cuadraElInvariante(sumaViva, agregados(rota, movs))).toBe(false);
  });
});

describe("decisión del ajuste (EN-7)", () => {
  const base = {
    archivada: false,
    saldoActualCents: pesos(480),
    objetivoCents: pesos(500),
    esperadoCents: pesos(480),
    maximoCents: MAX,
  };

  it("RN-12 [c23]: 480 → 500 crea un inflow de 20", () => {
    expect(decidirAjuste(base)).toEqual({
      tipo: "crear",
      diferenciaCents: pesos(20),
      direction: "inflow",
      montoCents: pesos(20),
    });
  });

  it("RN-12 [c24]: 480 → 450 crea un outflow de 30 (monto positivo, diferencia negativa)", () => {
    expect(decidirAjuste({ ...base, objetivoCents: pesos(450) })).toEqual({
      tipo: "crear",
      diferenciaCents: pesos(-30),
      direction: "outflow",
      montoCents: pesos(30),
    });
  });

  it("RN-12 [g3]: ajustar 1 centavo: 480,00 → 480,01 crea un inflow de 0,01 y 480,00 → 479,99 un outflow de 0,01", () => {
    expect(
      decidirAjuste({
        ...base,
        saldoActualCents: 48_000n,
        esperadoCents: 48_000n,
        objetivoCents: 48_001n,
      }),
    ).toEqual({
      tipo: "crear",
      diferenciaCents: 1n,
      direction: "inflow",
      montoCents: 1n,
    });
    expect(
      decidirAjuste({
        ...base,
        saldoActualCents: 48_000n,
        esperadoCents: 48_000n,
        objetivoCents: 47_999n,
      }),
    ).toEqual({
      tipo: "crear",
      diferenciaCents: -1n,
      direction: "outflow",
      montoCents: 1n,
    });
  });

  it("EN-7 [c25]: saldo = objetivo → sin_cambio, aunque lo esperado sea otro", () => {
    expect(decidirAjuste({ ...base, saldoActualCents: pesos(500) })).toEqual({
      tipo: "sin_cambio",
    });
    expect(
      decidirAjuste({ ...base, saldoActualCents: pesos(500), esperadoCents: pesos(1) }),
    ).toEqual({ tipo: "sin_cambio" });
  });

  it("EN-7 [c26]: el saldo cambió entre la pantalla y el envío → conflicto", () => {
    expect(decidirAjuste({ ...base, esperadoCents: pesos(470) })).toEqual({ tipo: "conflicto" });
  });

  it("UC-16 A2 [c27]: archivada gana sobre todo, también con diferencia 0 y con esperado distinto", () => {
    expect(decidirAjuste({ ...base, archivada: true })).toEqual({ tipo: "archivada" });
    expect(decidirAjuste({ ...base, archivada: true, saldoActualCents: pesos(500) })).toEqual({
      tipo: "archivada",
    });
    expect(decidirAjuste({ ...base, archivada: true, esperadoCents: pesos(1) })).toEqual({
      tipo: "archivada",
    });
  });

  it("EN-7: el conflicto se decide ANTES del rango", () => {
    expect(
      decidirAjuste({
        ...base,
        saldoActualCents: -MAX,
        objetivoCents: MAX,
        esperadoCents: 0n,
      }),
    ).toEqual({ tipo: "conflicto" });
  });

  it("A-1 [c29]: |diferencia| > máximo → fuera_de_rango; justo en el máximo sí se crea", () => {
    expect(
      decidirAjuste({ ...base, saldoActualCents: -MAX, esperadoCents: -MAX, objetivoCents: MAX }),
    ).toEqual({ tipo: "fuera_de_rango" });
    expect(
      decidirAjuste({ ...base, saldoActualCents: 0n, esperadoCents: 0n, objetivoCents: MAX }),
    ).toMatchObject({ tipo: "crear", montoCents: MAX });
    expect(
      decidirAjuste({ ...base, saldoActualCents: MAX, esperadoCents: MAX, objetivoCents: 0n }),
    ).toMatchObject({ tipo: "crear", direction: "outflow", montoCents: MAX });
    expect(
      decidirAjuste({ ...base, saldoActualCents: 0n, esperadoCents: 0n, objetivoCents: MAX + 1n }),
    ).toEqual({ tipo: "fuera_de_rango" });
  });
});

describe("reglas de ciclo de vida", () => {
  it("RN-13 [c19]: archivar exige saldo exactamente 0 (+1 centavo y −1 centavo lo impiden)", () => {
    expect(puedeArchivar(0n)).toBeNull();
    expect(puedeArchivar(1n)).toBe("has_balance");
    expect(puedeArchivar(-1n)).toBe("has_balance");
  });

  it("RN-13 [c20]: desarchivar exige titular miembro activo; la compartida siempre", () => {
    const activos = new Set(["ana"]);
    expect(puedeDesarchivar({ kind: "member", profileId: "ana" }, activos)).toBeNull();
    expect(puedeDesarchivar({ kind: "member", profileId: "ex" }, activos)).toBe("holder_inactive");
    expect(puedeDesarchivar({ kind: "shared" }, new Set())).toBeNull();
  });

  it("RN-23 / M-20 [c21]: borrar exige cero movimientos que la toquen", () => {
    expect(puedeBorrar(0)).toBeNull();
    expect(puedeBorrar(1)).toBe("has_movements");
  });

  it("RN-21 [c18]: una cuenta archivada no se edita", () => {
    expect(puedeEditar(false)).toBeNull();
    expect(puedeEditar(true)).toBe("resource_archived");
  });

  it("RN-06 [c12]: la apertura va de 2000-01-01 a hoy, ambos incluidos", () => {
    expect(aperturaEnRango("2026-12-01", "2026-12-01")).toBe(true);
    expect(aperturaEnRango("2026-12-02", "2026-12-01")).toBe(false);
    expect(aperturaEnRango("2000-01-01", "2026-12-01")).toBe(true);
    expect(aperturaEnRango("1999-12-31", "2026-12-01")).toBe(false);
  });
});

describe("solo lectura de un movimiento (F5-04)", () => {
  const cuentas = new Map([
    ["a", { archived: false }],
    ["b", { archived: true }],
  ]);
  const m = (p: { voided?: boolean; accountId?: string; counterAccountId?: string | null }) => ({
    voided: false,
    accountId: "a",
    counterAccountId: null,
    ...p,
  });

  it("M-20 / RN-21 [c39]: voided, account_archived (mirando las dos cuentas), category_archived y null", () => {
    expect(soloLectura(m({}), cuentas, null)).toBeNull();
    expect(soloLectura(m({}), cuentas, { archived: false })).toBeNull();
    expect(soloLectura(m({ voided: true }), cuentas, null)).toBe("voided");
    expect(soloLectura(m({ accountId: "b" }), cuentas, null)).toBe("account_archived");
    expect(soloLectura(m({ counterAccountId: "b" }), cuentas, null)).toBe("account_archived");
    expect(soloLectura(m({}), cuentas, { archived: true })).toBe("category_archived");
  });

  it("M-20 / RN-21 [c39]: la prioridad es anulado > cuenta archivada > categoría archivada", () => {
    expect(soloLectura(m({ voided: true, accountId: "b" }), cuentas, { archived: true })).toBe(
      "voided",
    );
    expect(soloLectura(m({ accountId: "b" }), cuentas, { archived: true })).toBe(
      "account_archived",
    );
  });
});

describe("RN-14 [F5-04 c14] tarjeta de crédito: el saldo negativo es deuda y una transferencia entrante la paga", () => {
  const tarjeta = "tarjeta";
  const banco = "banco";
  const apertura = -pesos(300_000);
  it("apertura −300.000 y un gasto de 110.000 → −410.000", () => {
    expect(saldoDeCuenta(apertura, tarjeta, [gasto(tarjeta, pesos(110_000))])).toBe(
      -pesos(410_000),
    );
  });
  it("una transferencia entrante de 410.000 deja la tarjeta en 0 y descuenta del origen", () => {
    const movimientos = [
      gasto(tarjeta, pesos(110_000)),
      transferencia(banco, tarjeta, pesos(410_000)),
    ];
    expect(saldoDeCuenta(apertura, tarjeta, movimientos)).toBe(0n);
    expect(saldoDeCuenta(pesos(500_000), banco, movimientos)).toBe(pesos(90_000));
  });
  it("anular el gasto devuelve la deuda a −300.000 (lo anulado no cuenta)", () => {
    expect(saldoDeCuenta(apertura, tarjeta, [gasto(tarjeta, pesos(110_000), true)])).toBe(apertura);
  });
});
