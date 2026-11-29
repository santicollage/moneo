// F5-01 · La traducción de M-18 solo reconoce el índice pedido (nunca «cualquier 23505»).
import { describe, expect, it } from "vitest";
import { esViolacionUnica } from "./violaciones";

const INDICE = "membership_one_active_per_profile";

describe("esViolacionUnica", () => {
  it("Prisma 7 + adaptador: P2002 con la causa del adaptador", () => {
    const err = {
      code: "P2002",
      meta: {
        driverAdapterError: { cause: { originalCode: "23505", constraint: { index: INDICE } } },
      },
    };
    expect(esViolacionUnica(err, INDICE)).toBe(true);
  });

  it("pg directo: 23505 con constraint", () => {
    expect(esViolacionUnica({ code: "23505", constraint: INDICE }, INDICE)).toBe(true);
  });

  it("otro índice único no cuenta", () => {
    expect(esViolacionUnica({ code: "23505", constraint: "otro_indice" }, INDICE)).toBe(false);
  });

  it("otro error con el mismo nombre en constraint no cuenta (23503, FK)", () => {
    expect(esViolacionUnica({ code: "23503", constraint: INDICE }, INDICE)).toBe(false);
  });

  it("valores raros no lanzan", () => {
    for (const v of [null, undefined, 1, "x", {}, { code: "P2002" }]) {
      expect(esViolacionUnica(v, INDICE)).toBe(false);
    }
  });
});
