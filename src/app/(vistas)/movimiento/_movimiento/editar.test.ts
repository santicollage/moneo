// F6-03c (PR 2) · casos 22, 24 a 28, 34 y 35 (U): qué se puede editar, qué se envía y qué se decide. Todo puro.
import { describe, expect, it } from "vitest";
import { esquemaEdicionDe, type SalidaEntryContext } from "@/contracts/movements";
import { textoDeProblema, type Problema } from "../../../_cliente/api";
import {
  ANA,
  idDe,
  LEO,
  movimientoDePrueba,
} from "../../cuentas/movimientos/_movimientos/_movimiento-de-prueba";
import {
  coincide,
  contextoDeEdicion,
  cuerpoEdicion,
  decidirEditar,
  decidirTrasReleerEdicion,
  estadoDe,
  sePuedeEditar,
  tituloEditar,
  type MovimientoEditable,
} from "./editar";
import { cambiarTipo, resumen, sePuedeGuardar, type Estado } from "./formulario";

const NEQUI = idDe(11);
const NEQUI_LEO = idDe(12);
const BANCO = idDe(13);
const MERCADO = { id: idDe(31), name: "Mercado", group: "needs" as const };
const ROPA = { id: idDe(32), name: "Ropa", group: "wants" as const };
const ASEO = { id: idDe(41), name: "Aseo" };
const FRUTAS = { id: idDe(42), name: "Frutas" };
const ZAPATOS = { id: idDe(43), name: "Zapatos" };

type Parcial = Partial<MovimientoEditable>;
const editable = (parcial: Parcial & { kind: MovimientoEditable["kind"] }): MovimientoEditable => ({
  ...movimientoDePrueba(parcial),
  kind: parcial.kind,
});
const gasto = (parcial: Parcial = {}) =>
  editable({
    kind: "expense",
    category: MERCADO,
    subcategory: ASEO,
    note: "Jabón",
    version: 3,
    ...parcial,
  });
const transferencia = (parcial: Parcial = {}) =>
  editable({
    kind: "transfer",
    toAccount: { id: NEQUI_LEO, name: "Nequi" },
    toHolder: LEO,
    version: 3,
    ...parcial,
  });
const ingreso = (parcial: Parcial = {}) => editable({ kind: "income", version: 3, ...parcial });

const cuenta = (id: string, name: string, holder: typeof ANA) => ({
  id,
  name,
  type: "wallet" as const,
  holder,
  isMine: holder === ANA,
});
const CTX: SalidaEntryContext = {
  today: "2026-12-21",
  accounts: [cuenta(NEQUI, "Nequi", ANA), cuenta(NEQUI_LEO, "Nequi", LEO), cuenta(BANCO, "B", ANA)],
  categories: [
    { ...MERCADO, subcategories: [FRUTAS] },
    { ...ROPA, subcategories: [ZAPATOS] },
  ],
  recents: [],
};

describe("F6-03c c22 qué se puede editar", () => {
  it.each(["expense", "income", "refund", "transfer"] as const)("c22 un %s activo, sí", (kind) => {
    expect(sePuedeEditar(movimientoDePrueba({ kind }))).toBe(true);
  });
  it.each(["balance_adjustment", "closing_adjustment"] as const)(
    "c22 un %s no, aunque la API diga `editable: true`",
    (kind) => {
      expect(sePuedeEditar(movimientoDePrueba({ kind, editable: true }))).toBe(false);
    },
  );
  it("c22 anulado o en solo lectura, no", () => {
    expect(sePuedeEditar(gasto({ voided: true }))).toBe(false);
    expect(sePuedeEditar(gasto({ editable: false, readOnlyReason: "account_archived" }))).toBe(
      false,
    );
  });
});

describe("F6-03c c24 el título", () => {
  it.each([
    ["expense", "Editar gasto"],
    ["income", "Editar ingreso"],
    ["refund", "Editar reembolso"],
    ["transfer", "Editar transferencia"],
  ] as const)("c24 %s", (kind, titulo) => {
    expect(tituloEditar(kind)).toBe(titulo);
  });
});

