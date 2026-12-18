// F6-01a · casos 25 a 31 (EN-7, EN-22, F6-01-D3, RNF-DIS-PWA-04)
import {
  MutationObserver,
  QueryObserver,
  onlineManager,
  type QueryClient,
} from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { pedir } from "./api";
import { crearQueryClient, opcionesEscritura, vaciarAlEntrar } from "./consultas";

const ESPACIO = "11111111-1111-4111-8111-111111111111";
const CUENTA = "44444444-4444-4444-8444-444444444444";
const CATEGORIA = "55555555-5555-4555-8555-555555555555";
const CLAVE = "99999999-9999-4999-8999-999999999999";

const GASTO = {
  kind: "expense",
  amount: "23500.00",
  accountId: CUENTA,
  categoryId: CATEGORIA,
  occurredOn: "2026-12-01",
} as const;
const CUENTA_NUEVA = {
  name: "Nu",
  type: "wallet",
  holder: { kind: "shared" },
  openedOn: "2026-12-01",
  openingBalance: "800.00",
} as const;

type Llamada = { url: string; init: RequestInit };
let llamadas: Llamada[] = [];
let irA: Mock<(ruta: "/entrar") => void>;
let cliente: QueryClient;

function problema(estado: number, code: string, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ code, status: estado, requestId: "r-1" }), {
    status: estado,
    headers: { "content-type": "application/problem+json", ...headers },
  });
}
function responde(fabrica: (url: string) => Response | Promise<Response>) {
  llamadas = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      llamadas.push({ url, init });
      return Promise.resolve(fabrica(url));
    }),
  );
}
/** Corre los temporizadores falsos hasta que se asiente lo pendiente. */
const avanzar = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  irA = vi.fn<(ruta: "/entrar") => void>();
  cliente = crearQueryClient({ irA });
  // Como lo hace QueryClientProvider: sin montar, el cliente no oye el regreso de la señal y la prueba no mediría nada.
  cliente.mount();
});
afterEach(() => {
  cliente.unmount();
  cliente.clear();
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function observarLectura(queryFn = () => pedir("E-10", {}).then((r) => r.datos)) {
  const obs = new QueryObserver(cliente, { queryKey: ["me"], queryFn });
  const baja = obs.subscribe(() => {});
  return { obs, baja };
}
function escribir(id: "E-20" | "E-21" | "E-29" | "E-07", vars: object) {
  const obs = new MutationObserver(cliente, opcionesEscritura(id) as never);
  const fin = (obs.mutate(vars as never) as Promise<unknown>).catch((e: unknown) => e);
  return { obs, fin };
}

describe("c25 lectura con 503 busy", () => {
  it("c25 reintenta tras Retry-After, máximo 2 veces, y luego muestra el error", async () => {
    responde(() => problema(503, "busy", { "Retry-After": "1" }));
    const { obs, baja } = observarLectura();
    await avanzar(0);
    expect(llamadas).toHaveLength(1);
    await avanzar(999);
    expect(llamadas).toHaveLength(1);
    await avanzar(1);
    expect(llamadas).toHaveLength(2);
    await avanzar(999);
    expect(llamadas).toHaveLength(2);
    await avanzar(1);
    expect(llamadas).toHaveLength(3);
    await avanzar(60_000);
    expect(llamadas).toHaveLength(3);
    const r = obs.getCurrentResult();
    expect(r.status).toBe("error");
    expect((r.error as unknown as { problema: { code: string } }).problema.code).toBe("busy");
    baja();
  });

  it("c25 el retraso sale de Retry-After", async () => {
    responde(() => problema(503, "busy", { "Retry-After": "3" }));
    const { baja } = observarLectura();
    await avanzar(2_999);
    expect(llamadas).toHaveLength(1);
    await avanzar(1);
    expect(llamadas).toHaveLength(2);
    baja();
  });
});

describe("c25 solo busy se reintenta", () => {
  it("c25 un 503 unavailable no se reintenta", async () => {
    responde(() => problema(503, "unavailable", { "Retry-After": "1" }));
    const { baja } = observarLectura();
    await avanzar(60_000);
    expect(llamadas).toHaveLength(1);
    baja();
  });
  it("c25 sin Retry-After espera 1 s", async () => {
    responde(() => problema(503, "busy"));
    const { baja } = observarLectura();
    await avanzar(999);
    expect(llamadas).toHaveLength(1);
    await avanzar(1);
    expect(llamadas).toHaveLength(2);
    baja();
  });
  it("c25 un Retry-After enorme se acota a 10 s", async () => {
    responde(() => problema(503, "busy", { "Retry-After": "3600" }));
    const { baja } = observarLectura();
    await avanzar(9_999);
    expect(llamadas).toHaveLength(1);
    await avanzar(1);
    expect(llamadas).toHaveLength(2);
    baja();
  });
});

describe("c26 escritura con 503 busy", () => {
  it("c26 no se reenvía sola", async () => {
    responde(() => problema(503, "busy", { "Retry-After": "1" }));
    const { fin } = escribir("E-20", { params: { spaceId: ESPACIO }, body: CUENTA_NUEVA });
    await avanzar(60_000);
    await fin;
    expect(llamadas).toHaveLength(1);
  });

  it("c26 E-29 sí: 2 reintentos con los mismos datos y la misma clave", async () => {
    responde(() => problema(503, "busy", { "Retry-After": "1" }));
    const { fin } = escribir("E-29", {
      params: { spaceId: ESPACIO },
      body: GASTO,
      claveIdempotencia: CLAVE,
    });
    await avanzar(0);
    expect(llamadas).toHaveLength(1);
    await avanzar(1_000);
    expect(llamadas).toHaveLength(2);
    await avanzar(1_000);
    expect(llamadas).toHaveLength(3);
    await avanzar(60_000);
    await fin;
    expect(llamadas).toHaveLength(3);
    const claves = llamadas.map((l) => new Headers(l.init.headers).get("Idempotency-Key"));
    expect(claves).toEqual([CLAVE, CLAVE, CLAVE]);
    expect(new Set(llamadas.map((l) => l.init.body)).size).toBe(1);
  });

  it("c26 E-29 con otro error no se reintenta", async () => {
    responde(() => problema(500, "internal"));
    const { fin } = escribir("E-29", {
      params: { spaceId: ESPACIO },
      body: GASTO,
      claveIdempotencia: CLAVE,
    });
    await avanzar(60_000);
    await fin;
    expect(llamadas).toHaveLength(1);
  });
});

describe("c27 ningún otro error se reintenta", () => {
  it.each([
    [400, "invalid_request"],
    [403, "forbidden"],
    [404, "not_found"],
    [409, "version_conflict"],
    [422, "invalid_reference"],
    [429, "too_many_attempts"],
    [500, "internal"],
  ])("c27 %i %s: una sola llamada, en lectura y en escritura", async (estado, code) => {
    responde(() => problema(estado, code, { "Retry-After": "1" }));
    const { baja } = observarLectura();
    await avanzar(60_000);
    expect(llamadas).toHaveLength(1);
    baja();
    llamadas.length = 0;
    const { fin } = escribir("E-29", {
      params: { spaceId: ESPACIO },
      body: GASTO,
      claveIdempotencia: CLAVE,
    });
    await avanzar(60_000);
    await fin;
    expect(llamadas).toHaveLength(1);
  });

  it("c27 una lectura sin red tampoco se reintenta sola", async () => {
    llamadas = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        llamadas.push({ url, init });
        return Promise.reject(new TypeError("Failed to fetch"));
      }),
    );
    const { baja } = observarLectura();
    await avanzar(60_000);
    expect(llamadas).toHaveLength(1);
    baja();
  });
});

