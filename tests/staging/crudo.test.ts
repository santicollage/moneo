/**
 * F5-07d1 · El cliente crudo y las piezas de los ataques, contra un servidor HTTP LOCAL (nada de staging). Comprueban lo que
 * de verdad sale por el cable: sin esto, los casos 2 y 3 podrían pasar sin probar nada.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cuerpoDeTamano,
  hostiles,
  nuevasMarcas,
  planIntentos,
  retryAfterValido,
  TOPE_CUERPO,
  valoresHostiles,
} from "./_ataques";
import { peticionCruda } from "./_crudo";

type Visto = {
  metodo: string;
  url: string;
  cabeceras: Record<string, string>;
  nombresCrudos: string[];
  bytes: number;
  chunked: boolean;
};
const estado: { visto?: Visto } = {};
let base = "";
const servidor = http.createServer((req, res) => {
  let bytes = 0;
  req.on("data", (d: Buffer) => (bytes += d.length));
  req.on("end", () => {
    estado.visto = {
      metodo: req.method ?? "",
      url: req.url ?? "",
      cabeceras: { ...req.headers } as Record<string, string>,
      nombresCrudos: req.rawHeaders.filter((_v, i) => i % 2 === 0).map((n) => n.toLowerCase()),
      bytes,
      chunked: /chunked/i.test(req.headers["transfer-encoding"] ?? ""),
    };
    res.statusCode = 204;
    res.setHeader("X-Eco", "1");
    res.end();
  });
});
beforeAll(async () => {
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => servidor.close(() => ok())));

const enviar = async (ruta: string, op: Parameters<typeof peticionCruda>[2]) => {
  estado.visto = undefined;
  const r = await peticionCruda(base, ruta, op);
  const v = estado.visto as Visto | undefined;
  if (!v) throw new Error("el servidor local no vio nada");
  return { r, v };
};

describe("F5-07d1 [Origin] el cliente crudo manda exactamente el Origin pedido", () => {
  it("sin `origin` NO sale ninguna cabecera Origin (ni `null`)", async () => {
    for (const origin of [undefined, null]) {
      const { v } = await enviar("/x", { metodo: "POST", origin, cuerpo: "{}" });
      expect(v.nombresCrudos).not.toContain("origin");
    }
  });
  it("`null` y un origen ajeno salen tal cual", async () => {
    const a = await enviar("/x", { metodo: "POST", origin: "null", cuerpo: "{}" });
    expect(a.v.cabeceras.origin).toBe("null");
    const b = await enviar("/x", {
      metodo: "POST",
      origin: "https://a.example.evil.example",
      cuerpo: "{}",
    });
    expect(b.v.cabeceras.origin).toBe("https://a.example.evil.example");
  });
});

describe("F5-07d1 [tamaño] los cuerpos miden exactamente lo que dicen", () => {
  it("cuerpoDeTamano: 16.384 y 16.385 bytes, JSON válido con un campo de más", () => {
    for (const n of [TOPE_CUERPO, TOPE_CUERPO + 1]) {
      const c = cuerpoDeTamano(n);
      expect(c.length).toBe(n);
      expect(Object.keys(JSON.parse(c.toString()) as object)).toEqual(["__matriz"]);
    }
  });
  it("con Content-Length: sale el tamaño exacto y el servidor recibe esos bytes", async () => {
    for (const n of [TOPE_CUERPO, TOPE_CUERPO + 1]) {
      const { v } = await enviar("/x", { metodo: "POST", cuerpo: cuerpoDeTamano(n) });
      expect(v.cabeceras["content-length"]).toBe(String(n));
      expect(v.bytes).toBe(n);
      expect(v.chunked).toBe(false);
    }
  });
  it("por trozos: NO sale Content-Length, sale chunked y llegan todos los bytes", async () => {
    const { v } = await enviar("/x", {
      metodo: "POST",
      cuerpo: cuerpoDeTamano(TOPE_CUERPO + 1),
      porTrozos: true,
    });
    expect(v.nombresCrudos).not.toContain("content-length");
    expect(v.chunked).toBe(true);
    expect(v.bytes).toBe(TOPE_CUERPO + 1);
  });
});

describe("F5-07d1 [forma] método, ruta, tipo y cookie salen tal cual", () => {
  it("DELETE y OPTIONS llegan con su método y sin cuerpo", async () => {
    for (const metodo of ["DELETE", "OPTIONS"]) {
      const { v } = await enviar("/x", { metodo, origin: "https://evil.example" });
      expect(v.metodo).toBe(metodo);
      expect(v.bytes).toBe(0);
      expect(v.cabeceras.origin).toBe("https://evil.example");
    }
  });
  it("la ruta no se normaliza: `%00` y `..%2f` llegan como se escribieron", async () => {
    expect((await enviar("/a/%00/b", { metodo: "GET" })).v.url).toBe("/a/%00/b");
    expect((await enviar("/a/..%2f/b?x=%00", { metodo: "GET" })).v.url).toBe("/a/..%2f/b?x=%00");
  });
  it("Content-Type: el de la prueba, `application/json` por defecto y ninguno con `null`", async () => {
    const a = await enviar("/x", { metodo: "POST", cuerpo: "{}", contentType: "text/plain" });
    expect(a.v.cabeceras["content-type"]).toBe("text/plain");
    const b = await enviar("/x", { metodo: "POST", cuerpo: "{}" });
    expect(b.v.cabeceras["content-type"]).toBe("application/json");
    const c = await enviar("/x", { metodo: "POST", cuerpo: "{}", contentType: null });
    expect(c.v.nombresCrudos).not.toContain("content-type");
  });
  it("cookie y cabeceras extra salen; el cuerpo en bytes no se re-codifica", async () => {
    const bytes = Buffer.from([0x7b, 0xff, 0xfe, 0x7d]);
    const { v } = await enviar("/x", {
      metodo: "POST",
      cuerpo: bytes,
      cookie: "a=b",
      cabeceras: { "X-Forwarded-For": "203.0.113.9" },
    });
    expect(v.cabeceras.cookie).toBe("a=b");
    expect(v.cabeceras["x-forwarded-for"]).toBe("203.0.113.9");
    expect(v.bytes).toBe(4);
  });
  it("devuelve estado y cabeceras de la respuesta", async () => {
    const { r } = await enviar("/x", { metodo: "GET" });
    expect(r.status).toBe(204);
    expect(r.headers.get("x-eco")).toBe("1");
  });
});

describe("F5-07d1 [piezas] hostiles, plan de intentos y marcas", () => {
  it("hay 6 entradas hostiles con la forma que dicen", () => {
    const h = hostiles();
    expect(h.map((x) => x.nombre)).toEqual([
      "json roto",
      "utf-8 inválido",
      "text/plain",
      "__proto__",
      "constructor",
      "5.000 niveles",
    ]);
    expect(h[5]?.cuerpo.length).toBe(10_000);
    expect(() => new TextDecoder("utf-8", { fatal: true }).decode(h[1]?.cuerpo)).toThrow();
    expect(() => JSON.parse(h[0]?.cuerpo.toString() ?? "")).toThrow();
    expect(h[2]?.contentType).toBe("text/plain");
  });
  it("valores hostiles de parámetro: cuatro, con 2.000 caracteres y un UUID con uno de más", () => {
    const v = valoresHostiles();
    expect(v).toHaveLength(4);
    expect(v[2]?.valor).toHaveLength(2000);
    expect(v[3]?.valor).toMatch(/^[0-9a-f-]{36}0$/);
  });
  it("c8 [plan]: 21 intentos, 19 con 401 y 2 con 429 (el 6.º y el 21.º), IP distintas en cada uno", () => {
    const p = planIntentos("x");
    expect(p).toHaveLength(21);
    expect(p.filter((i) => i.esperado === 401)).toHaveLength(19);
    expect(p.filter((i) => i.esperado === 429).map((i) => i.n)).toEqual([6, 21]);
    expect(new Set(p.map((i) => i.xff)).size).toBe(21);
    expect(new Set(p.map((i) => i.xvff)).size).toBe(21);
    // Los 6 primeros comparten correo (límite por cuenta); del 7 al 21 son 15 correos distintos entre sí y del primero.
    expect(new Set(p.slice(0, 6).map((i) => i.correo)).size).toBe(1);
    expect(new Set(p.slice(6).map((i) => i.correo)).size).toBe(15);
    expect(p.every((i) => i.correo.endsWith("@example.com"))).toBe(true);
    expect(new Set(p.map((i) => i.clave)).size).toBe(21);
  });
  it("Retry-After: solo enteros de 1 a 900", () => {
    expect(["1", "900", "450"].every(retryAfterValido)).toBe(true);
    expect([null, "0", "901", "1.5", "-3", "", "abc"].some(retryAfterValido)).toBe(false);
  });
  it("marcas: nota `f507d-<uuid>`, monto de 9 cifras enteras y correo @example.com, distintas cada vez", () => {
    const a = nuevasMarcas();
    expect(a.nota).toMatch(/^f507d-[0-9a-f-]{36}$/);
    expect(a.monto).toMatch(/^\d{9}\.00$/);
    expect(a.correo).toBe(`${a.nota}@example.com`);
    expect(nuevasMarcas().nota).not.toBe(a.nota);
  });
});