describe("F6-03c c25 los campos traen lo guardado", () => {
  it("c25 un gasto con todo", () => {
    expect(estadoDe(gasto({ amount: "12350.50" }))).toEqual({
      tipo: "gasto",
      monto: "12.350,50",
      categoria: { id: MERCADO.id, sub: ASEO.id },
      cuenta: NEQUI,
      hacia: null,
      fecha: "2026-12-20",
      nota: "Jabón",
    });
  });
  it("c25 un reembolso sin subcategoría ni nota", () => {
    const m = gasto({ kind: "refund", subcategory: undefined, note: null });
    expect(estadoDe(m)).toMatchObject({
      tipo: "reembolso",
      categoria: { id: MERCADO.id, sub: null },
      nota: "",
    });
  });
  it("c25 una transferencia (Desde y Hacia) y un ingreso", () => {
    expect(estadoDe(transferencia())).toMatchObject({
      tipo: "transferir",
      categoria: null,
      cuenta: NEQUI,
      hacia: NEQUI_LEO,
    });
    expect(estadoDe(ingreso())).toMatchObject({
      tipo: "ingreso",
      categoria: null,
      cuenta: NEQUI,
      hacia: null,
    });
  });
});

describe("F6-03c c26 la subcategoría archivada que el movimiento tiene guardada", () => {
  it("c26 sale como «Aseo (archivada)» solo en su categoría y deja guardar", () => {
    const ctx = contextoDeEdicion(CTX, gasto());
    expect(ctx.categories).toEqual([
      { ...MERCADO, subcategories: [FRUTAS, { id: ASEO.id, name: "Aseo (archivada)" }] },
      { ...ROPA, subcategories: [ZAPATOS] },
    ]);
    expect(sePuedeGuardar(estadoDe(gasto()), CTX)).toBe(false);
    expect(sePuedeGuardar(estadoDe(gasto()), ctx)).toBe(true);
    expect(resumen(estadoDe(gasto()), ctx)).toContain("Mercado › Aseo (archivada)");
    // No cambia lo que llegó de E-28.
    expect(CTX.categories[0]?.subcategories).toEqual([FRUTAS]);
  });
  it("c26 una subcategoría activa, o ninguna, no añade nada", () => {
    expect(contextoDeEdicion(CTX, gasto({ subcategory: FRUTAS }))).toEqual(CTX);
    expect(contextoDeEdicion(CTX, gasto({ subcategory: undefined }))).toEqual(CTX);
    expect(contextoDeEdicion(CTX, transferencia())).toEqual(CTX);
  });
  it("c26 cambiar solo el monto no manda `subcategoryId`; quitarla o cambiarla, sí", () => {
    const m = gasto();
    const e = estadoDe(m);
    expect(cuerpoEdicion({ ...e, monto: "50.000" }, m)).toEqual({ version: 3, amount: "50000.00" });
    const sub = (s: string | null) =>
      cuerpoEdicion({ ...e, categoria: { id: MERCADO.id, sub: s } }, m);
    expect(sub(null)).toEqual({ version: 3, subcategoryId: null });
    expect(sub(FRUTAS.id)).toEqual({ version: 3, subcategoryId: FRUTAS.id });
  });
});