describe("c28 sin conexión", () => {
  it("c28 una escritura falla de inmediato y no se envía al volver la señal", async () => {
    llamadas = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        llamadas.push({ url, init });
        return Promise.reject(new TypeError("Failed to fetch"));
      }),
    );
    onlineManager.setOnline(false);
    const { obs, fin } = escribir("E-20", { params: { spaceId: ESPACIO }, body: CUENTA_NUEVA });
    await avanzar(0);
    await fin;
    expect(llamadas).toHaveLength(1);
    expect(obs.getCurrentResult().status).toBe("error");
    expect(obs.getCurrentResult().isPaused).toBe(false);
    onlineManager.setOnline(true);
    await avanzar(60_000);
    expect(llamadas).toHaveLength(1);
  });

  it("c28 una lectura sin conexión intenta y, al volver la señal, se recarga", async () => {
    llamadas = [];
    let falla = true;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        llamadas.push({ url, init });
        return falla
          ? Promise.reject(new TypeError("Failed to fetch"))
          : Promise.resolve(
              new Response(
                JSON.stringify({
                  profile: { id: ESPACIO, displayName: "Ana", email: "a@b.co" },
                  memberships: [],
                }),
                { status: 200, headers: { "content-type": "application/json" } },
              ),
            );
      }),
    );
    onlineManager.setOnline(false);
    const { obs, baja } = observarLectura();
    await avanzar(0);
    expect(llamadas).toHaveLength(1);
    expect(obs.getCurrentResult().status).toBe("error");
    falla = false;
    onlineManager.setOnline(true);
    await avanzar(0);
    expect(llamadas).toHaveLength(2);
    expect(obs.getCurrentResult().status).toBe("success");
    baja();
  });
});

