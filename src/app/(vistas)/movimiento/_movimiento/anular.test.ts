// F6-03c (PR 1) · casos 2, 4, 5, 10 y 11 (U): lo que dice y decide la pantalla de anular. Todo puro.
import { describe, expect, it } from "vitest";
import { textoDeProblema, type Problema } from "../../../_cliente/api";
import { TEXTO_ANULADO } from "../../cuentas/movimientos/_movimientos/textos";
import {
  idDe,
  LEO,
  movimientoDePrueba,
} from "../../cuentas/movimientos/_movimientos/_movimiento-de-prueba";
import {
  decidirAnular,
  decidirTrasReleer,
  efectoAnular,
  textoSoloLectura,
  tituloAnular,
} from "./anular";

const plano = (t: string) => t.replaceAll("\u00a0", " ");
const MERCADO = { id: idDe(31), name: "Mercado", group: "needs" as const };
const ROPA = { id: idDe(32), name: "Ropa", group: "wants" as const };
const NEQUI_LEO = { id: idDe(12), name: "Nequi" };
const gasto = (parcial = {}) =>
  movimientoDePrueba({ kind: "expense", category: MERCADO, ...parcial });
const transferencia = (parcial = {}) =>
  movimientoDePrueba({ kind: "transfer", toAccount: NEQUI_LEO, toHolder: LEO, ...parcial });

describe("c2 el texto de solo lectura", () => {
  const ayuda = "Desarchívala para editar o anular.";
  it.each(["expense", "refund"] as const)(
    "c2 categoría archivada en un %s: nombra la categoría y enlaza a ella",
    (kind) => {
      const m = movimientoDePrueba({
        kind,
        category: ROPA,
        editable: false,
        readOnlyReason: "category_archived",
      });
      expect(textoSoloLectura(m)).toEqual({
        texto: `Solo lectura: la categoría «Ropa» está archivada. ${ayuda}`,
        enlace: { texto: "Ver la categoría", href: `/plan/categorias/${ROPA.id}` },
      });
    },
  );
  it.each(["expense", "refund", "income"] as const)(
    "c2 cuenta archivada en un %s: nombra la cuenta con su titular y enlaza a ella",
    (kind) => {
      const m = movimientoDePrueba({
        kind,
        ...(kind === "income" ? {} : { category: MERCADO }),
        editable: false,
        readOnlyReason: "account_archived",
      });
      expect(textoSoloLectura(m)).toEqual({
        texto: `Solo lectura: la cuenta «Nequi (Ana)» está archivada. ${ayuda}`,
        enlace: { texto: "Ver la cuenta", href: `/cuentas/${m.account.id}` },
      });
    },
  );
  it("c2 una transferencia no dice cuál de las dos cuentas: texto genérico y enlace a /cuentas", () => {
    const m = transferencia({ editable: false, readOnlyReason: "account_archived" });
    expect(textoSoloLectura(m)).toEqual({
      texto: `Solo lectura: una de las dos cuentas está archivada. ${ayuda}`,
      enlace: { texto: "Ver las cuentas", href: "/cuentas" },
    });
  });
  it.each(["balance_adjustment", "closing_adjustment"] as const)(
    "c2 un ajuste (%s) pide desarchivar solo para anularlo",
    (kind) => {
      const m = movimientoDePrueba({
        kind,
        direction: "inflow",
        editable: false,
        readOnlyReason: "account_archived",
      });
      expect(textoSoloLectura(m)).toEqual({
        texto: "Solo lectura: la cuenta «Nequi (Ana)» está archivada. Desarchívala para anularlo.",
        enlace: { texto: "Ver la cuenta", href: `/cuentas/${m.account.id}` },
      });
    },
  );
  it("c2 anulado: el texto de F6-03b 42, sin enlace", () => {
    const m = gasto({ voided: true, editable: false, readOnlyReason: "voided" });
    expect(textoSoloLectura(m)).toEqual({ texto: TEXTO_ANULADO, enlace: null });
  });
  it("c2 el titular compartido y el de otra persona salen como en el resto de la app", () => {
    const m = movimientoDePrueba({
      kind: "income",
      holder: { kind: "shared" },
      editable: false,
      readOnlyReason: "account_archived",
    });
    expect(textoSoloLectura(m).texto).toContain("«Nequi (Compartida)»");
  });
});

