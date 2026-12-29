// F6-03a · casos 4, 6, 8 a 11, 20 a 23, 27, 37 y 49 (U): el estado del formulario, qué falta y el cuerpo de E-29.
import { describe, expect, it } from "vitest";
import { NuevoMovimiento, type SalidaEntryContext } from "@/contracts/movements";
import {
  cambiarTipo,
  cuerpoDe,
  elegirDesde,
  errorFecha,
  errorMonto,
  errorNota,
  estadoInicial,
  faltantes,
  hayAlgoEscrito,
  leerParametros,
  categoriaDelEnlace,
  fechaDeOpcion,
  opcionFecha,
  quitarCampo,
  resumen,
  sePuedeGuardar,
  textoFalta,
  textoOtroMes,
  type Estado,
} from "./formulario";

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const NEQUI = id(1);
const BANCO = id(2);
const COMUN = id(3);
const MERCADO = id(4);
const ASEO = id(5);
const ARRIENDO = id(6);
const HOY = "2026-12-21";
const persona = (n: number, displayName: string) => ({
  kind: "member" as const,
  profileId: id(n),
  displayName,
});
const CTX: SalidaEntryContext = {
  today: HOY,
  accounts: [
    { id: NEQUI, name: "Nequi", type: "wallet", holder: persona(7, "Ana"), isMine: true },
    { id: BANCO, name: "Bancolombia", type: "savings", holder: persona(8, "Leo"), isMine: false },
    { id: COMUN, name: "Casa", type: "savings", holder: { kind: "shared" }, isMine: false },
  ],
  categories: [
    { id: MERCADO, name: "Mercado", group: "needs", subcategories: [{ id: ASEO, name: "Aseo" }] },
    { id: ARRIENDO, name: "Arriendo", group: "needs", subcategories: [] },
  ],
  recents: [],
};
const base: Estado = { ...estadoInicial("gasto", null), fecha: HOY };
const completo: Estado = {
  ...base,
  monto: "23.500",
  cuenta: NEQUI,
  categoria: { id: MERCADO, sub: ASEO },
};

describe("c4 y c6 lo que viene elegido al abrir", () => {
  it("c6 sin parámetros: Gasto, sin cuenta ni categoría, aunque haya una sola cuenta", () => {
    expect(estadoInicial("gasto", null)).toEqual({
      tipo: "gasto",
      monto: "",
      categoria: null,
      cuenta: null,
      hacia: null,
      fecha: null,
      nota: "",
    });
    const una = { ...CTX, accounts: CTX.accounts.slice(0, 1) };
    expect(faltantes(base, una)).toContain("cuenta");
  });
  it("c4 ?tipo y ?cuenta: un valor desconocido se ignora", () => {
    const leer = (q: string) => leerParametros(new URLSearchParams(q));
    expect(leer("")).toEqual({ tipo: "gasto", cuenta: null, categoria: null });
    expect(leer(`tipo=transferir&cuenta=${NEQUI}`)).toEqual({
      tipo: "transferir",
      cuenta: NEQUI,
      categoria: null,
    });
    expect(leer("tipo=ingreso").tipo).toBe("ingreso");
    expect(leer("tipo=reembolso").tipo).toBe("reembolso");
    expect(leer("tipo=toString&cuenta=hola")).toEqual({
      tipo: "gasto",
      cuenta: null,
      categoria: null,
    });
  });
});

describe("c8 qué falta y cuándo se puede guardar", () => {
  it("c8 vacío: «Falta: monto, categoría, cuenta», en ese orden", () => {
    expect(textoFalta(faltantes(base, CTX))).toBe("Falta: monto, categoría, cuenta");
  });
  it("c8 solo lo que falte", () => {
    expect(textoFalta(faltantes({ ...completo, monto: "  " }, CTX))).toBe("Falta: monto");
    expect(textoFalta(faltantes({ ...completo, categoria: null }, CTX))).toBe("Falta: categoría");
    expect(textoFalta(faltantes({ ...completo, cuenta: null }, CTX))).toBe("Falta: cuenta");
    expect(faltantes(completo, CTX)).toEqual([]);
    expect(textoFalta([])).toBeNull();
  });
  it("c8 Ingreso no pide categoría; Reembolso sí", () => {
    expect(faltantes({ ...base, tipo: "ingreso" }, CTX)).toEqual(["monto", "cuenta"]);
    expect(faltantes({ ...base, tipo: "reembolso" }, CTX)).toEqual([
      "monto",
      "categoría",
      "cuenta",
    ]);
  });
  it("c8 Transferir pide monto, cuenta de origen y cuenta de destino", () => {
    expect(textoFalta(faltantes({ ...base, tipo: "transferir" }, CTX))).toBe(
      "Falta: monto, cuenta de origen, cuenta de destino",
    );
  });
  it("c8 una cuenta o categoría que E-28 ya no trae cuenta como faltante", () => {
    expect(faltantes({ ...completo, cuenta: id(9) }, CTX)).toEqual(["cuenta"]);
    expect(faltantes({ ...completo, categoria: { id: id(9), sub: null } }, CTX)).toEqual([
      "categoría",
    ]);
  });
  it("c8 «Guardar» está inactivo si falta algo o hay un dato inválido", () => {
    expect(sePuedeGuardar(completo, CTX)).toBe(true);
    expect(sePuedeGuardar({ ...completo, cuenta: null }, CTX)).toBe(false);
    expect(sePuedeGuardar({ ...completo, monto: "0" }, CTX)).toBe(false);
    expect(sePuedeGuardar({ ...completo, nota: "x".repeat(141) }, CTX)).toBe(false);
    expect(sePuedeGuardar({ ...completo, fecha: "2026-12-22" }, CTX)).toBe(false);
    expect(sePuedeGuardar({ ...completo, fecha: "" }, CTX)).toBe(false);
    expect(sePuedeGuardar({ ...completo, categoria: { id: MERCADO, sub: id(9) } }, CTX)).toBe(
      false,
    );
    expect(sePuedeGuardar(completo, undefined)).toBe(false);
  });
});