describe("F6-03c c27 el cuerpo de E-30: `version` y solo lo que cambió", () => {
  const con = (m: ReturnType<typeof gasto>, cambio: Partial<Estado>) =>
    cuerpoEdicion({ ...estadoDe(m), ...cambio }, m);

  it("c27 y c28 sin cambios no hay cuerpo", () => {
    for (const m of [gasto(), transferencia(), ingreso(), gasto({ kind: "refund" })]) {
      expect(con(m, {})).toBeNull();
    }
  });
  it("c27 otra forma de escribir lo mismo no es un cambio", () => {
    expect(con(gasto(), { monto: "45000" })).toBeNull();
    expect(con(gasto(), { monto: " $ 45.000,00 " })).toBeNull();
    expect(con(gasto(), { nota: "  Jabón  " })).toBeNull();
    expect(con(gasto({ note: null }), { nota: "   " })).toBeNull();
  });
  it("c27 cada campo va solo", () => {
    expect(con(gasto(), { monto: "45.000,01" })).toEqual({ version: 3, amount: "45000.01" });
    expect(con(gasto(), { fecha: "2026-12-19" })).toEqual({ version: 3, occurredOn: "2026-12-19" });
    expect(con(gasto(), { nota: " Papel " })).toEqual({ version: 3, note: "Papel" });
    expect(con(gasto(), { cuenta: BANCO })).toEqual({ version: 3, accountId: BANCO });
    expect(con(ingreso(), { cuenta: BANCO })).toEqual({ version: 3, accountId: BANCO });
  });
  it('c27 borrar la nota manda `""`, no `null`', () => {
    expect(con(gasto(), { nota: "" })).toEqual({ version: 3, note: "" });
    expect(con(gasto(), { nota: "  " })).toEqual({ version: 3, note: "" });
  });
  it("c27 cambiar de categoría con subcategoría guardada y sin elegir otra manda `subcategoryId: null`", () => {
    expect(con(gasto(), { categoria: { id: ROPA.id, sub: null } })).toEqual({
      version: 3,
      categoryId: ROPA.id,
      subcategoryId: null,
    });
    expect(con(gasto(), { categoria: { id: ROPA.id, sub: ZAPATOS.id } })).toEqual({
      version: 3,
      categoryId: ROPA.id,
      subcategoryId: ZAPATOS.id,
    });
    expect(
      con(gasto({ subcategory: undefined }), { categoria: { id: ROPA.id, sub: null } }),
    ).toEqual({ version: 3, categoryId: ROPA.id });
  });
  it("c27 una transferencia usa `fromAccountId` y `toAccountId`", () => {
    expect(con(transferencia(), { cuenta: BANCO })).toEqual({ version: 3, fromAccountId: BANCO });
    expect(con(transferencia(), { hacia: BANCO })).toEqual({ version: 3, toAccountId: BANCO });
  });
  it("c27 la `version` es la de la base", () => {
    expect(con(gasto({ version: 8 }), { nota: "x" })).toEqual({ version: 8, note: "x" });
  });
  it("c27 todo cuerpo pasa `esquemaEdicionDe(kind)`, también con todo cambiado", () => {
    const comun = { monto: "1", fecha: "2026-12-01", nota: "", cuenta: BANCO };
    const casos = [
      [gasto(), { ...comun, categoria: { id: ROPA.id, sub: null } }, 6],
      [gasto({ kind: "refund" }), { ...comun, categoria: { id: ROPA.id, sub: ZAPATOS.id } }, 6],
      [ingreso({ note: "x" }), comun, 4],
      [transferencia({ note: "x" }), { ...comun, hacia: NEQUI }, 5],
    ] as const;
    for (const [m, cambio, campos] of casos) {
      const cuerpo = con(m, cambio);
      expect(Object.keys(cuerpo ?? {})).toHaveLength(campos + 1);
      expect(esquemaEdicionDe(m.kind).safeParse(cuerpo).success, m.kind).toBe(true);
    }
  });
  it("c27 un estado que no es del tipo del movimiento es un error nuestro: no sale", () => {
    expect(() =>
      cuerpoEdicion({ ...cambiarTipo(estadoDe(gasto()), "ingreso"), monto: "x" }, gasto()),
    ).toThrow();
  });
});

const falla = (code: string, status: number, extra: Partial<Problema> = {}) => ({
  ok: false as const,
  problema: { code, status, ...extra } as Problema,
});

describe("F6-03c c34 la decisión tras E-30", () => {
  it("c34 200: guardado", () => {
    expect(decidirEditar({ ok: true })).toEqual({ tipo: "guardado" });
  });
  it("c34 se guardó pero no se pudo leer", () => {
    expect(decidirEditar(falla("respuesta_inesperada", 200, { guardado: true }))).toEqual({
      tipo: "guardado_sin_detalle",
    });
  });
  it.each([
    ["sin_respuesta", 0],
    ["busy", 503],
    ["internal", 500],
    ["respuesta_inesperada", 502],
    ["version_conflict", 409],
    ["already_voided", 409],
    ["resource_archived", 409],
    ["not_editable", 409],
    ["not_found", 404],
  ])("c34 %s (%i): comprobar", (code, status) => {
    expect(decidirEditar(falla(code, status))).toEqual({ tipo: "comprobar" });
  });
  it.each([
    ["accountId", "Esa cuenta ya no está disponible. Elige otra."],
    ["fromAccountId", "Esa cuenta ya no está disponible. Elige otra."],
    ["toAccountId", "Esa cuenta ya no está disponible. Elige otra."],
    ["categoryId", "Esa categoría ya no está disponible. Elige otra."],
    ["subcategoryId", "Esa subcategoría ya no está disponible. Elige otra."],
  ])("c34 invalid_reference en %s: error en su campo", (field, texto) => {
    expect(decidirEditar(falla("invalid_reference", 422, { field }))).toEqual({
      tipo: "campo",
      campo: field,
      texto,
    });
  });
  it("c34 date_out_of_range: error en la fecha", () => {
    expect(decidirEditar(falla("date_out_of_range", 422))).toEqual({
      tipo: "campo",
      campo: "occurredOn",
      texto: "La fecha tiene que estar entre la apertura de la cuenta y hoy.",
    });
  });
  it("c34 401: sesión; otro: su texto global", () => {
    expect(decidirEditar(falla("unauthenticated", 401))).toEqual({ tipo: "sesion" });
    for (const p of [falla("forbidden", 403), falla("validation_error", 400)]) {
      expect(decidirEditar(p)).toEqual({ tipo: "error", texto: textoDeProblema(p.problema) });
    }
  });
});

