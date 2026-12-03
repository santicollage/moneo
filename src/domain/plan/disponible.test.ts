/**
 * F5-03 · D(c, p), el disponible de una categoría (D1): caso 16 de `Claude outputs/F5-03/casos.md`.
 * La gemela SQL es `disponibleCategoria` de `plan.repo.ts`; el diferencial está en `categorias.test.ts` (caso 19).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  disponible,
  primerDiaDelMesSiguiente,
  type AsignacionDominio,
  type MovimientoDominio,
} from "./disponible";

const A = (periodo: string, centavos: number): AsignacionDominio => ({
  periodo,
  centavos: BigInt(centavos),
});
const mov = (
  kind: "expense" | "refund",
  centavos: number,
  occurredOn: string,
  o: Partial<MovimientoDominio> = {},
): MovimientoDominio => ({
  kind,
  amountCents: BigInt(centavos),
  occurredOn,
  voided: false,
  cuentaBorrada: false,
  contraCuentaBorrada: false,
  ...o,
});

const OCT = "2026-10-01";
const NOV = "2026-11-01";

describe("RN-04 [c16] arrastre de D", () => {
  it("RN-04 [c16]: A(oct) 100, G(oct) 150 y A(nov) 80 → D(nov) = 30 (usa todo lo anterior, no solo el mes)", () => {
    expect(
      disponible([A(OCT, 10000), A(NOV, 8000)], [mov("expense", 15000, "2026-10-20")], NOV),
    ).toBe(3000n);
  });

  it("RN-04 [c16]: D de octubre solo cuenta octubre y antes; las asignaciones y gastos de noviembre no entran", () => {
    const asig = [A(OCT, 10000), A(NOV, 8000)];
    const movs = [mov("expense", 15000, "2026-10-20"), mov("expense", 999, "2026-11-02")];
    expect(disponible(asig, movs, OCT)).toBe(-5000n);
    expect(disponible(asig, movs, NOV)).toBe(2001n);
  });

  it("RN-04 [c16]: el último día del mes entra y el primero del siguiente no", () => {
    expect(disponible([], [mov("expense", 100, "2026-10-31")], OCT)).toBe(-100n);
    expect(disponible([], [mov("expense", 100, "2026-11-01")], OCT)).toBe(0n);
    expect(disponible([], [mov("expense", 100, "2026-11-01")], NOV)).toBe(-100n);
  });

  it("RN-04 [c16]: los reembolsos restan del gasto (suben D) y un reembolso mayor que los gastos deja D por encima de lo asignado", () => {
    expect(
      disponible(
        [A(OCT, 20000)],
        [mov("expense", 5000, "2026-10-02"), mov("refund", 8000, "2026-10-03")],
        OCT,
      ),
    ).toBe(23000n);
  });

  it("ADR-006 [c16]: los movimientos anulados y los de cuentas borradas no cuentan", () => {
    const movs = [
      mov("expense", 4000, "2026-10-02", { voided: true }),
      mov("expense", 6000, "2026-10-02", { cuentaBorrada: true }),
      mov("expense", 7000, "2026-10-02", { contraCuentaBorrada: true }),
      mov("expense", 1000, "2026-10-02"),
    ];
    expect(disponible([A(OCT, 10000)], movs, OCT)).toBe(9000n);
  });

  it("solo gastos y reembolsos cuentan: un ingreso o una transferencia con categoría no mueven D", () => {
    const otro: MovimientoDominio = { ...mov("expense", 5000, "2026-10-02"), kind: "income" };
    expect(disponible([A(OCT, 100)], [otro], OCT)).toBe(100n);
  });

  it("P · los movimientos anulados o de cuentas borradas nunca cambian D, y el orden de entrada tampoco", () => {
    const caso = fc.record({
      asig: fc.array(
        fc.record({
          periodo: fc.constantFrom("2026-08-01", OCT, NOV, "2026-12-01"),
          centavos: fc.bigInt({ min: -1_000_000n, max: 1_000_000n }),
        }),
        { maxLength: 6 },
      ),
      movs: fc.array(
        fc.record({
          kind: fc.constantFrom("expense" as const, "refund" as const),
          amountCents: fc.bigInt({ min: 1n, max: 1_000_000n }),
          occurredOn: fc.constantFrom(
            "2026-09-15",
            "2026-10-31",
            "2026-11-01",
            "2026-11-30",
            "2026-12-01",
          ),
          voided: fc.boolean(),
          cuentaBorrada: fc.boolean(),
          contraCuentaBorrada: fc.boolean(),
        }),
        { maxLength: 8 },
      ),
    });
    fc.assert(
      fc.property(caso, ({ asig, movs }) => {
        const d = disponible(asig, movs, NOV);
        const vivos = movs.filter((x) => !x.voided && !x.cuentaBorrada && !x.contraCuentaBorrada);
        expect(disponible(asig, vivos, NOV)).toBe(d);
        expect(disponible([...asig].reverse(), [...movs].reverse(), NOV)).toBe(d);
        expect(typeof d).toBe("bigint");
      }),
    );
  });
});

describe("primerDiaDelMesSiguiente", () => {
  it("pasa de mes y de año", () => {
    expect(primerDiaDelMesSiguiente("2026-10-01")).toBe("2026-11-01");
    expect(primerDiaDelMesSiguiente("2026-12-01")).toBe("2027-01-01");
    expect(primerDiaDelMesSiguiente("2026-01-01")).toBe("2026-02-01");
  });
});