describe("c30 conflictos de versión o de saldo", () => {
  it.each(["version_conflict", "balance_changed"])(
    "c30 %s: una sola escritura y se recargan los datos",
    async (code) => {
      let lecturas = 0;
      responde((url) => {
        if (url.includes("/me")) {
          lecturas++;
          return new Response(
            JSON.stringify({
              profile: { id: ESPACIO, displayName: "Ana", email: "a@b.co" },
              memberships: [],
            }),
            { status: 200 },
          );
        }
        return problema(409, code);
      });
      const { baja } = observarLectura();
      await avanzar(0);
      expect(lecturas).toBe(1);
      const { fin } = escribir("E-21", {
        params: { spaceId: ESPACIO, accountId: CUENTA },
        body: { name: "Nu", version: 1 },
      });
      await avanzar(60_000);
      await fin;
      expect(lecturas).toBe(2);
      const escrituras = llamadas.filter((l) => l.init.method === "PATCH");
      expect(escrituras).toHaveLength(1);
      baja();
    },
  );

  it("c30 una escritura sin respuesta también recarga y no reenvía", async () => {
    let lecturas = 0;
    llamadas = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        llamadas.push({ url, init });
        if (url.includes("/me")) {
          lecturas++;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                profile: { id: ESPACIO, displayName: "Ana", email: "a@b.co" },
                memberships: [],
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.reject(new TypeError("Failed to fetch"));
      }),
    );
    const { baja } = observarLectura();
    await avanzar(0);
    const { fin } = escribir("E-20", { params: { spaceId: ESPACIO }, body: CUENTA_NUEVA });
    await avanzar(60_000);
    await fin;
    expect(lecturas).toBe(2);
    expect(llamadas.filter((l) => l.init.method === "POST")).toHaveLength(1);
    baja();
  });

  it("c30 otros errores no recargan", async () => {
    let lecturas = 0;
    responde((url) => {
      if (url.includes("/me")) {
        lecturas++;
        return new Response(
          JSON.stringify({
            profile: { id: ESPACIO, displayName: "Ana", email: "a@b.co" },
            memberships: [],
          }),
          { status: 200 },
        );
      }
      return problema(422, "invalid_reference");
    });
    const { baja } = observarLectura();
    await avanzar(0);
    const { fin } = escribir("E-20", { params: { spaceId: ESPACIO }, body: CUENTA_NUEVA });
    await avanzar(60_000);
    await fin;
    expect(lecturas).toBe(1);
    baja();
  });
});

describe("c31 sesión perdida", () => {
  it.each(["lectura", "escritura"])("c31 401 unauthenticated en una %s", async (cual) => {
    cliente.setQueryData(["otra"], { dato: 1 });
    responde(() => problema(401, "unauthenticated"));
    if (cual === "lectura") {
      const { baja } = observarLectura();
      await avanzar(60_000);
      baja();
    } else {
      const { fin } = escribir("E-20", { params: { spaceId: ESPACIO }, body: CUENTA_NUEVA });
      await avanzar(60_000);
      await fin;
    }
    expect(cliente.getQueryData(["otra"])).toBeUndefined();
    expect(irA).toHaveBeenCalledTimes(1);
    expect(irA).toHaveBeenCalledWith("/entrar");
  });

  it("c20 [F6-02a] una lectura con meta irAEntrarSi401: false no vacía ni va a /entrar; las demás sí", async () => {
    cliente.setQueryData(["otra"], { dato: 1 });
    responde(() => problema(401, "unauthenticated"));
    const obs = new QueryObserver(cliente, {
      queryKey: ["me"],
      queryFn: () => pedir("E-10", {}).then((r) => r.datos),
      meta: { irAEntrarSi401: false },
    });
    const baja = obs.subscribe(() => {});
    await avanzar(60_000);
    baja();
    expect(obs.getCurrentResult().error).toBeTruthy();
    expect(cliente.getQueryData(["otra"])).toEqual({ dato: 1 });
    expect(irA).not.toHaveBeenCalled();
  });

  it("c31 401 invalid_credentials no vacía ni redirige", async () => {
    cliente.setQueryData(["otra"], { dato: 1 });
    responde(() => problema(401, "invalid_credentials"));
    const { fin } = escribir("E-20", { params: { spaceId: ESPACIO }, body: CUENTA_NUEVA });
    await avanzar(60_000);
    await fin;
    expect(cliente.getQueryData(["otra"])).toEqual({ dato: 1 });
    expect(irA).not.toHaveBeenCalled();
  });

  it("c31 un 403 o un 500 tampoco", async () => {
    cliente.setQueryData(["otra"], { dato: 1 });
    for (const [estado, code] of [
      [403, "forbidden"],
      [500, "internal"],
    ] as const) {
      responde(() => problema(estado, code));
      const { fin } = escribir("E-20", { params: { spaceId: ESPACIO }, body: CUENTA_NUEVA });
      await avanzar(60_000);
      await fin;
    }
    expect(cliente.getQueryData(["otra"])).toEqual({ dato: 1 });
    expect(irA).not.toHaveBeenCalled();
  });
});