describe("F6-03c c35 lo enviado coincide con lo leído", () => {
  const leido = gasto({ amount: "50000.00", note: null, version: 4 });
  it("c35 coincide campo por campo, y lo no enviado no importa", () => {
    expect(coincide({ version: 3, amount: "50000.00" }, leido)).toBe(true);
    expect(coincide({ version: 3, note: "" }, leido)).toBe(true);
    expect(
      coincide(
        {
          version: 3,
          occurredOn: leido.occurredOn,
          accountId: NEQUI,
          categoryId: MERCADO.id,
          subcategoryId: ASEO.id,
        },
        leido,
      ),
    ).toBe(true);
    expect(coincide({ version: 3, subcategoryId: null }, gasto({ subcategory: undefined }))).toBe(
      true,
    );
    expect(
      coincide({ version: 3, fromAccountId: NEQUI, toAccountId: NEQUI_LEO }, transferencia()),
    ).toBe(true);
  });
  it.each([
    ["amount", { amount: "50000.01" }],
    ["occurredOn", { occurredOn: "2026-12-01" }],
    ["note", { note: "otra" }],
    ["accountId", { accountId: BANCO }],
    ["categoryId", { categoryId: ROPA.id }],
    ["subcategoryId", { subcategoryId: FRUTAS.id }],
    ["subcategoryId null", { subcategoryId: null }],
  ])("c35 si %s no coincide, no coincide", (_, cambio) => {
    expect(coincide({ version: 3, ...cambio }, leido)).toBe(false);
    // Aunque lo demás sí.
    expect(coincide({ version: 3, amount: "50000.00", ...cambio }, leido)).toBe(false);
  });
  it("c35 las dos cuentas de una transferencia", () => {
    expect(coincide({ version: 3, fromAccountId: BANCO }, transferencia())).toBe(false);
    expect(coincide({ version: 3, toAccountId: BANCO }, transferencia())).toBe(false);
  });
});

describe("F6-03c c35 la decisión tras releer con E-27", () => {
  const cuerpo = { version: 3, amount: "50000.00", categoryId: ROPA.id };
  const guardado = { amount: "50000.00", category: ROPA };
  const decidir = (parcial: Parcial) =>
    decidirTrasReleerEdicion({ ok: true, movimiento: gasto(parcial) }, cuerpo);

  it("c35 401, 404 y cualquier otro fallo", () => {
    expect(decidirTrasReleerEdicion(falla("unauthenticated", 401), cuerpo)).toEqual({
      tipo: "sesion",
    });
    expect(decidirTrasReleerEdicion(falla("not_found", 404), cuerpo)).toEqual({
      tipo: "no_existe",
    });
    for (const p of [
      falla("internal", 500),
      falla("sin_respuesta", 0),
      falla("busy", 503),
      falla("forbidden", 403),
    ]) {
      expect(decidirTrasReleerEdicion(p, cuerpo)).toEqual({ tipo: "no_se_sabe" });
    }
  });
  it("c35 anulado o en solo lectura manda sobre la `version`, también si lo enviado coincide", () => {
    for (const version of [3, 4]) {
      expect(decidir({ version, voided: true, ...guardado })).toEqual({ tipo: "ya_no_editable" });
      expect(
        decidir({ version, editable: false, readOnlyReason: "account_archived", ...guardado }),
      ).toEqual({ tipo: "ya_no_editable" });
    }
  });
  it("c35 otra `version` y todo coincide: guardado", () => {
    expect(decidir({ version: 4, ...guardado })).toEqual({ tipo: "guardado" });
  });
  it("c35 la misma `version`: no se guardó, aunque lo leído coincida", () => {
    const igual = {
      tipo: "igual",
      texto: "Los cambios no aparecen guardados. Puedes guardar otra vez: no se aplican dos veces.",
    };
    expect(decidir({ version: 3 })).toEqual(igual);
    expect(decidir({ version: 3, ...guardado })).toEqual(igual);
  });
  it("c35 otra `version` y algo no coincide: conflicto", () => {
    const conflicto = {
      tipo: "conflicto",
      texto:
        "Este movimiento cambió mientras lo editabas. Estos son los datos de ahora; tus cambios no se guardaron.",
    };
    expect(decidir({ version: 4 })).toEqual(conflicto);
    expect(decidir({ version: 4, amount: "50000.00" })).toEqual(conflicto);
    expect(decidir({ version: 4, category: ROPA })).toEqual(conflicto);
  });
});
