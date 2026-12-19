// F6-02b · casos 12, 13 y 30 (U): validación del formulario de crear y cuerpo de Editar
import { describe, expect, it } from "vitest";
import { CrearCuenta, EditarCuenta } from "@/contracts/accounts";
import { cuerpoCrear, cuerpoEditar, esquemaCrear, type ValoresCrear } from "./validacion";

const HOY = "2026-12-19";
const PERFIL = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const base: ValoresCrear = {
  name: "Nu",
  type: "savings",
  holder: PERFIL,
  openedOn: HOY,
  amount: "700.000",
  mode: "tengo",
};
const probar = (parcial: Partial<ValoresCrear>) =>
  esquemaCrear(HOY).safeParse({ ...base, ...parcial });
const campos = (parcial: Partial<ValoresCrear>): string[] => {
  const r = probar(parcial);
  return r.success ? [] : r.error.issues.map((i) => String(i.path[0]));
};

describe("c12 el nombre se valida con NombreCuenta", () => {
  it("c12 vacío o solo espacios → error junto al nombre", () => {
    expect(campos({ name: "" })).toContain("name");
    expect(campos({ name: "     " })).toContain("name");
  });
  it("c12 60 caracteres pasan y 61 no", () => {
    expect(campos({ name: "a".repeat(60) })).toEqual([]);
    expect(campos({ name: "a".repeat(61) })).toContain("name");
  });
  it("c12 «  Nu  » se envía como «Nu»", () => {
    const r = probar({ name: "  Nu  " });
    expect(r.success && r.data.name).toBe("Nu");
    expect(cuerpoCrear({ ...base, name: "  Nu  " }).name).toBe("Nu");
  });
  it("c12 con caracteres de control tampoco pasa", () => {
    expect(campos({ name: "Nu\u0000x" })).toContain("name");
  });
  it("c12 los mensajes están en español, no los de zod", () => {
    const r = probar({ name: "" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toMatch(/nombre/i);
  });
});

describe("c13 la fecha", () => {
  it("c13 hoy y el 01/01/2000 pasan", () => {
    expect(campos({ openedOn: HOY })).toEqual([]);
    expect(campos({ openedOn: "2000-01-01" })).toEqual([]);
  });
  it("c13 antes del 01/01/2000 → error junto a la fecha", () => {
    expect(campos({ openedOn: "1999-12-31" })).toContain("openedOn");
  });
  it("c13 después de hoy → error junto a la fecha", () => {
    expect(campos({ openedOn: "2026-12-20" })).toContain("openedOn");
  });
  it("c13 vacía o inexistente → error junto a la fecha", () => {
    expect(campos({ openedOn: "" })).toContain("openedOn");
    expect(campos({ openedOn: "2026-02-30" })).toContain("openedOn");
  });
});

describe("el saldo y el titular", () => {
  it("el saldo con signo escrito es error junto al monto (c14)", () => {
    expect(campos({ amount: "-700.000" })).toContain("amount");
    expect(campos({ amount: "" })).toContain("amount");
  });
  it("sin titular → error junto al titular", () => {
    expect(campos({ holder: "" })).toContain("holder");
  });
});

describe("cuerpoCrear arma el cuerpo de E-20", () => {
  it("un miembro con «Debo» → saldo negativo y el contrato lo acepta", () => {
    const cuerpo = cuerpoCrear({ ...base, mode: "debo" });
    expect(cuerpo).toEqual({
      name: "Nu",
      type: "savings",
      holder: { kind: "member", profileId: PERFIL },
      openedOn: HOY,
      openingBalance: "-700000.00",
    });
    expect(CrearCuenta.safeParse(cuerpo).success).toBe(true);
  });
  it("«shared» es la compartida", () => {
    const cuerpo = cuerpoCrear({ ...base, holder: "shared", type: "credit_card" });
    expect(cuerpo.holder).toEqual({ kind: "shared" });
    expect(cuerpo.type).toBe("credit_card");
    expect(cuerpo.openingBalance).toBe("700000.00");
  });
  it("«Debo» con 0 → 0.00", () => {
    expect(cuerpoCrear({ ...base, amount: "0", mode: "debo" }).openingBalance).toBe("0.00");
  });
});

describe("c30 el cuerpo de Editar lleva solo lo que cambió", () => {
  const original = { name: "Nu", type: "savings", version: 3 } as const;
  it("c30 solo el nombre", () => {
    expect(cuerpoEditar({ name: "Nubank", type: "savings" }, original)).toEqual({
      name: "Nubank",
      version: 3,
    });
  });
  it("c30 solo el tipo", () => {
    expect(cuerpoEditar({ name: "Nu", type: "checking" }, original)).toEqual({
      type: "checking",
      version: 3,
    });
  });
  it("c30 los dos", () => {
    expect(cuerpoEditar({ name: "Nubank", type: "wallet" }, original)).toEqual({
      name: "Nubank",
      type: "wallet",
      version: 3,
    });
  });
  it("c30 sin cambios no hay cuerpo (Guardar no envía nada)", () => {
    expect(cuerpoEditar({ name: "Nu", type: "savings" }, original)).toBeNull();
  });
  it("c30 el nombre con espacios de más no cuenta como cambio", () => {
    expect(cuerpoEditar({ name: "  Nu  ", type: "savings" }, original)).toBeNull();
  });
  it("c30 el nombre se manda recortado y el contrato lo acepta", () => {
    const cuerpo = cuerpoEditar({ name: "  Nubank ", type: "savings" }, original);
    expect(cuerpo).toEqual({ name: "Nubank", version: 3 });
    expect(EditarCuenta.safeParse(cuerpo).success).toBe(true);
  });
});
