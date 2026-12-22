// F6-03a · casos 31, 33, 39, 40, 42, 45 y 48 (U): la clave, las fases de la pantalla y las dudas de los reintentos solos.
import { MutationObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorCliente } from "../../../_cliente/api";
import { crearQueryClient } from "../../../_cliente/consultas";
import { decidirGuardar } from "./decision-guardar";
import {
  opcionesGuardar,
  pantallaInicial,
  peticionDe,
  reducirPantalla,
  type Pantalla,
  type Sobre,
} from "./envio";

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const CLAVE = id(9);
const OTRA = id(8);
const ESPACIO = id(1);
const SOBRE: Sobre = {
  perfilId: id(7),
  monto: "23500.00",
  titulo: "Gasto",
  resumen: "Mercado · Nequi (Ana) · Hoy, 21/12/2026",
  nota: "",
  cuerpo: {
    kind: "expense",
    amount: "23500.00",
    accountId: id(2),
    categoryId: id(3),
    occurredOn: "2026-12-21",
  },
};
const nueva = () => pantallaInicial(CLAVE);
const enviando = () => reducirPantalla(nueva(), { tipo: "enviar", sobre: SOBRE });
const decidir = (p: Pantalla, decision: ReturnType<typeof decidirGuardar>) =>
  reducirPantalla(p, { tipo: "decidido", decision });
const enDuda = () => decidir(enviando(), { tipo: "duda", texto: null });

describe("c33 y c40 la clave y el cuerpo", () => {
  it("c33 la clave es la misma en todos los envíos, también tras un rechazo o una duda", () => {
    let p = enviando();
    expect(p.clave).toBe(CLAVE);
    p = decidir(p, { tipo: "campo", campo: "accountId", texto: "x" });
    expect(p).toMatchObject({ clave: CLAVE, fase: "editar" });
    p = reducirPantalla(p, { tipo: "enviar", sobre: SOBRE });
    p = decidir(p, { tipo: "error", texto: "x" });
    expect(p).toMatchObject({ clave: CLAVE, fase: "editar", texto: "x" });
    p = decidir(reducirPantalla(p, { tipo: "enviar", sobre: SOBRE }), {
      tipo: "duda",
      texto: null,
    });
    p = reducirPantalla(p, { tipo: "reintentar" });
    expect(p.clave).toBe(CLAVE);
  });
  it("c40 «Reintentar» manda exactamente la misma petición", () => {
    const primera = peticionDe(ESPACIO, enviando());
    const segunda = peticionDe(ESPACIO, reducirPantalla(enDuda(), { tipo: "reintentar" }));
    expect(primera).toEqual({
      params: { spaceId: ESPACIO },
      body: SOBRE.cuerpo,
      claveIdempotencia: CLAVE,
    });
    expect(segunda).toEqual(primera);
  });
  it("c33 y c45 solo «Registrar de nuevo» cambia la clave, y no envía", () => {
    const anulado = decidir(reducirPantalla(enDuda(), { tipo: "reintentar" }), { tipo: "anulado" });
    expect(anulado).toMatchObject({ fase: "anulado", clave: CLAVE });
    const p = reducirPantalla(anulado, { tipo: "de_nuevo", clave: OTRA });
    expect(p).toMatchObject({ fase: "editar", clave: OTRA, duda: false, sobre: null });
    for (const otra of [nueva(), enviando(), enDuda()]) {
      expect(reducirPantalla(otra, { tipo: "de_nuevo", clave: OTRA }).clave).toBe(CLAVE);
    }
  });
});

describe("c31, c39 y c42 las fases", () => {
  it("c31 un segundo «enviar» mientras envía no hace nada", () => {
    const p = enviando();
    expect(reducirPantalla(p, { tipo: "enviar", sobre: { ...SOBRE, monto: "1.00" } })).toBe(p);
    expect(reducirPantalla(p, { tipo: "reintentar" })).toBe(p);
  });
  it("c39 en la duda no se puede «enviar» otra cosa: solo reintentar lo mismo", () => {
    const p = enDuda();
    expect(p).toMatchObject({ fase: "duda", duda: true, sobre: SOBRE });
    expect(reducirPantalla(p, { tipo: "enviar", sobre: { ...SOBRE, monto: "1.00" } })).toBe(p);
    expect(reducirPantalla(p, { tipo: "reintentar" })).toMatchObject({
      fase: "enviando",
      duda: true,
      sobre: SOBRE,
    });
  });
  it("c42 tras la duda, un 404 la deja en duda con su texto; un 422 de campo la desbloquea", () => {
    const otra = reducirPantalla(enDuda(), { tipo: "reintentar" });
    const con404 = decidir(
      otra,
      decidirGuardar({ ok: false, problema: { code: "not_found", status: 404 } }, true),
    );
    expect(con404).toMatchObject({ fase: "duda", duda: true });
    expect(con404.texto).toMatch(/No encontramos/);
    const con422 = decidir(
      otra,
      decidirGuardar(
        { ok: false, problema: { code: "date_out_of_range", status: 422, field: "occurredOn" } },
        true,
      ),
    );
    expect(con422).toMatchObject({ fase: "editar", duda: false, texto: null });
  });
  it("c31 y c44 al terminar queda bloqueada: ni enviar ni reintentar", () => {
    for (const d of [
      { tipo: "guardado" },
      { tipo: "guardado_sin_detalle" },
      { tipo: "reusada", movementId: undefined },
      { tipo: "sesion", duda: false },
    ] as const) {
      const p = decidir(enviando(), d);
      expect(["fin", "reusada"]).toContain(p.fase);
      expect(reducirPantalla(p, { tipo: "enviar", sobre: SOBRE })).toBe(p);
      expect(reducirPantalla(p, { tipo: "reintentar" })).toBe(p);
    }
  });
});