describe("c9 cambiar de tipo", () => {
  const lleno: Estado = { ...completo, nota: "con nota", fecha: "2026-12-20" };
  it("c9 conserva monto, fecha y nota en cualquier cambio", () => {
    for (const tipo of ["ingreso", "transferir", "reembolso", "gasto"] as const) {
      expect(cambiarTipo(lleno, tipo)).toMatchObject({
        tipo,
        monto: "23.500",
        nota: "con nota",
        fecha: "2026-12-20",
      });
    }
  });
  it("c9 entre Gasto, Ingreso y Reembolso conserva la cuenta", () => {
    expect(cambiarTipo(lleno, "ingreso").cuenta).toBe(NEQUI);
    expect(cambiarTipo(lleno, "reembolso").cuenta).toBe(NEQUI);
  });
  it("c9 hacia Transferir la cuenta pasa a «Desde»; al volver, «Desde» pasa a la cuenta", () => {
    const t = cambiarTipo(lleno, "transferir");
    expect(cuerpoDe({ ...t, hacia: BANCO })).toMatchObject({
      fromAccountId: NEQUI,
      toAccountId: BANCO,
    });
    const vuelta = cambiarTipo({ ...t, cuenta: COMUN, hacia: BANCO }, "ingreso");
    expect(vuelta.cuenta).toBe(COMUN);
    expect(vuelta.hacia).toBeNull();
  });
  it("c9 Gasto ↔ Reembolso conserva categoría y subcategoría", () => {
    const r = cambiarTipo(lleno, "reembolso");
    expect(r.categoria).toEqual({ id: MERCADO, sub: ASEO });
    expect(cambiarTipo(r, "gasto").categoria).toEqual({ id: MERCADO, sub: ASEO });
  });
  it("c9 hacia Ingreso o Transferir se quitan y no reaparecen al volver", () => {
    for (const medio of ["ingreso", "transferir"] as const) {
      const m = cambiarTipo(lleno, medio);
      expect(m.categoria).toBeNull();
      expect(cambiarTipo(m, "gasto").categoria).toBeNull();
    }
  });
});

describe("c10 el monto", () => {
  it("c10 vacío no muestra error", () => {
    expect(errorMonto("")).toBeNull();
    expect(errorMonto("  ")).toBeNull();
  });
  it.each([
    ["0", "Debe ser mayor que cero."],
    ["-500", "Escribe un monto válido, por ejemplo 23.500."],
    ["12 500", "Escribe un monto válido, por ejemplo 23.500."],
    ["1.000.000.000", "Supera el máximo permitido."],
  ])("c10 «%s» → «%s»", (texto, esperado) => {
    expect(errorMonto(texto)).toBe(esperado);
  });
  it.each(["23.500", "999.999.999,99", "0,01", "$ 1.500"])("c10 «%s» es válido", (texto) => {
    expect(errorMonto(texto)).toBeNull();
  });
});

describe("c11 la nota", () => {
  it("c11 140 pasan y 141 no; los espacios de los bordes no cuentan", () => {
    expect(errorNota("x".repeat(140))).toBeNull();
    expect(errorNota(` ${"x".repeat(140)} `)).toBeNull();
    expect(errorNota("x".repeat(141))).toBe("Usa 140 caracteres o menos.");
  });
  it("c11 de solo espacios no se envía", () => {
    expect(errorNota("   ")).toBeNull();
    expect(cuerpoDe({ ...completo, nota: "   " })).not.toHaveProperty("note");
  });
  it("c11 un carácter de control es un error, no un envío", () => {
    expect(errorNota("a\u0000b")).toBe("La nota tiene caracteres que no se pueden usar.");
  });
});