describe("c4 el título del diálogo", () => {
  it.each([
    [gasto(), "¿Anular este gasto de $ 45.000?"],
    [movimientoDePrueba({ kind: "income" }), "¿Anular este ingreso de $ 45.000?"],
    [gasto({ kind: "refund" }), "¿Anular este reembolso de $ 45.000?"],
    [transferencia(), "¿Anular esta transferencia de $ 45.000?"],
    [
      movimientoDePrueba({ kind: "balance_adjustment", direction: "inflow" }),
      "¿Anular este ajuste de saldo de $ 45.000?",
    ],
    [
      movimientoDePrueba({ kind: "closing_adjustment", direction: "outflow" }),
      "¿Anular este ajuste de saldo de $ 45.000?",
    ],
  ])("c4 %#", (m, esperado) => {
    expect(plano(tituloAnular(m))).toBe(esperado);
  });
  it("c4 el monto va sin signo", () => {
    expect(tituloAnular(gasto())).not.toContain("−");
    expect(tituloAnular(gasto())).not.toContain("+");
  });
});

describe("c5 el efecto de anular", () => {
  const DEFINITIVO = "Es definitivo: para recuperarlo tendrás que registrarlo de nuevo.";
  it.each([
    [gasto(), "Dejará de contar en Nequi (Ana) y en Mercado."],
    [gasto({ kind: "refund" }), "Dejará de contar en Nequi (Ana) y en Mercado."],
    [
      gasto({ subcategory: { id: idDe(33), name: "Aseo" } }),
      "Dejará de contar en Nequi (Ana) y en Mercado.",
    ],
    [transferencia(), "Dejará de contar en Nequi (Ana) y en Nequi (Leo)."],
    [
      movimientoDePrueba({ kind: "income" }),
      "Dejará de contar en Nequi (Ana). Sale de Por asignar, que puede quedar en negativo.",
    ],
    [
      movimientoDePrueba({ kind: "balance_adjustment", direction: "inflow" }),
      "Dejará de contar en Nequi (Ana). Sale de Por asignar, que puede quedar en negativo.",
    ],
    [
      movimientoDePrueba({ kind: "balance_adjustment", direction: "outflow" }),
      "Dejará de contar en Nequi (Ana). Vuelve a Por asignar.",
    ],
    [
      movimientoDePrueba({ kind: "closing_adjustment", direction: "inflow" }),
      "Dejará de contar en Nequi (Ana). Sale de Por asignar, que puede quedar en negativo.",
    ],
    [
      movimientoDePrueba({ kind: "closing_adjustment", direction: "outflow" }),
      "Dejará de contar en Nequi (Ana). Vuelve a Por asignar.",
    ],
  ])("c5 %#", (m, efecto) => {
    expect(efectoAnular(m)).toEqual([efecto, DEFINITIVO]);
  });
});