describe("el QueryClient", () => {
  it("cada llamada a la fábrica da un cliente distinto (nunca uno compartido)", () => {
    expect(crearQueryClient({ irA })).not.toBe(crearQueryClient({ irA }));
  });
  it("las lecturas y escrituras usan networkMode always y las lecturas se recargan al reconectar", () => {
    const d = cliente.getDefaultOptions();
    expect(d.queries?.networkMode).toBe("always");
    expect(d.mutations?.networkMode).toBe("always");
    expect(d.queries?.refetchOnReconnect).toBe(true);
    expect(opcionesEscritura("E-29").networkMode ?? d.mutations?.networkMode).toBe("always");
  });
});

describe("K2 busy final en una mutación recarga las consultas", () => {
  const me = () =>
    new Response(
      JSON.stringify({
        profile: { id: ESPACIO, displayName: "Ana", email: "a@b.co" },
        memberships: [],
      }),
      { status: 200 },
    );

  it("K2 una escritura sin reintentos (E-20) con busy: recarga y no reenvía", async () => {
    let lecturas = 0;
    responde((url) => {
      if (url.includes("/me")) {
        lecturas++;
        return me();
      }
      return problema(503, "busy", { "Retry-After": "1" });
    });
    const { baja } = observarLectura();
    await avanzar(0);
    const { fin } = escribir("E-20", { params: { spaceId: ESPACIO }, body: CUENTA_NUEVA });
    await avanzar(60_000);
    await fin;
    expect(lecturas).toBe(2);
    expect(llamadas.filter((l) => l.init.method === "POST")).toHaveLength(1);
    baja();
  });

  it("K1 un 504 con HTML en una escritura recarga las consultas y no reenvía", async () => {
    let lecturas = 0;
    responde((url) => {
      if (url.includes("/me")) {
        lecturas++;
        return me();
      }
      return new Response("<html>Gateway Timeout</html>", {
        status: 504,
        headers: { "content-type": "text/html" },
      });
    });
    const { baja } = observarLectura();
    await avanzar(0);
    const { fin } = escribir("E-20", { params: { spaceId: ESPACIO }, body: CUENTA_NUEVA });
    await avanzar(60_000);
    await fin;
    expect(lecturas).toBe(2);
    expect(llamadas.filter((l) => l.init.method === "POST")).toHaveLength(1);
    baja();
  });

  it("K2 un busy de una lectura no recarga nada más (solo reintenta, 3 llamadas)", async () => {
    responde(() => problema(503, "busy", { "Retry-After": "1" }));
    const { baja } = observarLectura();
    await avanzar(60_000);
    expect(llamadas).toHaveLength(3);
    baja();
  });

  it("K2 E-29: durante los reintentos no recarga; al agotarlos, sí", async () => {
    let lecturas = 0;
    responde((url) => {
      if (url.includes("/me")) {
        lecturas++;
        return me();
      }
      return problema(503, "busy", { "Retry-After": "1" });
    });
    const { baja } = observarLectura();
    await avanzar(0);
    const { fin } = escribir("E-29", {
      params: { spaceId: ESPACIO },
      body: GASTO,
      claveIdempotencia: CLAVE,
    });
    await avanzar(1_500);
    expect(llamadas.filter((l) => l.init.method === "POST")).toHaveLength(2);
    expect(lecturas).toBe(1);
    await avanzar(60_000);
    await fin;
    expect(llamadas.filter((l) => l.init.method === "POST")).toHaveLength(3);
    expect(lecturas).toBe(2);
    baja();
  });
});

describe("c45 vaciarAlEntrar", () => {
  it("c45 vacía toda la caché de consultas (lo de la persona anterior no queda)", () => {
    cliente.setQueryData(["me"], { profile: { displayName: "Ana" } });
    cliente.setQueryData(["spaces", ESPACIO], { nombre: "Casa de Ana" });
    expect(cliente.getQueryCache().getAll()).toHaveLength(2);
    vaciarAlEntrar(cliente);
    expect(cliente.getQueryCache().getAll()).toHaveLength(0);
    expect(cliente.getQueryData(["me"])).toBeUndefined();
    expect(cliente.getQueryData(["spaces", ESPACIO])).toBeUndefined();
  });
});