describe("c48 las dudas cuentan también en los reintentos automáticos de `busy`", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const responde = (estados: [number, string][]) => {
    const cola = [...estados];
    const pedidas: RequestInit[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_: string, init: RequestInit) => {
        pedidas.push(init);
        const [status, code] = cola.shift() ?? [500, "internal"];
        return Promise.resolve(new Response(JSON.stringify({ code }), { status }));
      }),
    );
    return pedidas;
  };
  async function enviar(dudas: Set<string>, mismaPersona = () => Promise.resolve(true)) {
    const cliente = crearQueryClient({ irA: () => {} });
    const obs = new MutationObserver(cliente, opcionesGuardar(dudas, mismaPersona));
    const fin = obs.mutate(peticionDe(ESPACIO, enviando())).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(30_000);
    await fin;
    cliente.clear();
  }
  it("c48 busy y luego 401: hubo duda", async () => {
    const pedidas = responde([
      [503, "busy"],
      [401, "unauthenticated"],
    ]);
    const dudas = new Set<string>();
    await enviar(dudas);
    expect(pedidas).toHaveLength(2);
    expect(pedidas[1]?.body).toBe(pedidas[0]?.body);
    expect(pedidas[1]?.headers).toEqual(pedidas[0]?.headers);
    expect(dudas.has(CLAVE)).toBe(true);
  });
  it("c40 si entró otra persona, un envío dudoso no se repite: con su sesión se registraría otra vez", async () => {
    // El reintento automático de `busy` y el de «Reintentar» pasan por el mismo sitio.
    for (const previa of [[], [CLAVE]]) {
      const pedidas = responde([
        [503, "busy"],
        [201, "x"],
      ]);
      const dudas = new Set<string>(previa);
      await enviar(dudas, () => Promise.resolve(false));
      expect(pedidas).toHaveLength(previa.length === 0 ? 1 : 0);
      expect(dudas.has(CLAVE)).toBe(true);
    }
  });
  it("c42 si E-10 falla no se envía y sigue la duda, sin el texto de E-10; un 401 sí se respeta", async () => {
    for (const [code, status, esperado] of [
      ["respuesta_inesperada", 200, "sin_respuesta"],
      ["rate_limited", 429, "sin_respuesta"],
      ["unauthenticated", 401, "unauthenticated"],
    ] as const) {
      const pedidas = responde([[201, "x"]]);
      const cliente = crearQueryClient({ irA: () => {} });
      const opciones = opcionesGuardar(new Set([CLAVE]), () =>
        Promise.reject(new ErrorCliente({ code, status })),
      );
      const error = await new MutationObserver(cliente, opciones)
        .mutate(peticionDe(ESPACIO, enviando()))
        .catch((e: unknown) => e);
      expect(error).toMatchObject({ problema: { code: esperado } });
      expect(pedidas).toHaveLength(0);
      cliente.clear();
    }
  });
  it("c40 el primer envío no espera a E-10", async () => {
    responde([[500, "internal"]]);
    const mismaPersona = vi.fn(() => Promise.resolve(true));
    await enviar(new Set(), mismaPersona);
    expect(mismaPersona).not.toHaveBeenCalled();
  });
  it("c47 un 401 a la primera: sin duda", async () => {
    responde([[401, "unauthenticated"]]);
    const dudas = new Set<string>();
    await enviar(dudas);
    expect(dudas.size).toBe(0);
  });
  it("c39 un 500 también queda anotado, y no se reintenta solo", async () => {
    const pedidas = responde([[500, "internal"]]);
    const dudas = new Set<string>();
    await enviar(dudas);
    expect(pedidas).toHaveLength(1);
    expect(dudas.has(CLAVE)).toBe(true);
  });
});
