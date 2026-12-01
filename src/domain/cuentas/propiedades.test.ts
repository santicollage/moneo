/**
 * F5-02 · Propiedades del dominio de cuentas con fast-check (P-3, P-5, P-10). 200 corridas cada una.
 * P-1 completo y la parte de D de P-8 y P-10 se completan en F5-05 (cuando exista D).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  agregados,
  aplicar,
  cuadraElInvariante,
  decidirAjuste,
  saldoDeCuenta,
  totalesDeSaldos,
  type CuentaConSaldo,
  type EstadoCuenta,
  type MovimientoSaldo,
  type Operacion,
  type Titular,
} from "./index";

const MAX = 99_999_999_999n;
// 200 corridas por defecto; la corrida nocturna (T-1) las multiplica por 10 con PROP_NUM_RUNS=2000.
const CORRIDAS = { numRuns: Number(process.env.PROP_NUM_RUNS ?? 200) };

const PERSONAS = ["ana", "beto"] as const;
const miembros = [
  { profileId: "ana", displayName: "Ana" },
  { profileId: "beto", displayName: "Beto" },
];

const monto = fc.bigInt({ min: 1n, max: MAX });
const titular: fc.Arbitrary<Titular> = fc.oneof(
  fc.constant<Titular>({ kind: "shared" }),
  fc.constantFrom(...PERSONAS).map((profileId): Titular => ({ kind: "member", profileId })),
);

const cuentaArb = (id: string) =>
  fc.record({
    id: fc.constant(id),
    holder: titular,
    opening: fc.bigInt({ min: -MAX, max: MAX }),
    archived: fc.boolean(),
    deleted: fc.boolean(),
  });

const IDS = ["c0", "c1", "c2", "c3"];

const movimientoArb: fc.Arbitrary<MovimientoSaldo> = fc.oneof(
  // Solo combinaciones que la base permite (CHECK movement_direction_by_kind): ingreso es siempre inflow.
  fc.record({
    kind: fc.constant("income" as const),
    direction: fc.constant("inflow" as const),
    amountCents: monto,
    accountId: fc.constantFrom(...IDS),
    counterAccountId: fc.constant(null),
    voided: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("balance_adjustment" as const),
    direction: fc.constantFrom("inflow" as const, "outflow" as const),
    amountCents: monto,
    accountId: fc.constantFrom(...IDS),
    counterAccountId: fc.constant(null),
    voided: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("expense" as const),
    direction: fc.constant("outflow" as const),
    amountCents: monto,
    accountId: fc.constantFrom(...IDS),
    counterAccountId: fc.constant(null),
    voided: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("refund" as const),
    direction: fc.constant("inflow" as const),
    amountCents: monto,
    accountId: fc.constantFrom(...IDS),
    counterAccountId: fc.constant(null),
    voided: fc.boolean(),
  }),
  fc
    .record({
      kind: fc.constant("transfer" as const),
      direction: fc.constant(null),
      amountCents: monto,
      pareja: fc.uniqueArray(fc.constantFrom(...IDS), { minLength: 2, maxLength: 2 }),
      voided: fc.boolean(),
    })
    .map(({ pareja, ...resto }) => ({
      ...resto,
      accountId: pareja[0]!,
      counterAccountId: pareja[1]!,
    })),
);

const historiaArb = fc.record({
  cuentas: fc.tuple(...IDS.map(cuentaArb)),
  movimientos: fc.array(movimientoArb, { maxLength: 25 }),
});

describe("P-3", () => {
  it("P-3 [c8]: para cualquier historial, total = Σ byHolder, y byHolder siempre trae miembros + compartida", () => {
    fc.assert(
      fc.property(historiaArb, ({ cuentas, movimientos }) => {
        const conSaldo: CuentaConSaldo[] = cuentas.map((c) => ({
          id: c.id,
          holder: c.holder,
          archived: c.archived,
          deleted: c.deleted,
          balanceCents: saldoDeCuenta(c.opening, c.id, movimientos),
        }));
        const t = totalesDeSaldos(conSaldo, miembros);
        expect(t.byHolder.reduce((s, h) => s + h.balanceCents, 0n)).toBe(t.totalCents);
        expect(t.byHolder).toHaveLength(miembros.length + 1);
        expect(t.byHolder.at(-1)?.holder.kind).toBe("shared");
      }),
      CORRIDAS,
    );
  });

  it("RN-10 / M-20: una transferencia entre cuentas vivas no cambia el total", () => {
    fc.assert(
      fc.property(historiaArb, monto, ({ cuentas, movimientos }, m) => {
        const total = (movs: MovimientoSaldo[]) =>
          cuentas.reduce((s, c) => s + saldoDeCuenta(c.opening, c.id, movs), 0n);
        const t: MovimientoSaldo = {
          kind: "transfer",
          direction: null,
          amountCents: m,
          accountId: "c0",
          counterAccountId: "c1",
          voided: false,
        };
        expect(total([...movimientos, t])).toBe(total(movimientos));
      }),
      CORRIDAS,
    );
  });
});

describe("P-10", () => {
  it("P-10 [c30]: un ajuste cambia el saldo de su cuenta y E en `difference`, y no toca ingresos ni gastos netos; el descuadre cambia en `difference`", () => {
    fc.assert(
      fc.property(
        historiaArb,
        fc.constantFrom(...IDS),
        fc.bigInt({ min: -MAX, max: MAX }),
        ({ cuentas, movimientos }, id, objetivo) => {
          const cuenta = cuentas.find((c) => c.id === id)!;
          const antes = saldoDeCuenta(cuenta.opening, id, movimientos);
          const d = decidirAjuste({
            archivada: false,
            saldoActualCents: antes,
            objetivoCents: objetivo,
            esperadoCents: antes,
            maximoCents: MAX,
          });
          fc.pre(d.tipo === "crear");
          if (d.tipo !== "crear") return;
          const ajuste: MovimientoSaldo = {
            kind: "balance_adjustment",
            direction: d.direction,
            amountCents: d.montoCents,
            accountId: id,
            counterAccountId: null,
            voided: false,
          };
          const aperturas = cuentas.map((c) => ({
            id: c.id,
            openingBalanceCents: c.opening,
            deleted: c.deleted,
          }));
          const a0 = agregados(aperturas, movimientos);
          const a1 = agregados(aperturas, [...movimientos, ajuste]);
          expect(saldoDeCuenta(cuenta.opening, id, [...movimientos, ajuste]) - antes).toBe(
            d.diferenciaCents,
          );
          expect(saldoDeCuenta(cuenta.opening, id, [...movimientos, ajuste])).toBe(objetivo);
          // E cambia en `difference` solo si la cuenta existe (las borradas no entran, RN-23).
          expect(a1.entradaCents - a0.entradaCents).toBe(d.diferenciaCents);
          expect(a1.ingresosCents).toBe(a0.ingresosCents);
          expect(a1.gastosNetosCents).toBe(a0.gastosNetosCents);
          expect(a1.descuadreCents - a0.descuadreCents).toBe(d.diferenciaCents);
        },
      ),
      CORRIDAS,
    );
  });

  it("CT-08: con todo en cuentas vivas, Σ saldos = E − Σ(gastos − reembolsos) para cualquier historial", () => {
    fc.assert(
      fc.property(historiaArb, ({ cuentas, movimientos }) => {
        const vivas = cuentas.map((c) => ({ ...c, deleted: false }));
        const suma = vivas.reduce((s, c) => s + saldoDeCuenta(c.opening, c.id, movimientos), 0n);
        const a = agregados(
          vivas.map((c) => ({ id: c.id, openingBalanceCents: c.opening, deleted: false })),
          movimientos,
        );
        expect(cuadraElInvariante(suma, a)).toBe(true);
      }),
      CORRIDAS,
    );
  });
});

const estadoArb: fc.Arbitrary<EstadoCuenta> = fc
  .record({
    archived: fc.boolean(),
    balanceCents: fc.oneof(fc.constant(0n), fc.bigInt({ min: -1000n, max: 1000n })),
    movimientos: fc.nat({ max: 3 }),
    holder: titular,
  })
  // Una cuenta archivada vale 0 por construcción (RN-13): el punto de partida ya cumple P-5.
  .map((e) => ({ ...e, deleted: false, balanceCents: e.archived ? 0n : e.balanceCents }));

const operacionArb: fc.Arbitrary<Operacion> = fc.oneof(
  fc
    .record({
      objetivoCents: fc.bigInt({ min: -1000n, max: 1000n }),
      esperadoCents: fc.bigInt({ min: -1000n, max: 1000n }),
    })
    .map((x): Operacion => ({ tipo: "ajustar", ...x, maximoCents: 900n })),
  fc.constant<Operacion>({ tipo: "renombrar" }),
  fc.constant<Operacion>({ tipo: "archivar" }),
  fc
    .subarray([...PERSONAS])
    .map((m): Operacion => ({ tipo: "desarchivar", miembrosActivos: new Set(m) })),
  fc.constant<Operacion>({ tipo: "borrar" }),
);

describe("P-5 y P-13 (restringida a cuentas)", () => {
  it("P-5 [c34]: tras cualquier secuencia, toda cuenta archivada vale 0 y toda operación rechazada deja el estado igual", () => {
    fc.assert(
      fc.property(estadoArb, fc.array(operacionArb, { maxLength: 15 }), (inicial, ops) => {
        let estado = inicial;
        for (const op of ops) {
          const r = aplicar(estado, op);
          if (!r.ok) expect(r.estado).toBe(estado); // misma referencia: nada cambió
          estado = r.estado;
          if (estado.archived) expect(estado.balanceCents).toBe(0n);
          if (estado.deleted) expect(estado.movimientos).toBe(0);
        }
      }),
      CORRIDAS,
    );
  });

  it("P-5 [c34]: una cuenta borrada ya no admite ninguna operación", () => {
    fc.assert(
      fc.property(operacionArb, (op) => {
        const borrada: EstadoCuenta = {
          archived: false,
          deleted: true,
          balanceCents: 0n,
          movimientos: 0,
          holder: { kind: "shared" },
        };
        const r = aplicar(borrada, op);
        expect(r).toMatchObject({ ok: false, motivo: "not_found" });
      }),
      CORRIDAS,
    );
  });

  it("P-5 ejemplo [c34]: archivar con saldo ≠ 0 se rechaza y el saldo se conserva", () => {
    const e: EstadoCuenta = {
      archived: false,
      deleted: false,
      balanceCents: 1n,
      movimientos: 1,
      holder: { kind: "shared" },
    };
    expect(aplicar(e, { tipo: "archivar" })).toEqual({
      ok: false,
      motivo: "has_balance",
      estado: e,
    });
  });

  it("[c33] ajustar a 100 una cuenta en 0 y luego archivar: se rechaza (nunca archivada con saldo ≠ 0)", () => {
    const e: EstadoCuenta = {
      archived: false,
      deleted: false,
      balanceCents: 0n,
      movimientos: 0,
      holder: { kind: "shared" },
    };
    const r1 = aplicar(e, {
      tipo: "ajustar",
      objetivoCents: 100n,
      esperadoCents: 0n,
      maximoCents: MAX,
    });
    expect(r1.ok).toBe(true);
    expect(aplicar(r1.estado, { tipo: "archivar" })).toMatchObject({
      ok: false,
      motivo: "has_balance",
    });
    // Orden inverso: archivada primero, el ajuste se rechaza.
    const r2 = aplicar(e, { tipo: "archivar" });
    expect(r2.ok).toBe(true);
    expect(
      aplicar(r2.estado, {
        tipo: "ajustar",
        objetivoCents: 100n,
        esperadoCents: 0n,
        maximoCents: MAX,
      }),
    ).toMatchObject({ ok: false, motivo: "resource_archived" });
  });
});
