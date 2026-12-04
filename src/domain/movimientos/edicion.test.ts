/**
 * F5-04b · dominio puro de la edición de movimientos (E-30). Cada título empieza por su origen y lleva el
 * número de caso de `Claude outputs/F5-04b/casos.md`: `A-15 [c40] …`.
 */
import { describe, expect, it } from "vitest";
import {
  camposCambiados,
  esAjuste,
  fusionar,
  origenIgualDestino,
  primeraReferenciaInvalidaEnEdicion,
  referenciaGuardadaArchivada,
  type CuerpoMovimiento,
  type FotoReferencias,
} from "./index";

const gasto: CuerpoMovimiento = {
  kind: "expense",
  amountCents: 20000n,
  accountId: "a1",
  counterAccountId: null,
  categoryId: "c1",
  subcategoryId: "s1",
  occurredOn: "2026-11-10",
  note: "mercado",
};
const transferencia: CuerpoMovimiento = {
  kind: "transfer",
  amountCents: 30000n,
  accountId: "a1",
  counterAccountId: "a2",
  categoryId: null,
  subcategoryId: null,
  occurredOn: "2026-11-10",
  note: null,
};

describe("A-15 [c40] solo los ajustes quedan fuera de la edición", () => {
  it.each([
    ["balance_adjustment", true],
    ["closing_adjustment", true],
    ["income", false],
    ["expense", false],
    ["refund", false],
    ["transfer", false],
  ])("%s → %s", (kind, esperado) => {
    expect(esAjuste(kind)).toBe(esperado);
  });
});

describe("UC-15 [c33, c35, c37, c38] fusionar guardado + cambios", () => {
  it("sin cambios devuelve lo guardado", () => {
    expect(fusionar(gasto, {})).toEqual(gasto);
  });
  it("cada campo presente reemplaza al guardado y el resto se conserva", () => {
    expect(fusionar(gasto, { amountCents: 15000n })).toEqual({ ...gasto, amountCents: 15000n });
    expect(fusionar(gasto, { accountId: "a2" })).toEqual({ ...gasto, accountId: "a2" });
    expect(fusionar(gasto, { categoryId: "c2" })).toEqual({ ...gasto, categoryId: "c2" });
    expect(fusionar(gasto, { occurredOn: "2026-11-01" })).toEqual({
      ...gasto,
      occurredOn: "2026-11-01",
    });
    expect(fusionar(gasto, { note: "otra" })).toEqual({ ...gasto, note: "otra" });
    expect(fusionar(transferencia, { counterAccountId: "a3" })).toEqual({
      ...transferencia,
      counterAccountId: "a3",
    });
  });
  it("subcategoryId ausente conserva la guardada; null la quita (ausente ≠ null)", () => {
    expect(fusionar(gasto, { amountCents: 1n }).subcategoryId).toBe("s1");
    expect(fusionar(gasto, { subcategoryId: null }).subcategoryId).toBeNull();
    expect(fusionar(gasto, { subcategoryId: "s2" }).subcategoryId).toBe("s2");
  });
  it("note null (la nota vacía ya normalizada) la quita; ausente la conserva", () => {
    expect(fusionar(gasto, { note: null }).note).toBeNull();
    expect(fusionar(gasto, {}).note).toBe("mercado");
  });
  it("los ids del cambio quedan en minúscula", () => {
    const r = fusionar(gasto, { accountId: "A2", categoryId: "C2", subcategoryId: "S2" });
    expect([r.accountId, r.categoryId, r.subcategoryId]).toEqual(["a2", "c2", "s2"]);
  });
  it("kind nunca cambia", () => {
    expect(fusionar(gasto, { amountCents: 1n }).kind).toBe("expense");
  });
});