describe("c18 «Desde» y «Hacia»", () => {
  const t: Estado = { ...base, tipo: "transferir", cuenta: NEQUI, hacia: BANCO };
  it("c18 si «Desde» pasa a la de «Hacia», «Hacia» queda vacío; si no, se conserva", () => {
    expect(elegirDesde(t, BANCO)).toMatchObject({ cuenta: BANCO, hacia: null });
    expect(elegirDesde(t, COMUN)).toMatchObject({ cuenta: COMUN, hacia: BANCO });
  });
});

describe("c20 a c22 la fecha", () => {
  it("c20 «Hoy» y «Ayer» salen del `today` de E-28", () => {
    // Lejos del día en que corre la prueba: con el reloj del teléfono daría otra cosa.
    expect(fechaDeOpcion("hoy", "2026-12-01")).toBe("2026-12-01");
    expect(fechaDeOpcion("ayer", "2026-12-01")).toBe("2026-11-30");
    expect(opcionFecha("2026-12-01", "2026-12-01")).toBe("hoy");
    expect(opcionFecha("2026-11-30", "2026-12-01")).toBe("ayer");
    expect(opcionFecha("2026-11-29", "2026-12-01")).toBe("otra");
    // Trampa 2: si cambia el día, la fecha no se mueve y el chip se recalcula.
    expect(opcionFecha("2026-12-21", "2026-12-22")).toBe("ayer");
  });
  it("c21 una fecha futura, vacía o anterior a 2000 es un error", () => {
    expect(errorFecha("2026-12-22", HOY)).toBe("La fecha no puede ser después de hoy.");
    expect(errorFecha("", HOY)).toBe("Escribe una fecha válida.");
    expect(errorFecha("1999-12-31", HOY)).toBe("La fecha no puede ser antes del 01/01/2000.");
    expect(errorFecha("2000-01-01", HOY)).toBeNull();
    expect(errorFecha(HOY, HOY)).toBeNull();
    expect(errorFecha(null, HOY)).toBeNull();
  });
  it("c22 solo si cae en otro mes: «Quedará en noviembre 2026.»", () => {
    expect(textoOtroMes("2026-11-30", "2026-12-01")).toBe("Quedará en noviembre 2026.");
    expect(textoOtroMes("2025-12-21", HOY)).toBe("Quedará en diciembre 2025.");
    expect(textoOtroMes("2026-12-01", HOY)).toBeNull();
    expect(textoOtroMes("2026-12-22", HOY)).toBeNull();
    expect(textoOtroMes("2027-01-01", HOY)).toBeNull();
    expect(textoOtroMes("", HOY)).toBeNull();
  });
});

describe("c23 el resumen", () => {
  it("c23 gasto con subcategoría, ayer", () => {
    expect(resumen({ ...completo, fecha: "2026-12-20" }, CTX)).toBe(
      "Mercado › Aseo · Nequi (Ana) · Ayer, 20/12/2026",
    );
  });
  it("c23 transferencia, hoy", () => {
    const t: Estado = { ...completo, tipo: "transferir", categoria: null, hacia: BANCO };
    expect(resumen(t, CTX)).toBe("Nequi (Ana) → Bancolombia (Leo) · Hoy, 21/12/2026");
  });
  it("c23 ingreso en una compartida, otra fecha; y gasto sin subcategoría", () => {
    expect(
      resumen(
        { ...completo, tipo: "ingreso", categoria: null, cuenta: COMUN, fecha: "2026-12-01" },
        CTX,
      ),
    ).toBe("Casa (Compartida) · 01/12/2026");
    expect(resumen({ ...completo, categoria: { id: MERCADO, sub: null } }, CTX)).toBe(
      "Mercado · Nequi (Ana) · Hoy, 21/12/2026",
    );
  });
});

