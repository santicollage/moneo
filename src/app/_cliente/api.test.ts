// F6-01a · casos 16 a 22 y 29 (cliente tipado, ADR-010, D-13, A-3, A-4) y los de F5-07d2 (reglas de un 400).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { esEscritura, intentar, pedir, type Problema } from "./api";
import { RUTAS, type IdRuta } from "@/contracts/shared/routes";
import { textoDeProblema } from "./textos";

const ESPACIO = "11111111-1111-4111-8111-111111111111";
const CATEGORIA = "55555555-5555-4555-8555-555555555555";
const CUENTA = "44444444-4444-4444-8444-444444444444";
const CLAVE = "99999999-9999-4999-8999-999999999999";

type Llamada = { url: string; init: RequestInit };
let llamadas: Llamada[] = [];

function json(estado: number, cuerpo: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { "content-type": "application/problem+json", "X-Request-Id": "r-1", ...headers },
  });
}

/** Cada llamada recibe una respuesta nueva (un cuerpo solo se lee una vez). */
function responde(fabrica: () => Response | Promise<Response>) {
  llamadas = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      llamadas.push({ url, init });
      return Promise.resolve(fabrica());
    }),
  );
}
const respondeJson = (estado: number, cuerpo: unknown, headers?: Record<string, string>) =>
  responde(() => json(estado, cuerpo, headers));

/** Un fetch que se cuelga hasta que se aborta la señal que recibe. */
function seCuelga() {
  llamadas = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      llamadas.push({ url, init });
      return new Promise((_, rechazar) => {
        init.signal?.addEventListener("abort", () =>
          rechazar(new DOMException("Aborted", "AbortError")),
        );
      });
    }),
  );
}

const noSeEjecuta = (fn: () => unknown) => void fn.length;
const problemaDe = async (p: Promise<{ ok: boolean }>): Promise<Problema> => {
  const r = (await p) as { ok: boolean; problema?: Problema };
  if (r.ok || !r.problema) throw new Error("se esperaba un fallo");
  return r.problema;
};