describe("A-3 / UC-15 [c33, c41] campos que cambian (los que no cambian no se auditan ni se escriben)", () => {
  it("sin cambios → ninguno", () => {
    expect(camposCambiados(gasto, {})).toEqual([]);
  });
  it("valores iguales a lo guardado → ninguno, con ids en otra capitalización y subcategoría repetida", () => {
    expect(
      camposCambiados(gasto, {
        amountCents: 20000n,
        accountId: "A1",
        categoryId: "C1",
        subcategoryId: "S1",
        occurredOn: "2026-11-10",
        note: "mercado",
      }),
    ).toEqual([]);
  });
  it("null contra null es igual (sin subcategoría ni nota)", () => {
    const sin = { ...gasto, subcategoryId: null, note: null };
    expect(camposCambiados(sin, { subcategoryId: null, note: null })).toEqual([]);
  });
  it.each([
    ["amountCents", { amountCents: 20001n }],
    ["accountId", { accountId: "a2" }],
    ["categoryId", { categoryId: "c2" }],
    ["subcategoryId", { subcategoryId: "s2" }],
    ["subcategoryId", { subcategoryId: null }],
    ["occurredOn", { occurredOn: "2026-11-09" }],
    ["note", { note: "otra" }],
    ["note", { note: null }],
  ] as const)("cambia solo %s", (campo, cambio) => {
    expect(camposCambiados(gasto, cambio)).toEqual([campo]);
  });
  it("counterAccountId cambia solo si es otra cuenta", () => {
    expect(camposCambiados(transferencia, { counterAccountId: "A2" })).toEqual([]);
    expect(camposCambiados(transferencia, { counterAccountId: "a3" })).toEqual([
      "counterAccountId",
    ]);
  });
  it("varios a la vez, en el orden fijo de la tabla (monto, cuenta, contracuenta, categoría, subcategoría, fecha, nota)", () => {
    expect(
      camposCambiados(gasto, {
        note: "x",
        occurredOn: "2026-11-01",
        subcategoryId: null,
        categoryId: "c2",
        accountId: "a2",
        amountCents: 1n,
      }),
    ).toEqual(["amountCents", "accountId", "categoryId", "subcategoryId", "occurredOn", "note"]);
  });
});

describe("RN-21 / A-10 [c42, c48, c16] referencia GUARDADA archivada, en orden y con el nombre del campo", () => {
  const ok = { accountArchived: false, counterArchived: false, categoryArchived: false };
  it("nada archivado → null", () => {
    expect(referenciaGuardadaArchivada({ kind: "expense", ...ok })).toBeNull();
    expect(referenciaGuardadaArchivada({ kind: "transfer", ...ok })).toBeNull();
  });
  it("cuenta: accountId; en una transferencia, fromAccountId", () => {
    expect(referenciaGuardadaArchivada({ kind: "expense", ...ok, accountArchived: true })).toBe(
      "accountId",
    );
    expect(referenciaGuardadaArchivada({ kind: "income", ...ok, accountArchived: true })).toBe(
      "accountId",
    );
    expect(
      referenciaGuardadaArchivada({ kind: "balance_adjustment", ...ok, accountArchived: true }),
    ).toBe("accountId");
    expect(referenciaGuardadaArchivada({ kind: "transfer", ...ok, accountArchived: true })).toBe(
      "fromAccountId",
    );
  });
  it("destino de la transferencia: toAccountId", () => {
    expect(referenciaGuardadaArchivada({ kind: "transfer", ...ok, counterArchived: true })).toBe(
      "toAccountId",
    );
  });
  it("categoría: categoryId", () => {
    expect(referenciaGuardadaArchivada({ kind: "expense", ...ok, categoryArchived: true })).toBe(
      "categoryId",
    );
  });
  it("orden: cuenta, destino, categoría", () => {
    const todo = { accountArchived: true, counterArchived: true, categoryArchived: true };
    expect(referenciaGuardadaArchivada({ kind: "transfer", ...todo })).toBe("fromAccountId");
    expect(referenciaGuardadaArchivada({ kind: "expense", ...todo })).toBe("accountId");
    expect(referenciaGuardadaArchivada({ kind: "transfer", ...todo, accountArchived: false })).toBe(
      "toAccountId",
    );
    expect(
      referenciaGuardadaArchivada({
        kind: "expense",
        ...todo,
        accountArchived: false,
        counterArchived: false,
      }),
    ).toBe("categoryId");
  });
});