describe("c10 la decisión tras E-31", () => {
  const ok = { ok: true, status: 200, datos: { movement: { voided: true } } } as const;
  const falla = (code: string, status: number, extra: Partial<Problema> = {}) =>
    ({ ok: false, problema: { code, status, ...extra } }) as const;

  it("c10 un 200 es anulado", () => {
    expect(decidirAnular(ok)).toEqual({ tipo: "anulado" });
  });
  it("c10 respuesta_inesperada con `guardado` es anulado sin detalle, aunque el estado sea 5xx", () => {
    for (const status of [200, 500]) {
      expect(decidirAnular(falla("respuesta_inesperada", status, { guardado: true }))).toEqual({
        tipo: "anulado_sin_detalle",
      });
    }
  });
  it.each([
    ["sin_respuesta", 0],
    ["busy", 503],
    ["internal", 500],
    ["unavailable", 503],
    ["con_nuestro_code", 502],
  ])("c10 %s (%i) es comprobar", (code, status) => {
    expect(decidirAnular(falla(code, status))).toEqual({ tipo: "comprobar" });
  });
  it.each([
    ["version_conflict", 409],
    ["already_voided", 409],
    ["resource_archived", 409],
    ["not_found", 404],
  ])("c10 %s (%i) es comprobar", (code, status) => {
    expect(decidirAnular(falla(code, status))).toEqual({ tipo: "comprobar" });
  });
  it("c10 `already_voided` y un 5xx con nuestro `code` no terminan en error", () => {
    expect(decidirAnular(falla("already_voided", 409)).tipo).not.toBe("error");
    expect(decidirAnular(falla("resource_archived", 503, { field: "accountId" })).tipo).toBe(
      "comprobar",
    );
  });
  it("c10 respuesta_inesperada sin `guardado` no es anulado: es error", () => {
    expect(decidirAnular(falla("respuesta_inesperada", 200)).tipo).toBe("error");
  });
  it("c10 unauthenticated es sesión", () => {
    expect(decidirAnular(falla("unauthenticated", 401))).toEqual({ tipo: "sesion" });
  });
  it.each([
    ["forbidden", 403],
    ["invalid_request", 400],
    ["rate_limited", 429],
  ])("c10 %s (%i) es error con su texto global", (code, status) => {
    const d = decidirAnular(falla(code, status));
    expect(d).toEqual({ tipo: "error", texto: textoDeProblema({ code, status }) });
  });
});

describe("c11 la decisión tras releer con E-27", () => {
  const leida = (parcial = {}) =>
    ({ ok: true, movimiento: gasto({ version: 4, ...parcial }) }) as const;
  const falla = (code: string, status: number) =>
    ({ ok: false, problema: { code, status } }) as const;
  const decidir = (l: Parameters<typeof decidirTrasReleer>[0], enviada = 4) =>
    decidirTrasReleer(l, enviada);

  it("c11 un 401 es sesión", () => {
    expect(decidir(falla("unauthenticated", 401))).toEqual({ tipo: "sesion" });
  });
  it("c11 un 404 es «no existe»", () => {
    expect(decidir(falla("not_found", 404))).toEqual({ tipo: "no_existe" });
  });
  it.each([
    ["internal", 500],
    ["sin_respuesta", 0],
    ["busy", 503],
    ["forbidden", 403],
    ["respuesta_inesperada", 200],
  ])("c11 cualquier otro fallo (%s) es «no se sabe»", (code, status) => {
    expect(decidir(falla(code, status))).toEqual({ tipo: "no_se_sabe" });
  });
  it("c11 voided es anulado, aunque la versión sea la misma o distinta", () => {
    const anulado = { voided: true, editable: false, readOnlyReason: "voided" as const };
    expect(decidir(leida(anulado), 4)).toEqual({ tipo: "anulado" });
    expect(decidir(leida({ ...anulado, version: 5 }), 4)).toEqual({ tipo: "anulado" });
  });
  it("c11 `editable: false` es solo lectura, con su motivo, y gana a la versión", () => {
    const l = leida({ editable: false, readOnlyReason: "category_archived" });
    expect(decidir(l, 4)).toEqual({ tipo: "solo_lectura", motivo: "category_archived" });
    expect(
      decidir(leida({ editable: false, readOnlyReason: "account_archived", version: 9 }), 4),
    ).toEqual({
      tipo: "solo_lectura",
      motivo: "account_archived",
    });
  });
  it("c11 la misma versión: «No aparece anulado…»", () => {
    expect(decidir(leida(), 4)).toEqual({
      tipo: "igual",
      texto: "No aparece anulado. Puedes intentarlo otra vez: no se anula dos veces.",
    });
  });
  it("c11 otra versión: «Este movimiento cambió…»", () => {
    expect(decidir(leida({ version: 5 }), 4)).toEqual({
      tipo: "cambio",
      texto: "Este movimiento cambió. Revisa los datos de ahora y vuelve a intentarlo.",
    });
    expect(decidir(leida({ version: 3 }), 4).tipo).toBe("cambio");
  });
});