describe("c27 los cuerpos de E-29", () => {
  it("c27 gasto y reembolso", () => {
    for (const [tipo, kind] of [
      ["gasto", "expense"],
      ["reembolso", "refund"],
    ] as const) {
      const cuerpo = cuerpoDe({ ...completo, tipo, nota: " pan " });
      expect(cuerpo).toEqual({
        kind,
        amount: "23500.00",
        accountId: NEQUI,
        categoryId: MERCADO,
        subcategoryId: ASEO,
        occurredOn: HOY,
        note: "pan",
      });
      expect(NuevoMovimiento.safeParse(cuerpo).success).toBe(true);
    }
  });
  it("c27 ingreso sin categoría y transferencia con sus dos cuentas", () => {
    const ingreso = cuerpoDe(cambiarTipo(completo, "ingreso"));
    expect(ingreso).toEqual({
      kind: "income",
      amount: "23500.00",
      accountId: NEQUI,
      occurredOn: HOY,
    });
    const transferencia = cuerpoDe({ ...cambiarTipo(completo, "transferir"), hacia: BANCO });
    expect(transferencia).toEqual({
      kind: "transfer",
      amount: "23500.00",
      fromAccountId: NEQUI,
      toAccountId: BANCO,
      occurredOn: HOY,
    });
    for (const c of [ingreso, transferencia]) {
      expect(NuevoMovimiento.safeParse(c).success).toBe(true);
    }
  });
  it("c27 sin subcategoría o sin nota, el campo no va", () => {
    const cuerpo = cuerpoDe({ ...completo, categoria: { id: MERCADO, sub: null } });
    expect(Object.keys(cuerpo)).not.toContain("subcategoryId");
    expect(Object.keys(cuerpo)).not.toContain("note");
  });
  it("c27 un estado incompleto no produce un cuerpo", () => {
    expect(() => cuerpoDe(base)).toThrow();
  });
});

describe("c37 y c38 un rechazo quita solo el dato que dice `field`", () => {
  const lleno: Estado = { ...completo, nota: "n", hacia: BANCO };
  it.each([
    ["accountId", { cuenta: null }],
    ["fromAccountId", { cuenta: null }],
    ["toAccountId", { hacia: null }],
    ["categoryId", { categoria: null }],
    ["subcategoryId", { categoria: { id: MERCADO, sub: null } }],
    ["occurredOn", {}],
  ] as const)("c37 %s", (campo, cambio) => {
    expect(quitarCampo(lleno, campo)).toEqual({ ...lleno, ...cambio });
  });
});

describe("c49 cuándo hay algo escrito", () => {
  it("c49 abrir, incluso desde una cuenta, no es escribir", () => {
    expect(hayAlgoEscrito(base, { cuenta: null, fecha: HOY })).toBe(false);
    expect(hayAlgoEscrito({ ...base, cuenta: NEQUI }, { cuenta: NEQUI, fecha: HOY })).toBe(false);
    expect(hayAlgoEscrito({ ...base, monto: "  " }, { cuenta: null, fecha: HOY })).toBe(false);
  });
  it.each([
    { monto: "1" },
    { nota: "x" },
    { cuenta: BANCO },
    { hacia: BANCO },
    { categoria: { id: MERCADO, sub: null } },
    { fecha: "2026-12-20" },
  ])("c49 %o sí lo es", (cambio) => {
    expect(hayAlgoEscrito({ ...base, ...cambio }, { cuenta: null, fecha: HOY })).toBe(true);
  });
});

describe("F6-04a c22 «Registrar gasto» desde el Plan", () => {
  const leer = (q: string) => leerParametros(new URLSearchParams(q)).categoria;
  it("c22 ?categoria= se lee si es un id; lo demás se ignora", () => {
    expect(leer(`categoria=${MERCADO.toUpperCase()}`)).toBe(MERCADO);
    expect(leer("categoria=mercado")).toBeNull();
    expect(leer("categoria=")).toBeNull();
  });
  it("c22 vale si está activa en E-28: la que no existe o está archivada no viene en él", () => {
    expect(categoriaDelEnlace(CTX, "gasto", MERCADO)).toEqual({ id: MERCADO, sub: null });
    expect(categoriaDelEnlace(CTX, "gasto", id(9))).toBeNull();
    expect(categoriaDelEnlace(CTX, "gasto", null)).toBeNull();
  });
  it("c22 un tipo sin categoría no la toma", () => {
    expect(categoriaDelEnlace(CTX, "ingreso", MERCADO)).toBeNull();
    expect(categoriaDelEnlace(CTX, "reembolso", MERCADO)).toEqual({ id: MERCADO, sub: null });
  });
  it("c22 la que vino puesta no cuenta como algo escrito; cambiarla o quitarla sí", () => {
    const alAbrir = { cuenta: null, fecha: HOY, categoria: MERCADO };
    const puesta = { ...base, categoria: { id: MERCADO, sub: null } };
    expect(hayAlgoEscrito(puesta, alAbrir)).toBe(false);
    expect(hayAlgoEscrito({ ...base, categoria: null }, alAbrir)).toBe(true);
    expect(hayAlgoEscrito({ ...base, categoria: { id: ARRIENDO, sub: null } }, alAbrir)).toBe(true);
    expect(hayAlgoEscrito({ ...base, categoria: { id: MERCADO, sub: ASEO } }, alAbrir)).toBe(true);
  });
});