describe("A-10 / RN-08 [c37, c42, c43] primera referencia inválida en una edición", () => {
  const cuentas = new Map([
    ["a1", { archived: false, openedOn: "2026-01-01" }],
    ["a2", { archived: false, openedOn: "2026-01-01" }],
    ["arch", { archived: true, openedOn: "2026-01-01" }],
  ]);
  const mercado: FotoReferencias["categoria"] = {
    archived: false,
    subcategorias: new Map([
      ["s1", { archived: false }],
      ["s-arch", { archived: true }],
    ]),
  };
  const gatos: FotoReferencias["categoria"] = { archived: false, subcategorias: new Map() };
  const foto = (categoria: FotoReferencias["categoria"]): FotoReferencias => ({
    cuentas,
    categoria,
  });

  it("sin nada nuevo y con todo válido → null", () => {
    expect(primeraReferenciaInvalidaEnEdicion(gasto, [], foto(mercado))).toBeNull();
  });
  it("cuenta nueva inexistente o archivada → accountId", () => {
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...gasto, accountId: "x" },
        ["accountId"],
        foto(mercado),
      ),
    ).toBe("accountId");
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...gasto, accountId: "arch" },
        ["accountId"],
        foto(mercado),
      ),
    ).toBe("accountId");
  });
  it("transferencia: origen nuevo → fromAccountId; destino nuevo → toAccountId", () => {
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...transferencia, accountId: "x" },
        ["accountId"],
        foto(null),
      ),
    ).toBe("fromAccountId");
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...transferencia, counterAccountId: "arch" },
        ["counterAccountId"],
        foto(null),
      ),
    ).toBe("toAccountId");
  });
  it("categoría nueva inexistente (foto null) o archivada → categoryId", () => {
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...gasto, categoryId: "x", subcategoryId: null },
        ["categoryId", "subcategoryId"],
        foto(null),
      ),
    ).toBe("categoryId");
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...gasto, categoryId: "c2", subcategoryId: null },
        ["categoryId", "subcategoryId"],
        foto({ archived: true, subcategorias: new Map() }),
      ),
    ).toBe("categoryId");
  });
  it("subcategoría NUEVA archivada, inexistente o de otra categoría → subcategoryId", () => {
    for (const id of ["s-arch", "x"]) {
      expect(
        primeraReferenciaInvalidaEnEdicion(
          { ...gasto, subcategoryId: id },
          ["subcategoryId"],
          foto(mercado),
        ),
      ).toBe("subcategoryId");
    }
  });
  it("c43: la subcategoría GUARDADA archivada (no cambia) no bloquea", () => {
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...gasto, subcategoryId: "s-arch" },
        ["amountCents"],
        foto(mercado),
      ),
    ).toBeNull();
  });
  it("c37: la subcategoría resultante debe ser de la categoría resultante aunque no sea «nueva»", () => {
    // Cambia solo la categoría y la subcategoría guardada (s1) es de Mercado, no de Gatos.
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...gasto, categoryId: "c2" },
        ["categoryId"],
        foto(gatos),
      ),
    ).toBe("subcategoryId");
    // Con subcategoría null (la quitaron) la categoría nueva sirve.
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...gasto, categoryId: "c2", subcategoryId: null },
        ["categoryId", "subcategoryId"],
        foto(gatos),
      ),
    ).toBeNull();
  });
  it("c43: una subcategoría guardada archivada de OTRA categoría tampoco pasa (no es de la resultante)", () => {
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...gasto, categoryId: "c2", subcategoryId: "s-arch" },
        ["categoryId"],
        foto(gatos),
      ),
    ).toBe("subcategoryId");
  });
  it("orden: cuenta, destino, categoría, subcategoría", () => {
    const todo = { ...gasto, accountId: "x", categoryId: "c9", subcategoryId: "x" };
    expect(
      primeraReferenciaInvalidaEnEdicion(
        todo,
        ["accountId", "categoryId", "subcategoryId"],
        foto(null),
      ),
    ).toBe("accountId");
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...todo, accountId: "a1" },
        ["accountId", "categoryId", "subcategoryId"],
        foto(null),
      ),
    ).toBe("categoryId");
    expect(
      primeraReferenciaInvalidaEnEdicion(
        { ...todo, accountId: "a1" },
        ["accountId", "categoryId", "subcategoryId"],
        foto(mercado),
      ),
    ).toBe("subcategoryId");
  });
});

describe("M-20 / c38 origen = destino sobre el resultado fusionado", () => {
  it("transferencia con la misma cuenta (sin distinguir mayúsculas) → true", () => {
    expect(origenIgualDestino({ ...transferencia, counterAccountId: "a1" })).toBe(true);
    expect(origenIgualDestino({ ...transferencia, counterAccountId: "A1" })).toBe(true);
  });
  it("transferencia con cuentas distintas → false", () => {
    expect(origenIgualDestino(transferencia)).toBe(false);
  });
  it("un gasto nunca (no tiene destino)", () => {
    expect(origenIgualDestino(gasto)).toBe(false);
  });
});