beforeEach(() => {
  llamadas = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const GASTO = {
  kind: "expense",
  amount: "23500.00",
  accountId: CUENTA,
  categoryId: CATEGORIA,
  occurredOn: "2026-12-01",
} as const;

describe("c16 la ruta sale de RUTAS", () => {
  it("c16 E-42 arma la URL con sus parámetros", async () => {
    respondeJson(500, { code: "internal" });
    await intentar("E-42", {
      params: { spaceId: ESPACIO, period: "2026-11", categoryId: CATEGORIA },
      body: { amount: "600.00", version: null },
    });
    expect(llamadas[0]?.url).toBe(
      `/api/v1/spaces/${ESPACIO}/plan/2026-11/allocations/${CATEGORIA}`,
    );
    expect(llamadas[0]?.init.method).toBe("PUT");
    expect(JSON.parse(String(llamadas[0]?.init.body))).toEqual({ amount: "600.00", version: null });
    expect(llamadas[0]?.init.credentials).toBe("same-origin");
  });

  it("c16 un parámetro con / ? # viaja codificado y la ruta no se sale de su sitio", async () => {
    respondeJson(500, { code: "internal" });
    await intentar("E-42", {
      params: { spaceId: "a/b", period: "2026-11", categoryId: "c?d#e" },
      body: { amount: "1.00", version: null },
    });
    const url = llamadas[0]?.url ?? "";
    expect(url).toBe("/api/v1/spaces/a%2Fb/plan/2026-11/allocations/c%3Fd%23e");
    const u = new URL(url, "https://m.test");
    expect(u.pathname).toBe("/api/v1/spaces/a%2Fb/plan/2026-11/allocations/c%3Fd%23e");
    expect(u.search).toBe("");
    expect(u.hash).toBe("");
  });

  it("c16 un punto dentro de un parámetro es normal", async () => {
    respondeJson(500, { code: "internal" });
    await intentar("E-12", { params: { spaceId: "a.b" } });
    expect(llamadas[0]?.url).toBe("/api/v1/spaces/a.b");
  });

  it.each([[".."], ["."], [""]])(
    "c16 un parámetro «%s» se rechaza y no sale ninguna petición (el navegador lo resolvería como carpeta)",
    async (malo) => {
      respondeJson(500, { code: "internal" });
      await expect(
        intentar("E-19", { params: { spaceId: ESPACIO, accountId: malo } }),
      ).rejects.toThrow(/no válido/);
      await expect(intentar("E-12", { params: { spaceId: malo } })).rejects.toThrow(/no válido/);
      await expect(pedir("E-12", { params: { spaceId: malo } })).rejects.toThrow(/no válido/);
      expect(llamadas).toHaveLength(0);
    },
  );

  it("c16 si falta un parámetro, no compila", () => {
    noSeEjecuta(() => {
      // Control: con todos los parámetros compila.
      void intentar("E-42", {
        params: { spaceId: ESPACIO, period: "2026-11", categoryId: CATEGORIA },
        body: { amount: "1.00", version: null },
      });
      void intentar("E-42", {
        // @ts-expect-error falta `categoryId`
        params: { spaceId: ESPACIO, period: "2026-11" },
        body: { amount: "1.00", version: null },
      });
      // Control: E-12 con su parámetro compila.
      void intentar("E-12", { params: { spaceId: ESPACIO } });
      // @ts-expect-error la ruta tiene parámetros y no se pasaron
      void intentar("E-12", {});
    });
  });

  it("c16 el cuerpo sale del contrato", () => {
    noSeEjecuta(() => {
      void intentar("E-42", {
        params: { spaceId: ESPACIO, period: "2026-11", categoryId: CATEGORIA },
        // @ts-expect-error `amount` es un string, no un número
        body: { amount: 600, version: null },
      });
      // Control: E-11 con cuerpo compila (no tiene parámetros).
      void intentar("E-11", { body: { name: "Casa", seedCategories: [] } });
      // @ts-expect-error E-11 exige cuerpo
      void intentar("E-11", {});
      // Control: E-14 tiene `bodyOptional`, el cuerpo puede faltar.
      void intentar("E-14", { params: { spaceId: ESPACIO } });
    });
  });
});

describe("c17 consulta de E-26", () => {
  it("c17 kind se repite y lo que no tiene valor no se manda", async () => {
    respondeJson(500, { code: "internal" });
    await intentar("E-26", {
      params: { spaceId: ESPACIO },
      query: { kind: ["expense", "refund"], from: "2026-10", limit: undefined, cursor: "" },
    });
    const url = llamadas[0]?.url ?? "";
    expect(url.startsWith(`/api/v1/spaces/${ESPACIO}/movements?`)).toBe(true);
    expect(url).toContain("kind=expense&kind=refund");
    const q = new URL(url, "http://x").searchParams;
    expect(q.getAll("kind")).toEqual(["expense", "refund"]);
    expect(q.get("from")).toBe("2026-10");
    expect(q.has("limit")).toBe(false);
    expect(q.has("cursor")).toBe(false);
  });

  it("c17 sin filtros no queda un ? suelto", async () => {
    respondeJson(500, { code: "internal" });
    await intentar("E-26", { params: { spaceId: ESPACIO }, query: { kind: [] } });
    expect(llamadas[0]?.url).toBe(`/api/v1/spaces/${ESPACIO}/movements`);
  });
});

describe("c18 Idempotency-Key de E-29", () => {
  it("c18 sin la clave no compila", () => {
    noSeEjecuta(() => {
      void intentar("E-29", {
        params: { spaceId: ESPACIO },
        body: GASTO,
        claveIdempotencia: CLAVE,
      });
      // @ts-expect-error E-29 exige `claveIdempotencia`
      void intentar("E-29", { params: { spaceId: ESPACIO }, body: GASTO });
    });
  });

  it("c18 con la clave va en la cabecera y no en el cuerpo", async () => {
    respondeJson(500, { code: "internal" });
    await intentar("E-29", { params: { spaceId: ESPACIO }, body: GASTO, claveIdempotencia: CLAVE });
    const init = llamadas[0]?.init;
    const cabeceras = new Headers(init?.headers);
    expect(cabeceras.get("Idempotency-Key")).toBe(CLAVE);
    expect(cabeceras.get("Content-Type")).toBe("application/json");
    expect(String(init?.body)).not.toContain(CLAVE);
    expect(JSON.parse(String(init?.body))).toEqual(GASTO);
  });

  it("c18 una ruta sin cabeceras no la manda", async () => {
    respondeJson(500, { code: "internal" });
    await intentar("E-12", { params: { spaceId: ESPACIO } });
    expect(new Headers(llamadas[0]?.init.headers).has("Idempotency-Key")).toBe(false);
  });
});

describe("pedir e intentar", () => {
  const ME = {
    profile: { id: ESPACIO, displayName: "Ana", email: "ana@moneo.test" },
    memberships: [],
  };

  it("una lectura correcta devuelve los datos ya validados", async () => {
    respondeJson(200, ME);
    const r = await pedir("E-10", {});
    expect(r).toEqual({ status: 200, datos: ME });
    expect(llamadas[0]?.init.method).toBe("GET");
    expect(llamadas[0]?.init.body).toBeUndefined();
  });

  it("un 204 devuelve datos null", async () => {
    responde(() => new Response(null, { status: 204 }));
    expect(await intentar("E-06", {})).toEqual({ ok: true, status: 204, datos: null });
  });

  it("pedir lanza un error con el problema; intentar lo devuelve", async () => {
    respondeJson(403, { code: "forbidden" });
    const error = await pedir("E-10", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as { problema: Problema }).problema).toEqual({
      code: "forbidden",
      status: 403,
      requestId: "r-1",
    });
    expect(await intentar("E-10", {})).toEqual({
      ok: false,
      problema: { code: "forbidden", status: 403, requestId: "r-1" },
    });
  });
});

describe("c20 y c21 un 2xx que no cumple el contrato", () => {
  it("c20 una lectura con 200 inesperado no llega a la pantalla", async () => {
    respondeJson(200, { hola: 1 });
    const p = await problemaDe(intentar("E-10", {}));
    expect(p).toMatchObject({ code: "respuesta_inesperada", status: 200 });
    expect(p.guardado).toBeUndefined();
    expect(textoDeProblema(p)).toBe("Moneo se actualizó. Recarga la página.");
  });

  it("c20 un estado 2xx no declarado también lo es", async () => {
    respondeJson(201, { profile: {}, memberships: [] });
    expect((await problemaDe(intentar("E-10", {}))).code).toBe("respuesta_inesperada");
    responde(() => new Response("{}", { status: 200 }));
    expect((await problemaDe(intentar("E-06", {}))).code).toBe("respuesta_inesperada");
  });

  it("c20 un 200 que no es JSON tampoco", async () => {
    responde(() => new Response("<html>", { status: 200 }));
    expect((await problemaDe(intentar("E-10", {}))).code).toBe("respuesta_inesperada");
  });

  it("c21 en una escritura dice que SÍ se guardó", async () => {
    respondeJson(201, { foo: 1 });
    const p = await problemaDe(
      intentar("E-29", { params: { spaceId: ESPACIO }, body: GASTO, claveIdempotencia: CLAVE }),
    );
    expect(p).toMatchObject({ code: "respuesta_inesperada", status: 201, guardado: true });
    const texto = textoDeProblema(p);
    expect(texto).toBe("Se guardó, pero Moneo se actualizó. Recarga la página.");
    expect(texto).not.toMatch(/no se pudo guardar/i);
  });

  it("c21 una escritura sin cuerpo declarado que responde 200 también", async () => {
    respondeJson(200, {});
    const p = await problemaDe(
      intentar("E-15", { params: { spaceId: ESPACIO, invitationId: CUENTA } }),
    );
    expect(p).toMatchObject({ code: "respuesta_inesperada", guardado: true });
  });

  it("c21 E-02 a E-09 y E-16 se tratan como lecturas: no dicen que se guardó", async () => {
    respondeJson(200, { x: 1 });
    const p = await problemaDe(intentar("E-05", { body: { email: "a@b.co", password: "x" } }));
    expect(p.code).toBe("respuesta_inesperada");
    expect(p.guardado).toBeUndefined();
  });
});

describe("c22 el error trae sus datos", () => {
  it("c22 code, status, requestId, extensiones y Retry-After", async () => {
    const movementId = "77777777-7777-4777-8777-777777777777";
    respondeJson(
      422,
      {
        code: "idempotency_key_reused",
        requestId: "r-7",
        field: "amount",
        maxAssignable: "100.00",
        shortfall: "5.00",
        preview: { algo: 1 },
        archivedId: CATEGORIA,
        movementId,
      },
      { "Retry-After": "7" },
    );
    expect(await problemaDe(intentar("E-10", {}))).toEqual({
      code: "idempotency_key_reused",
      status: 422,
      requestId: "r-7",
      field: "amount",
      maxAssignable: "100.00",
      shortfall: "5.00",
      preview: { algo: 1 },
      archivedId: CATEGORIA,
      movementId,
      retryAfter: 7,
    });
  });

  it("c22 una extensión con forma rara se descarta", async () => {
    respondeJson(
      409,
      { code: "x", field: 5, shortfall: { a: 1 }, movementId: null },
      {
        "Retry-After": "mañana",
      },
    );
    expect(await problemaDe(intentar("E-10", {}))).toEqual({
      code: "x",
      status: 409,
      requestId: "r-1",
    });
  });

  it("c22 el 404 toma el requestId de la cabecera", async () => {
    respondeJson(
      404,
      {
        type: "urn:moneo:problem:not_found",
        title: "No encontrado",
        status: 404,
        code: "not_found",
      },
      { "X-Request-Id": "r-404" },
    );
    expect(await problemaDe(intentar("E-12", { params: { spaceId: ESPACIO } }))).toEqual({
      code: "not_found",
      status: 404,
      requestId: "r-404",
    });
  });

  it("c22 un 502 con HTML da un error genérico, sin romperse", async () => {
    responde(
      () =>
        new Response("<html><body>Bad gateway</body></html>", {
          status: 502,
          headers: { "content-type": "text/html" },
        }),
    );
    const p = await problemaDe(intentar("E-10", {}));
    expect(p).toEqual({ code: "internal", status: 502 });
    expect(textoDeProblema(p)).toBe("Ocurrió un error inesperado.");
  });
});

const CUENTA_NUEVA = {
  name: "Nu",
  type: "wallet",
  holder: { kind: "shared" },
  openedOn: "2026-12-01",
  openingBalance: "800.00",
} as const;
const html = (estado: number, headers: Record<string, string> = {}) =>
  responde(
    () =>
      new Response("<html><body>Gateway Timeout</body></html>", {
        status: estado,
        headers: { "content-type": "text/html", ...headers },
      }),
  );
const crearCuenta = () => intentar("E-20", { params: { spaceId: ESPACIO }, body: CUENTA_NUEVA });
const SIN_RESPUESTA = "No sabemos si se guardó. Revisa antes de repetir.";

describe("K1 un 5xx sin nuestro code en una escritura es «no sabemos si se guardó»", () => {
  it("K1 502 con HTML en una lectura (E-18): error genérico", async () => {
    html(502);
    const p = await problemaDe(intentar("E-18", { params: { spaceId: ESPACIO } }));
    expect(p).toEqual({ code: "internal", status: 502 });
    expect(textoDeProblema(p)).toBe("Ocurrió un error inesperado.");
  });

  it("K1 504 con HTML en una escritura (E-20): sin_respuesta, con status y requestId", async () => {
    html(504, { "X-Request-Id": "r-504" });
    const p = await problemaDe(crearCuenta());
    expect(p).toEqual({ code: "sin_respuesta", status: 504, requestId: "r-504" });
    expect(textoDeProblema({ code: p.code, status: p.status })).toBe(SIN_RESPUESTA);
  });

  it("K1 502 con HTML en una escritura también", async () => {
    html(502);
    expect((await problemaDe(crearCuenta())).code).toBe("sin_respuesta");
  });

  it("K1 500 con HTML (sin nuestro code) en una escritura también: la frontera es >= 500", async () => {
    html(500);
    expect((await problemaDe(crearCuenta())).code).toBe("sin_respuesta");
  });

  it.each([
    ["sin code", { title: "Gateway Timeout" }],
    ["code que no es texto", { code: 504 }],
    ["code nulo", { code: null }],
  ])("K1 504 con JSON %s en una escritura: sin_respuesta", async (_, cuerpo) => {
    respondeJson(504, cuerpo);
    expect(await problemaDe(crearCuenta())).toEqual({
      code: "sin_respuesta",
      status: 504,
      requestId: "r-1",
    });
  });

  it("K1 504 con JSON sin code en una lectura: genérico", async () => {
    respondeJson(504, { title: "Gateway Timeout" });
    expect((await problemaDe(intentar("E-10", {}))).code).toBe("internal");
  });

  it("K1 500 con nuestro code internal en una escritura: genérico", async () => {
    respondeJson(500, { code: "internal" });
    const p = await problemaDe(crearCuenta());
    expect(p.code).toBe("internal");
    expect(textoDeProblema(p)).toBe("Ocurrió un error inesperado. (código r-1)");
  });

  it("K1 un 4xx sin code no se convierte (solo ≥ 500)", async () => {
    html(400);
    expect((await problemaDe(crearCuenta())).code).toBe("internal");
  });

  it("K1 un 503 busy con nuestro code sigue siendo busy", async () => {
    respondeJson(503, { code: "busy" });
    expect((await problemaDe(crearCuenta())).code).toBe("busy");
  });
});

describe("K2 busy en una escritura no invita a repetir", () => {
  it("K2 el problema de una escritura con busy lleva escritura: true", async () => {
    respondeJson(503, { code: "busy" }, { "Retry-After": "1" });
    const p = await problemaDe(crearCuenta());
    expect(p).toMatchObject({ code: "busy", status: 503, escritura: true });
    expect(textoDeProblema(p)).toBe(
      "El servidor está ocupado y no sabemos si se guardó. Revisa antes de repetir. (código r-1)",
    );
  });

  it("K2 en una lectura y en auth sale el texto de siempre", async () => {
    respondeJson(503, { code: "busy" });
    const lectura = await problemaDe(intentar("E-10", {}));
    expect(lectura.escritura).toBeUndefined();
    expect(textoDeProblema(lectura)).toBe(
      "El servidor está ocupado. Intenta de nuevo en un momento. (código r-1)",
    );
    const auth = await problemaDe(intentar("E-05", { body: { email: "a@b.co", password: "x" } }));
    expect(auth.escritura).toBeUndefined();
    expect(textoDeProblema(auth)).toBe(
      "El servidor está ocupado. Intenta de nuevo en un momento. (código r-1)",
    );
  });

  it("K2 otros errores de una escritura no llevan escritura", async () => {
    respondeJson(500, { code: "internal" });
    expect((await problemaDe(crearCuenta())).escritura).toBeUndefined();
  });
});

describe("c29 sin respuesta", () => {
  it("c29 una lectura sin red dice «No hay conexión»", async () => {
    responde(() => Promise.reject(new TypeError("Failed to fetch")) as never);
    const p = await problemaDe(intentar("E-10", {}));
    expect(p).toEqual({ code: "network", status: 0 });
    expect(textoDeProblema(p)).toMatch(/^No hay conexión/);
  });

  it("c29 una escritura sin red dice que no sabemos si se guardó", async () => {
    responde(() => Promise.reject(new TypeError("Failed to fetch")) as never);
    const p = await problemaDe(
      intentar("E-29", { params: { spaceId: ESPACIO }, body: GASTO, claveIdempotencia: CLAVE }),
    );
    expect(p).toEqual({ code: "sin_respuesta", status: 0 });
    expect(textoDeProblema(p)).toBe("No sabemos si se guardó. Revisa antes de repetir.");
  });

  it.each(["E-02", "E-03", "E-04", "E-05", "E-06", "E-07", "E-08", "E-09", "E-16"] as const)(
    "c29 %s (no es escritura) dice «network»",
    async (id) => {
      responde(() => Promise.reject(new TypeError("Failed to fetch")) as never);
      const p = await problemaDe(
        intentar(id, {
          body: { email: "a@b.co", password: "x", token: "t", tokenHash: "t" },
        } as never),
      );
      expect(p.code).toBe("network");
    },
  );

  it("c29 a los 30 s sin respuesta se corta, y no antes", async () => {
    vi.useFakeTimers();
    seCuelga();
    const pendiente = intentar("E-12", { params: { spaceId: ESPACIO } });
    let termino = false;
    void pendiente.then(() => (termino = true));
    await vi.advanceTimersByTimeAsync(29_999);
    expect(termino).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await problemaDe(pendiente)).toEqual({ code: "network", status: 0 });
    expect(llamadas[0]?.init.signal?.aborted).toBe(true);
  });

  it("c29 una escritura a los 30 s dice sin_respuesta", async () => {
    vi.useFakeTimers();
    seCuelga();
    const pendiente = intentar("E-14", { params: { spaceId: ESPACIO } });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await problemaDe(pendiente)).toEqual({ code: "sin_respuesta", status: 0 });
  });

  it("c29 el plazo cubre también la lectura del cuerpo", async () => {
    vi.useFakeTimers();
    llamadas = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        llamadas.push({ url, init });
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers(),
          text: () =>
            new Promise((_, rechazar) => {
              init.signal?.addEventListener("abort", () =>
                rechazar(new DOMException("Aborted", "AbortError")),
              );
            }),
        });
      }),
    );
    const pendiente = intentar("E-14", { params: { spaceId: ESPACIO } });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await problemaDe(pendiente)).toEqual({ code: "sin_respuesta", status: 0 });
  });

  it("c29 el temporizador se limpia al terminar", async () => {
    vi.useFakeTimers();
    responde(() => new Response(null, { status: 204 }));
    await intentar("E-06", {});
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("F5-07d2 · reglas de un 400", () => {
  const confirmar = () =>
    intentar("E-04", {
      body: { tokenHash: "abc", type: "email", displayName: "Ana", password: "x".repeat(12) },
    });

  it("devuelve los nombres de regla y nada más", async () => {
    respondeJson(400, {
      code: "invalid_request",
      errors: [
        { field: "password", rule: "same_password" },
        { field: "displayName", rule: "too_long", valor: "secreto" },
      ],
    });
    const r = await confirmar();
    expect(r).toEqual({
      ok: false,
      problema: {
        code: "invalid_request",
        status: 400,
        requestId: "r-1",
        rules: ["same_password", "too_long"],
      },
    });
    expect(JSON.stringify(r)).not.toContain("secreto");
  });

  it("descarta reglas con forma rara y no agrega `rules` si no queda ninguna", async () => {
    for (const errors of [
      [{ rule: "Con Espacios Y <b>" }, { rule: 3 }, "x"],
      [{ rule: "" }, { rule: "a".repeat(41) }],
      { rule: "same_password" },
      "same_password",
      null,
    ]) {
      respondeJson(400, { code: "invalid_request", errors });
      const r = await confirmar();
      expect(r.ok).toBe(false);
      expect(!r.ok && "rules" in r.problema).toBe(false);
    }
  });

  it("acepta una regla de justo 40 caracteres", async () => {
    respondeJson(400, { code: "invalid_request", errors: [{ rule: "a".repeat(40) }] });
    const r = await confirmar();
    expect(!r.ok && r.problema.rules).toEqual(["a".repeat(40)]);
  });

  it("sin `errors` (otros errores) no cambia nada", async () => {
    respondeJson(500, { code: "internal" });
    expect(await confirmar()).toEqual({
      ok: false,
      problema: { code: "internal", status: 500, requestId: "r-1" },
    });
  });
});

describe("tabla · qué es una escritura", () => {
  const LECTURAS_POST = ["E-02", "E-03", "E-04", "E-05", "E-06", "E-07", "E-08", "E-09", "E-16"];
  it("todo GET y las rutas de auth/E-16 no son escrituras", () => {
    for (const id of Object.keys(RUTAS) as IdRuta[]) {
      if (RUTAS[id].method === "GET" || LECTURAS_POST.includes(id)) {
        expect(esEscritura(id), id).toBe(false);
      }
    }
  });
  it("todo lo demás es escritura (una ruta nueva cuenta como escritura)", () => {
    const escrituras = (Object.keys(RUTAS) as IdRuta[]).filter(
      (id) => RUTAS[id].method !== "GET" && !LECTURAS_POST.includes(id),
    );
    expect(escrituras.length).toBeGreaterThan(20);
    for (const id of escrituras) expect(esEscritura(id), id).toBe(true);
    expect(esEscritura("E-29")).toBe(true);
    expect(esEscritura("E-17")).toBe(true);
  });
});
