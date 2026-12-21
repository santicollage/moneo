/**
 * E2E · Cuentas (F6-02b; casos 5 a 46).
 *
 * Contra la app y el Supabase LOCAL con Mailpit, con personas propias (registro por el correo, como `espacio.spec.ts`).
 * Lo que necesita un fallo raro o un estado imposible con datos reales (10, 20, 21, 25, 26, 27, 32 y 39 a 42, y la parte del
 * 8 que pide un archivado con saldo) se simula con `page.route`; el resto va contra la API real. El espacio, las cuentas,
 * las invitaciones y el gasto del 35 se arman por la API (`page.request`), nunca por SQL.
 * El pool `dueno` NO se cierra aquí (se cierra solo al quedar ocioso). Sin `describe.serial` ni pausas fijas.
 *
 * Cada prueba es independiente: usa cuentas con nombre propio en el espacio COMUN de `beforeAll` o crea su propio espacio.
 */
import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { abrir, BASE, reiniciarContadorIp } from "./_ayudantes";
import {
  archivarPorApi,
  conSesion,
  cuentaPorApi,
  gastoPorApi,
  hoyBogota,
  perfilId,
  persona,
  personaConEspacio,
  quitarPersonas,
  sinScrollHorizontal,
  sumarColaborador,
  type CuentaApi,
  type Persona,
} from "./_personas";

// ───────── Mundo compartido ─────────
const COMUN: {
  ana?: Persona;
  beto?: Persona;
  spaceId: string;
  anaId: string;
  betoId: string;
} = { spaceId: "", anaId: "", betoId: "" };

const nombre = (p: string) => `${p} ${randomUUID().slice(0, 6)}`;
/** El texto de la persona abre su sesión en 390 px (móvil) salvo que se pida otro tamaño. */
async function comoAna(browser: Browser, tamano?: { width: number; height: number }) {
  if (!COMUN.ana) throw new Error("falta Ana");
  return conSesion(browser, COMUN.ana, tamano);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const ana = await personaConEspacio(browser, "cta-ana", "Ana Dueña");
  COMUN.ana = ana.persona;
  COMUN.spaceId = ana.spaceId;
  COMUN.anaId = ana.profileId;
  COMUN.beto = await persona(browser, "cta-beto", "Beto Colab");
  const beto = await sumarColaborador(browser, ana.page, ana.spaceId, COMUN.beto);
  COMUN.betoId = await perfilId(beto.page);
  COMUN.beto.estado = await beto.contexto.storageState();
  await beto.contexto.close();
  await ana.contexto.close();
});
test.beforeEach(async () => {
  await reiniciarContadorIp();
});
test.afterAll(async () => {
  await quitarPersonas();
});

// ───────── API simulada (R) ─────────
type Peticion = { metodo: string; ruta: string; accion?: string; cuerpo?: Record<string, unknown> };
type Respuesta = { status: number; cuerpo?: unknown } | "abortar";
const problema = (status: number, code: string, extra: Record<string, unknown> = {}) => ({
  status,
  cuerpo: { code, status, requestId: "r-1", ...extra },
});

function cuentaFalsa(parcial: Partial<CuentaApi> = {}): CuentaApi {
  return {
    id: randomUUID(),
    name: "Ahorros Nu",
    type: "savings",
    holder: { kind: "member", profileId: COMUN.anaId, displayName: "Ana Dueña" },
    openedOn: "2026-11-01",
    openingBalance: "50000.00",
    balance: "50000.00",
    archived: false,
    version: 1,
    ...parcial,
  };
}

const centavos = (s: string) => BigInt(s.replace(".", ""));
const dinero = (c: bigint) =>
  `${c < 0n ? "-" : ""}${(c < 0n ? -c : c) / 100n}.${String((c < 0n ? -c : c) % 100n).padStart(2, "0")}`;

type Simulacion = {
  cuentas: CuentaApi[];
  peticiones: Peticion[];
  /** Quién responde a cada escritura; sin él, un 500. */
  responder: (p: Peticion, s: Simulacion) => Respuesta | undefined;
  /** Los GET de lista y de cuenta pasan por aquí antes de responder (para demorarlos o fallarlos). */
  leer?: (p: Peticion, s: Simulacion) => Respuesta | Promise<Respuesta | undefined> | undefined;
  miembros: { profileId: string; displayName: string; role: "owner" | "collaborator" }[];
  contar: (metodo: string, accion?: string) => number;
};

async function simular(page: Page, init: Partial<Simulacion> = {}): Promise<Simulacion> {
  const s: Simulacion = {
    cuentas: [],
    peticiones: [],
    responder: () => undefined,
    miembros: [
      { profileId: COMUN.anaId, displayName: "Ana Dueña", role: "owner" },
      { profileId: COMUN.betoId, displayName: "Beto Colab", role: "collaborator" },
    ],
    contar: (metodo, accion) =>
      s.peticiones.filter((p) => p.metodo === metodo && p.accion === accion).length,
    ...init,
  };
  const lista = () => {
    const activas = s.cuentas.filter((c) => !c.archived);
    const total = activas.reduce((a, c) => a + centavos(c.balance), 0n);
    const porTitular = [
      ...s.miembros.map((m) => ({
        holder: { kind: "member", profileId: m.profileId, displayName: m.displayName },
        balance: dinero(
          activas
            .filter((c) => c.holder.kind === "member" && c.holder.profileId === m.profileId)
            .reduce((a, c) => a + centavos(c.balance), 0n),
        ),
      })),
      {
        holder: { kind: "shared" },
        balance: dinero(
          activas
            .filter((c) => c.holder.kind === "shared")
            .reduce((a, c) => a + centavos(c.balance), 0n),
        ),
      },
    ];
    return { totals: { total: dinero(total), byHolder: porTitular }, accounts: s.cuentas };
  };
  const responder = async (route: import("@playwright/test").Route, r: Respuesta | undefined) => {
    if (r === "abortar") return route.abort();
    const res = r ?? problema(500, "internal");
    return route.fulfill({
      status: res.status,
      contentType: res.status >= 400 ? "application/problem+json" : "application/json",
      body: res.cuerpo === undefined ? "" : JSON.stringify(res.cuerpo),
    });
  };
  await page.route(`**/api/v1/spaces/${COMUN.spaceId}/accounts**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const [, , , , , , cuentaId, accion] = url.pathname.split("/");
    const datos = req.postData();
    const p: Peticion = {
      metodo: req.method(),
      ruta: url.pathname,
      accion: accion ?? (cuentaId ? undefined : "lista"),
      cuerpo: datos ? (JSON.parse(datos) as Record<string, unknown>) : undefined,
    };
    // `accion` de la lista es «lista» solo para distinguirla; la cuenta sola va sin acción.
    s.peticiones.push(p);
    if (req.method() === "GET") {
      const previa = await s.leer?.(p, s);
      if (previa) return responder(route, previa);
      if (!cuentaId) return responder(route, { status: 200, cuerpo: lista() });
      const c = s.cuentas.find((x) => x.id === cuentaId);
      return responder(route, c ? { status: 200, cuerpo: c } : problema(404, "not_found"));
    }
    return responder(route, s.responder(p, s));
  });
  await page.route(`**/api/v1/spaces/${COMUN.spaceId}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: COMUN.spaceId,
        name: "Casa",
        kind: "shared",
        members: s.miembros,
      }),
    }),
  );
  return s;
}

const pesos = (n: string) => `$ ${n}`;

// ───────── C1 · lista ─────────
test("5 y 9 · sin cuentas: tres filas de titular en $ 0 (miembros en el orden de E-18 y «Compartida» al final) y el estado vacío", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const ana = await personaConEspacio(browser, "cta-vacia", "Ana Vacía");
  const beto = await sumarColaborador(
    browser,
    ana.page,
    ana.spaceId,
    await persona(browser, "cta-vacia-b", "Beto Vacío"),
  );
  await beto.contexto.close();
  const e18 = await ana.page.request.get(`/api/v1/spaces/${ana.spaceId}/accounts`);
  const { totals } = (await e18.json()) as {
    totals: { byHolder: { holder: { kind: string; displayName?: string } }[] };
  };
  const esperados = totals.byHolder.map((h) => h.holder.displayName ?? "Compartida");
  expect(esperados).toHaveLength(3);
  expect(esperados[2]).toBe("Compartida");

  await abrir(ana.page, "/cuentas");
  await expect(ana.page.getByText("Saldo total")).toBeVisible();
  await expect(ana.page.getByTestId("saldo-total")).toHaveText(pesos("0"));
  const filas = ana.page.getByTestId("fila-titular");
  await expect(filas).toHaveCount(3);
  for (const [i, titular] of esperados.entries()) {
    await expect(filas.nth(i)).toContainText(titular);
    await expect(filas.nth(i)).toContainText(pesos("0"));
  }
  // c9
  await expect(ana.page.getByText("Aún no hay cuentas")).toBeVisible();
  await expect(
    ana.page.getByText(
      "Crea una por cada cuenta, billetera o tarjeta que usen para la plata de la casa.",
    ),
  ).toBeVisible();
  await expect(ana.page.getByRole("link", { name: "Crear cuenta" })).toHaveCount(1);
  await ana.contexto.close();
});

test("7 y 8 · activas con nombre, titular · tipo y saldo con signo; las archivadas plegadas, con «Desarchivar» y fuera del total", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const s = await personaConEspacio(browser, "cta-lista", "Ana Lista");
  const a = await cuentaPorApi(s.page, s.spaceId, s.profileId, {
    name: "Nu",
    openingBalance: "300000.00",
  });
  await cuentaPorApi(s.page, s.spaceId, s.profileId, {
    name: "Visa",
    type: "credit_card",
    holder: { kind: "shared" },
    openingBalance: "-120000.00",
  });
  const vieja = await cuentaPorApi(s.page, s.spaceId, s.profileId, { name: "Vieja", type: "cash" });
  await archivarPorApi(s.page, s.spaceId, vieja);

  await abrir(s.page, "/cuentas");
  await expect(s.page.getByTestId("saldo-total")).toHaveText(pesos("180.000"));
  const nu = s.page.getByTestId("fila-cuenta").filter({ hasText: "Nu" });
  await expect(nu).toContainText("Ana Lista · Ahorros");
  await expect(nu).toContainText(pesos("300.000"));
  const visa = s.page.getByTestId("fila-cuenta").filter({ hasText: "Visa" });
  await expect(visa).toContainText("Compartida · Tarjeta de crédito");
  await expect(visa).toContainText("−$ 120.000");
  await expect(s.page.getByTestId("fila-cuenta")).toHaveCount(2);
  await nu.click();
  await expect(s.page).toHaveURL(`${BASE}/cuentas/${a.id}`);
  await s.page.goBack();

  // c8: plegadas hasta desplegarlas
  const plegable = s.page.getByRole("button", { name: "Archivadas (1)" });
  await expect(plegable).toHaveAttribute("aria-expanded", "false");
  await expect(s.page.getByText("Vieja")).toHaveCount(0);
  await plegable.click();
  await expect(plegable).toHaveAttribute("aria-expanded", "true");
  const archivada = s.page.getByTestId("fila-archivada").filter({ hasText: "Vieja" });
  await expect(archivada).toContainText("Efectivo");
  await expect(archivada.getByRole("button", { name: "Desarchivar" })).toBeVisible();
  await expect(s.page.getByTestId("saldo-total")).toHaveText(pesos("180.000"));
  await s.contexto.close();
});

test("8 (R) · el total es el que dice E-18: un archivado con saldo no se suma", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  await simular(page, {
    cuentas: [
      cuentaFalsa({ name: "Activa", balance: "40000.00" }),
      cuentaFalsa({ name: "Rara", balance: "70000.00", archived: true }),
    ],
    // El servidor excluye las archivadas del total; la lista las trae igual.
    leer: (p, s) =>
      p.accion === "lista"
        ? {
            status: 200,
            cuerpo: {
              totals: {
                total: "40000.00",
                byHolder: [
                  {
                    holder: { kind: "member", profileId: COMUN.anaId, displayName: "Ana Dueña" },
                    balance: "40000.00",
                  },
                  {
                    holder: { kind: "member", profileId: COMUN.betoId, displayName: "Beto Colab" },
                    balance: "0.00",
                  },
                  { holder: { kind: "shared" }, balance: "0.00" },
                ],
              },
              accounts: s.cuentas,
            },
          }
        : undefined,
  });
  await abrir(page, "/cuentas");
  await expect(page.getByTestId("saldo-total")).toHaveText(pesos("40.000"));
  await expect(page.getByTestId("fila-titular")).toHaveCount(3);
  await contexto.close();
});

test("10 (R) · cargando: esqueleto; error: «No pudimos cargar las cuentas.» y «Reintentar» vuelve a pedir E-18", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  let soltar: () => void = () => undefined;
  const compuerta = new Promise<void>((r) => (soltar = r));
  const s = await simular(page, {
    cuentas: [cuentaFalsa({ name: "Después" })],
    leer: async (p, sim) => {
      if (p.accion !== "lista") return undefined;
      const n = sim.contar("GET", "lista");
      if (n === 1) {
        await compuerta;
        return problema(500, "internal");
      }
      return undefined;
    },
  });
  await page.goto("/cuentas");
  await expect(page.getByTestId("esqueleto-cuentas")).toBeVisible();
  soltar();
  await expect(page.getByText("No pudimos cargar las cuentas.")).toBeVisible();
  await expect(page.getByTestId("esqueleto-cuentas")).toHaveCount(0);
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByText("Después")).toBeVisible();
  expect(s.contar("GET", "lista")).toBe(2);
  await contexto.close();
});

test("11 · el colaborador ve y hace lo mismo: ve las cuentas de la casa y crea una", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const ana = await comoAna(browser);
  const compartida = nombre("Compartida de Ana");
  await cuentaPorApi(ana.page, COMUN.spaceId, COMUN.anaId, {
    name: compartida,
    holder: { kind: "shared" },
  });
  await ana.contexto.close();

  if (!COMUN.beto) throw new Error("falta Beto");
  const { contexto, page } = await conSesion(browser, COMUN.beto);
  await abrir(page, "/cuentas");
  await expect(page.getByTestId("fila-cuenta").filter({ hasText: compartida })).toBeVisible();
  const propia = nombre("Efectivo de Beto");
  await page.getByRole("link", { name: "Crear cuenta" }).click();
  await expect(page).toHaveURL(`${BASE}/cuentas/nueva`);
  await page.getByLabel("Nombre").fill(propia);
  await page.getByLabel("Tipo").selectOption("cash");
  await page.getByLabel("Saldo inicial").fill("25.000");
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.getByRole("heading", { name: propia })).toBeVisible();
  await expect(page.getByTestId("saldo-cuenta")).toHaveText(pesos("25.000"));
  await abrir(page, "/cuentas");
  await expect(page.getByTestId("fila-cuenta").filter({ hasText: propia })).toContainText(
    "Beto Colab · Efectivo",
  );
  await contexto.close();
});

// ───────── C3 · crear ─────────
test("16 y 17 · bajo el monto cuánto suma o resta a Por asignar; titulares de E-12 más «Compartida» y los avisos", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  await abrir(page, "/cuentas/nueva");
  const monto = page.getByLabel("Saldo inicial");
  await expect(page.getByText(/Este saldo (suma|resta)/)).toHaveCount(0);
  await monto.fill("700.000");
  await expect(page.getByText("Este saldo suma $ 700.000 a Por asignar.")).toBeVisible();
  await page.getByRole("radio", { name: "Debo" }).check();
  await expect(page.getByText("Este saldo resta $ 700.000 de Por asignar.")).toBeVisible();
  await monto.fill("0");
  await expect(page.getByText(/Este saldo (suma|resta)/)).toHaveCount(0);

  // c17
  const opciones = await page.getByLabel("Titular").locator("option").allTextContents();
  expect(opciones.map((o) => o.trim()).sort()).toEqual(["Ana Dueña", "Beto Colab", "Compartida"]);
  await expect(page.getByText("El titular no se puede cambiar después.")).toBeVisible();
  await expect(
    page.getByText("Préstamos y compras diferidas no son cuentas: registra cada cuota como gasto."),
  ).toBeVisible();
  await contexto.close();
});

test("12 a 15 · errores junto al campo y sin petición; la tarjeta cambia el selector a «Debo» solo si no se tocó", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const escrituras: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") escrituras.push(r.url());
  });
  await abrir(page, "/cuentas/nueva");
  await expect(page.getByLabel("Fecha de apertura")).toHaveValue(hoyBogota());
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.getByText("Escribe un nombre para la cuenta.")).toBeVisible();
  // c14 en pantalla: un signo escrito es error y no se envía
  await page.getByLabel("Nombre").fill("Prueba");
  await page.getByLabel("Saldo inicial").fill("-700.000");
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.getByText(/sin signo/i)).toBeVisible();
  // c13 fecha
  await page.getByLabel("Saldo inicial").fill("1000");
  await page.getByLabel("Fecha de apertura").fill("1999-12-31");
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page.getByText(/antes del 01\/01\/2000/)).toBeVisible();
  expect(escrituras).toEqual([]);

  // c15
  await expect(page.getByRole("radio", { name: "Tengo" })).toBeChecked();
  await page.getByLabel("Tipo").selectOption("credit_card");
  await expect(page.getByRole("radio", { name: "Debo" })).toBeChecked();
  await page.getByLabel("Tipo").selectOption("savings");
  await expect(page.getByRole("radio", { name: "Tengo" })).toBeChecked();
  await page.getByRole("radio", { name: "Debo" }).check(); // la persona lo tocó…
  await page.getByRole("radio", { name: "Tengo" }).check(); // …y lo dejó en «Tengo»
  await page.getByLabel("Tipo").selectOption("credit_card");
  await expect(page.getByRole("radio", { name: "Tengo" })).toBeChecked();
  await contexto.close();
});

test("18 y 19 · dos toques en «Crear cuenta» envían una sola petición y llevan a la cuenta nueva con su saldo", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const peticiones: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith(`/spaces/${COMUN.spaceId}/accounts`)) {
      peticiones.push(r.url());
    }
  });
  const n = nombre("Tarjeta");
  await abrir(page, "/cuentas/nueva");
  await page.getByLabel("Nombre").fill(`  ${n}  `);
  await page.getByLabel("Tipo").selectOption("credit_card");
  await page.getByLabel("Saldo inicial").fill("700.000");
  await expect(page.getByRole("radio", { name: "Debo" })).toBeChecked();
  await page.getByRole("button", { name: "Crear cuenta" }).dblclick();
  await expect(page).toHaveURL(new RegExp(`${BASE}/cuentas/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { name: n, exact: true })).toBeVisible();
  await expect(page.getByTestId("saldo-cuenta")).toHaveText("−$ 700.000");
  expect(peticiones).toHaveLength(1);
  // la lista ya la trae (E-18 recargada)
  await page.getByRole("link", { name: "Todas las cuentas" }).click();
  await expect(page.getByTestId("fila-cuenta").filter({ hasText: n })).toBeVisible();
  await contexto.close();
});

test("20 (R) · 422 date_out_of_range deja el error junto a la fecha", async ({ browser }) => {
  const { contexto, page } = await comoAna(browser);
  const s = await simular(page, {
    responder: (p) =>
      p.metodo === "POST" ? problema(422, "date_out_of_range", { field: "openedOn" }) : undefined,
  });
  await abrir(page, "/cuentas/nueva");
  await page.getByLabel("Nombre").fill("Con fecha mala");
  await page.getByLabel("Saldo inicial").fill("1000");
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(
    page.getByText("La fecha está fuera del rango permitido. Elige otra."),
  ).toBeVisible();
  await expect(page.getByLabel("Nombre")).toHaveValue("Con fecha mala");
  expect(s.contar("POST", "lista")).toBe(1);
  await contexto.close();
});

test("20 (R) · 422 invalid_reference recarga E-12 y avisa junto al titular", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const s = await simular(page, {
    responder: (p, sim) => {
      if (p.metodo !== "POST") return undefined;
      // Beto salió del espacio entre que se abrió el formulario y se envió.
      sim.miembros = sim.miembros.filter((m) => m.profileId !== COMUN.betoId);
      return problema(422, "invalid_reference", { field: "holder.profileId" });
    },
  });
  await abrir(page, "/cuentas/nueva");
  await page.getByLabel("Nombre").fill("Para Beto");
  await page.getByLabel("Titular").selectOption({ label: "Beto Colab" });
  await page.getByLabel("Saldo inicial").fill("1000");
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(
    page.getByText("Esa persona ya no está en el espacio. Elige otro titular."),
  ).toBeVisible();
  await expect(page.getByLabel("Titular").locator("option")).toHaveCount(2);
  await expect(page.getByLabel("Nombre")).toHaveValue("Para Beto");
  expect(s.contar("POST", "lista")).toBe(1);
  await contexto.close();
});

for (const [titulo, respuesta] of [
  ["sin respuesta", "abortar"],
  ["busy", problema(503, "busy")],
] as const) {
  test(`21 (R) · ${titulo}: no se reenvía; se recarga E-18 y el formulario conserva lo escrito`, async ({
    browser,
  }) => {
    const { contexto, page } = await comoAna(browser);
    const s = await simular(page, {
      responder: (p) => (p.metodo === "POST" ? respuesta : undefined),
    });
    await abrir(page, "/cuentas/nueva");
    await page.getByLabel("Nombre").fill("Dudosa");
    await page.getByLabel("Saldo inicial").fill("1000");
    const antes = s.contar("GET", "lista");
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await expect(
      page.getByText(
        "No sabemos si se creó. Revisa la lista de cuentas antes de crearla otra vez.",
      ),
    ).toBeVisible();
    await expect(page.getByLabel("Nombre")).toHaveValue("Dudosa");
    await expect(page.getByLabel("Saldo inicial")).toHaveValue("1000");
    await expect.poll(() => s.contar("GET", "lista")).toBeGreaterThan(antes);
    expect(s.contar("POST", "lista")).toBe(1);
    await contexto.close();
  });
}

// ───────── C2 · detalle ─────────
test("22 y 23 · el detalle muestra titular · tipo · desde, saldo y acciones; con saldo, «Archivar» inactivo y el motivo; sin «Movimientos»", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const n = nombre("Con saldo");
  const c = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, {
    name: n,
    type: "checking",
    openingBalance: "50000.00",
  });
  await abrir(page, `/cuentas/${c.id}`);
  await expect(page.getByRole("heading", { name: n })).toBeVisible();
  const [y, m, d] = hoyBogota().split("-");
  await expect(page.getByTestId("subtitulo")).toHaveText(
    `Ana Dueña · Corriente · desde ${d}/${m}/${y}`,
  );
  await expect(page.getByTestId("saldo-cuenta")).toHaveText(pesos("50.000"));
  await expect(page.getByRole("button", { name: "Ajustar al banco" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Editar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Archivar" })).toBeDisabled();
  await expect(
    page.getByText("Solo se archiva con saldo $ 0. Ajústala o transfiere primero."),
  ).toBeVisible();
  // D6: la lista de movimientos llega en F6-03b (los atajos de F6-03a tienen su prueba en movimiento.spec.ts)
  for (const prohibido of ["Movimientos"]) {
    await expect(page.getByRole("main").getByText(prohibido)).toHaveCount(0);
  }
  await contexto.close();
});

test("24 y 26 · con saldo 0 se archiva (solo lectura, «Archivada», «Desarchivar») y se desarchiva activa con saldo $ 0", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const n = nombre("En cero");
  const c = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, { name: n });
  await abrir(page, `/cuentas/${c.id}`);
  await expect(page.getByRole("button", { name: "Archivar" })).toBeEnabled();
  await expect(page.getByText("Solo se archiva con saldo $ 0")).toHaveCount(0);
  await page.getByRole("button", { name: "Archivar" }).click();
  await expect(page.getByText("Archivada", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Desarchivar" })).toBeVisible();
  for (const oculto of ["Ajustar al banco", "Archivar"]) {
    await expect(page.getByRole("button", { name: oculto, exact: true })).toHaveCount(0);
  }
  await expect(page.getByRole("link", { name: "Editar" })).toHaveCount(0);

  await page.getByRole("link", { name: "Todas las cuentas" }).click();
  await page.getByRole("button", { name: /^Archivadas \(/ }).click();
  await expect(page.getByTestId("fila-archivada").filter({ hasText: n })).toBeVisible();
  await expect(page.getByTestId("fila-cuenta").filter({ hasText: n })).toHaveCount(0);

  // c26 · desde la lista
  await page
    .getByTestId("fila-archivada")
    .filter({ hasText: n })
    .getByRole("button", { name: "Desarchivar" })
    .click();
  await expect(page.getByTestId("fila-cuenta").filter({ hasText: n })).toContainText(pesos("0"));
  // y desde el detalle
  await page.getByTestId("fila-cuenta").filter({ hasText: n }).click();
  await expect(page.getByRole("button", { name: "Archivar" })).toBeEnabled();
  await expect(page.getByText("Archivada", { exact: true })).toHaveCount(0);
  await contexto.close();
});

test("24 · una archivada no se edita ni se ajusta por la URL: /editar y ?ajustar=1 dejan en el detalle, solo lectura", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, { name: nombre("Archivada URL") });
  await archivarPorApi(page, COMUN.spaceId, c);
  await abrir(page, `/cuentas/${c.id}/editar`);
  await expect(page).toHaveURL(`${BASE}/cuentas/${c.id}`);
  await expect(page.getByLabel("Nombre")).toHaveCount(0);
  await abrir(page, `/cuentas/${c.id}?ajustar=1`);
  await expect(page.getByText("Archivada", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await contexto.close();
});

test("25 (R) · 409 has_balance al archivar recarga E-19 y muestra el motivo", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = cuentaFalsa({ name: "Se movió", balance: "0.00", openingBalance: "0.00" });
  const s = await simular(page, {
    cuentas: [c],
    responder: (p, sim) => {
      if (p.accion !== "archive") return undefined;
      // Entró plata justo antes: la próxima lectura trae saldo.
      const actual = sim.cuentas[0];
      if (actual) sim.cuentas[0] = { ...actual, balance: "5000.00", version: 2 };
      return problema(409, "has_balance");
    },
  });
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("button", { name: "Archivar" }).click();
  await expect(
    page.getByText("Solo se archiva con saldo $ 0. Ajústala o transfiere primero."),
  ).toBeVisible();
  await expect(page.getByTestId("saldo-cuenta")).toHaveText(pesos("5.000"));
  await expect(page.getByRole("button", { name: "Archivar" })).toBeDisabled();
  expect(s.contar("POST", "archive")).toBe(1);
  await contexto.close();
});

test("26 (R) · 409 holder_inactive al desarchivar: «Su titular ya no está en el espacio…»", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = cuentaFalsa({ name: "Archivada vieja", balance: "0.00", archived: true });
  const s = await simular(page, {
    cuentas: [c],
    responder: (p) => (p.accion === "unarchive" ? problema(409, "holder_inactive") : undefined),
  });
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("button", { name: "Desarchivar" }).click();
  await expect(
    page.getByText("Su titular ya no está en el espacio, así que no se puede desarchivar."),
  ).toBeVisible();
  await expect(page.getByText("Archivada", { exact: true })).toBeVisible();
  expect(s.contar("POST", "unarchive")).toBe(1);
  await contexto.close();
});

test("27 (R) · 409 version_conflict al archivar: recarga E-19, avisa y no reenvía", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = cuentaFalsa({ name: "Cambiada", balance: "0.00", openingBalance: "0.00" });
  const s = await simular(page, {
    cuentas: [c],
    responder: (p, sim) => {
      if (p.accion !== "archive") return undefined;
      const actual = sim.cuentas[0];
      if (actual) sim.cuentas[0] = { ...actual, name: "Cambiada por Beto", version: 2 };
      return problema(409, "version_conflict");
    },
  });
  await abrir(page, `/cuentas/${c.id}`);
  const antes = s.contar("GET", undefined);
  await page.getByRole("button", { name: "Archivar" }).click();
  await expect(
    page.getByText("Alguien cambió esta cuenta. Revisa y vuelve a intentarlo."),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cambiada por Beto" })).toBeVisible();
  expect(s.contar("GET", undefined)).toBeGreaterThan(antes);
  expect(s.contar("POST", "archive")).toBe(1);
  await contexto.close();
});

test("28 · un id inexistente o de otro espacio: «Esta cuenta no existe.» y «Volver a Cuentas»", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const otra = await personaConEspacio(browser, "cta-otra", "Eva Otra");
  const ajena = await cuentaPorApi(otra.page, otra.spaceId, otra.profileId, { name: "De Eva" });
  await otra.contexto.close();

  const { contexto, page } = await comoAna(browser);
  for (const id of [randomUUID(), ajena.id]) {
    await abrir(page, `/cuentas/${id}`);
    await expect(page.getByText("Esta cuenta no existe.")).toBeVisible();
    await expect(page.getByText("De Eva")).toHaveCount(0);
  }
  await page.getByRole("link", { name: "Volver a Cuentas" }).click();
  await expect(page).toHaveURL(`${BASE}/cuentas`);
  await contexto.close();
});

// ───────── Editar y borrar ─────────
test("29 y 31 · Editar muestra nombre y tipo; titular, fecha y saldo inicial son texto fijo; guardar vuelve al detalle con lo nuevo", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, {
    name: nombre("Vieja"),
    openingBalance: "12000.00",
  });
  await abrir(page, `/cuentas/${c.id}/editar`);
  await expect(page.getByLabel("Nombre")).toHaveValue(c.name);
  await expect(page.getByLabel("Tipo")).toHaveValue("savings");
  for (const fijo of ["Titular", "Fecha de apertura", "Saldo inicial"]) {
    await expect(page.getByLabel(fijo)).toHaveCount(0); // no son campos
    await expect(page.getByText(fijo, { exact: true })).toBeVisible();
  }
  await expect(page.getByText("No se puede cambiar")).toHaveCount(3);
  await expect(page.getByText(pesos("12.000"))).toBeVisible();

  const nuevo = nombre("Nueva");
  await page.getByLabel("Nombre").fill(nuevo);
  await page.getByLabel("Tipo").selectOption("wallet");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page).toHaveURL(`${BASE}/cuentas/${c.id}`);
  await expect(page.getByRole("heading", { name: nuevo })).toBeVisible();
  await expect(page.getByTestId("subtitulo")).toContainText("Billetera");
  await contexto.close();
});

test("30 · sin cambios, «Guardar» no envía nada", async ({ browser }) => {
  const { contexto, page } = await comoAna(browser);
  const c = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId);
  const escrituras: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") escrituras.push(`${r.method()} ${r.url()}`);
  });
  await abrir(page, `/cuentas/${c.id}/editar`);
  await expect(page.getByLabel("Nombre")).toHaveValue(c.name);
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("No hay cambios para guardar.")).toBeVisible();
  expect(escrituras).toEqual([]);
  await contexto.close();
});

test("32 (R) · version_conflict: el formulario recarga los datos y avisa; resource_archived vuelve al detalle archivado", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = cuentaFalsa({ name: "Original", balance: "0.00", openingBalance: "0.00" });
  const s = await simular(page, {
    cuentas: [c],
    responder: (p, sim) => {
      const actual = sim.cuentas[0];
      if (p.metodo !== "PATCH" || !actual) return undefined;
      if (sim.contar("PATCH", undefined) === 1) {
        sim.cuentas[0] = { ...actual, name: "Original cambiada", version: 2 };
        return problema(409, "version_conflict");
      }
      sim.cuentas[0] = { ...actual, archived: true, version: 3 };
      return problema(409, "resource_archived");
    },
  });
  await abrir(page, `/cuentas/${c.id}/editar`);
  await page.getByLabel("Nombre").fill("Mi cambio");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(
    page.getByText("Alguien cambió esta cuenta. Revisa y vuelve a intentarlo."),
  ).toBeVisible();
  await expect(page.getByLabel("Nombre")).toHaveValue("Original cambiada");
  expect(s.contar("PATCH", undefined)).toBe(1);

  await page.getByLabel("Nombre").fill("Otro cambio");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page).toHaveURL(`${BASE}/cuentas/${c.id}`);
  await expect(page.getByText("Archivada", { exact: true })).toBeVisible();
  await contexto.close();
});

test("33 y 34 · «Borrar cuenta» abre un diálogo con el efecto; «Cancelar» no envía; «Borrar» lleva a /cuentas sin la cuenta", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const n = nombre("Para borrar");
  const c = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, {
    name: n,
    openingBalance: "500000.00",
  });
  const borrados: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/delete")) borrados.push(r.url());
  });
  await abrir(page, `/cuentas/${c.id}/editar`);
  await page.getByRole("button", { name: "Borrar cuenta" }).click();
  const dialogo = page.getByRole("alertdialog");
  await expect(dialogo.getByText(`¿Borrar «${n}»?`)).toBeVisible();
  await expect(
    dialogo.getByText("Su saldo inicial deja de contar: Por asignar baja $ 500.000."),
  ).toBeVisible();
  await expect(dialogo.getByText("No se puede deshacer.")).toBeVisible();
  await dialogo.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialogo).toHaveCount(0);
  expect(borrados).toEqual([]);
  await expect(page).toHaveURL(`${BASE}/cuentas/${c.id}/editar`);

  await page.getByRole("button", { name: "Borrar cuenta" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Borrar", exact: true }).click();
  await expect(page).toHaveURL(`${BASE}/cuentas`);
  await expect(page.getByTestId("saldo-total")).toBeVisible();
  await expect(page.getByTestId("fila-cuenta").filter({ hasText: n })).toHaveCount(0);
  expect(borrados).toHaveLength(1);
  await contexto.close();
});

test("35 · 409 has_movements (hay un gasto creado con E-29): «Tiene movimientos, también cuentan los anulados…»", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, {
    name: nombre("Con gasto"),
    openingBalance: "100000.00",
  });
  await gastoPorApi(page, COMUN.spaceId, c.id, "20000");
  await abrir(page, `/cuentas/${c.id}/editar`);
  await page.getByRole("button", { name: "Borrar cuenta" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Borrar", exact: true }).click();
  await expect(
    page.getByText(
      "Tiene movimientos, también cuentan los anulados. Archívala cuando su saldo sea $ 0.",
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(`${BASE}/cuentas/${c.id}/editar`);
  await contexto.close();
});

// ───────── C4 · ajustar al banco ─────────
test("36 y 38 · la hoja muestra el saldo de E-19; el cuerpo lleva expectedBalance = saldo mostrado; 201 cierra, muestra el saldo nuevo y «Saldo ajustado.»", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, {
    name: nombre("A ajustar"),
    openingBalance: "100000.00",
  });
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  const hoja = page.getByRole("dialog");
  await expect(hoja.getByText("Saldo en Moneo")).toBeVisible();
  await expect(hoja.getByTestId("saldo-visto")).toHaveText(pesos("100.000"));
  await expect(hoja.getByRole("radio", { name: "Tengo" })).toBeChecked();
  await hoja.getByLabel("Saldo en el banco").fill("130.000");
  await expect(
    hoja.getByText("Diferencia $ 30.000. Por asignar sube $ 30.000 y no toca ninguna categoría."),
  ).toBeVisible();
  const envio = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/balance-adjustments"),
  );
  await hoja.getByRole("button", { name: "Ajustar", exact: true }).click();
  const cuerpo = JSON.parse((await envio).postData() ?? "{}") as Record<string, string>;
  expect(cuerpo).toEqual({ targetBalance: "130000.00", expectedBalance: "100000.00" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("saldo-cuenta")).toHaveText(pesos("130.000"));
  await expect(page.getByText("Saldo ajustado.")).toBeVisible();
  await contexto.close();
});

test("36 · con saldo negativo la hoja arranca en «Debo» y manda el objetivo con signo", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, {
    name: nombre("Deuda"),
    type: "credit_card",
    openingBalance: "-50000.00",
  });
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  const hoja = page.getByRole("dialog");
  await expect(hoja.getByTestId("saldo-visto")).toHaveText("−$ 50.000");
  await expect(hoja.getByRole("radio", { name: "Debo" })).toBeChecked();
  await hoja.getByLabel("Saldo en el banco").fill("20.000");
  await expect(
    hoja.getByText("Diferencia $ 30.000. Por asignar sube $ 30.000 y no toca ninguna categoría."),
  ).toBeVisible();
  const envio = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/balance-adjustments"),
  );
  await hoja.getByRole("button", { name: "Ajustar", exact: true }).click();
  const cuerpo = JSON.parse((await envio).postData() ?? "{}") as Record<string, string>;
  expect(cuerpo).toEqual({ targetBalance: "-20000.00", expectedBalance: "-50000.00" });
  await expect(page.getByTestId("saldo-cuenta")).toHaveText("−$ 20.000");
  await contexto.close();
});

test("43 · con tipo credit_card se ve la nota de la tarjeta; con otro tipo, no", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const tarjeta = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, {
    name: nombre("Tarjeta"),
    type: "credit_card",
  });
  const ahorros = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, { name: nombre("Ahorros") });
  const nota = "Tarjeta: usa la deuda sin el capital de las compras diferidas.";
  await abrir(page, `/cuentas/${tarjeta.id}`);
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  await expect(page.getByRole("dialog").getByText(nota)).toBeVisible();
  await page.goBack();
  await abrir(page, `/cuentas/${ahorros.id}`);
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  await expect(page.getByRole("dialog").getByText("Saldo en Moneo")).toBeVisible();
  await expect(page.getByText(nota)).toHaveCount(0);
  await contexto.close();
});

test("44 · el atrás del navegador cierra la hoja y deja en la cuenta", async ({ browser }) => {
  const { contexto, page } = await comoAna(browser);
  const c = await cuentaPorApi(page, COMUN.spaceId, COMUN.anaId, { name: nombre("Atrás") });
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).toHaveURL(`${BASE}/cuentas/${c.id}?ajustar=1`);
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page).toHaveURL(`${BASE}/cuentas/${c.id}`);
  await expect(page.getByRole("heading", { name: c.name })).toBeVisible();
  // recargar con ?ajustar=1 abre la hoja pero nunca envía nada
  const escrituras: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") escrituras.push(r.url());
  });
  await abrir(page, `/cuentas/${c.id}?ajustar=1`);
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(escrituras).toEqual([]);
  await contexto.close();
});

test("39 (R) · 200 con diferencia 0: «Ya coincidía. No se creó ningún ajuste.»", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = cuentaFalsa();
  await simular(page, {
    cuentas: [c],
    responder: (p) =>
      p.accion === "balance-adjustments"
        ? { status: 200, cuerpo: { difference: "0.00", movement: null } }
        : undefined,
  });
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  await page.getByRole("dialog").getByLabel("Saldo en el banco").fill("60.000");
  await page.getByRole("dialog").getByRole("button", { name: "Ajustar", exact: true }).click();
  await expect(page.getByText("Ya coincidía. No se creó ningún ajuste.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await contexto.close();
});

test("40 (R) · balance_changed: recarga E-19, la hoja sigue abierta con el saldo nuevo y lo escrito, avisa y no reenvía", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = cuentaFalsa({ balance: "50000.00" });
  const s = await simular(page, {
    cuentas: [c],
    responder: (p, sim) => {
      if (p.accion !== "balance-adjustments") return undefined;
      const actual = sim.cuentas[0];
      if (actual) sim.cuentas[0] = { ...actual, balance: "70000.00", version: 2 };
      return problema(409, "balance_changed");
    },
  });
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  const hoja = page.getByRole("dialog");
  await hoja.getByLabel("Saldo en el banco").fill("90.000");
  await hoja.getByRole("button", { name: "Ajustar", exact: true }).click();
  await expect(
    hoja.getByText("El saldo cambió mientras ajustabas. Revisa y confirma otra vez."),
  ).toBeVisible();
  await expect(hoja.getByTestId("saldo-visto")).toHaveText(pesos("70.000"));
  await expect(hoja.getByLabel("Saldo en el banco")).toHaveValue("90.000");
  await expect(
    hoja.getByText("Diferencia $ 20.000. Por asignar sube $ 20.000 y no toca ninguna categoría."),
  ).toBeVisible();
  expect(s.contar("POST", "balance-adjustments")).toBe(1);
  expect(s.peticiones.find((p) => p.accion === "balance-adjustments")?.cuerpo).toEqual({
    targetBalance: "90000.00",
    expectedBalance: "50000.00",
  });
  // al confirmar otra vez, el saldo esperado es el que ahora muestra la hoja
  s.responder = (p) =>
    p.accion === "balance-adjustments"
      ? {
          status: 201,
          cuerpo: {
            difference: "20000.00",
            movement: {
              id: randomUUID(),
              kind: "balance_adjustment",
              direction: "inflow",
              amount: "20000.00",
              accountId: c.id,
              occurredOn: "2026-12-19",
            },
          },
        }
      : undefined;
  await hoja.getByRole("button", { name: "Ajustar", exact: true }).click();
  await expect
    .poll(() => s.peticiones.filter((p) => p.accion === "balance-adjustments")[1]?.cuerpo)
    .toEqual({ targetBalance: "90000.00", expectedBalance: "70000.00" });
  await contexto.close();
});

test("41 (R) · amount_out_of_range deja el error junto al campo; resource_archived cierra la hoja y recarga", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = cuentaFalsa();
  const s = await simular(page, {
    cuentas: [c],
    responder: (p, sim) => {
      if (p.accion !== "balance-adjustments") return undefined;
      if (sim.contar("POST", "balance-adjustments") === 1) {
        return problema(422, "amount_out_of_range", { field: "targetBalance" });
      }
      const actual = sim.cuentas[0];
      if (actual) sim.cuentas[0] = { ...actual, archived: true, balance: "0.00", version: 2 };
      return problema(409, "resource_archived");
    },
  });
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  const hoja = page.getByRole("dialog");
  await hoja.getByLabel("Saldo en el banco").fill("999.999.999");
  await hoja.getByRole("button", { name: "Ajustar", exact: true }).click();
  await expect(
    hoja.getByText("El monto está fuera del rango permitido. Revisa la cifra."),
  ).toBeVisible();
  await hoja.getByRole("button", { name: "Ajustar", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Archivada", { exact: true })).toBeVisible();
  expect(s.contar("POST", "balance-adjustments")).toBe(2);
  await contexto.close();
});

for (const [titulo, respuesta] of [
  ["sin respuesta", "abortar"],
  ["busy", problema(503, "busy")],
] as const) {
  test(`42 (R) · ${titulo}: no se reenvía, se recarga E-19 y aparece el texto dudoso`, async ({
    browser,
  }) => {
    const { contexto, page } = await comoAna(browser);
    const c = cuentaFalsa();
    const s = await simular(page, {
      cuentas: [c],
      responder: (p) => (p.accion === "balance-adjustments" ? respuesta : undefined),
    });
    await abrir(page, `/cuentas/${c.id}`);
    await page.getByRole("button", { name: "Ajustar al banco" }).click();
    const hoja = page.getByRole("dialog");
    await hoja.getByLabel("Saldo en el banco").fill("80.000");
    const antes = s.contar("GET", undefined);
    await hoja.getByRole("button", { name: "Ajustar", exact: true }).click();
    await expect(
      page.getByText(
        titulo === "busy"
          ? "El servidor está ocupado y no sabemos si se guardó. Revisa antes de repetir."
          : "No sabemos si se guardó. Revisa antes de repetir.",
      ),
    ).toBeVisible();
    await expect.poll(() => s.contar("GET", undefined)).toBeGreaterThan(antes);
    expect(s.contar("POST", "balance-adjustments")).toBe(1);
    await contexto.close();
  });
}

test("38 (R) · con la petición en vuelo la hoja no se cierra (Esc, fuera ni «Cancelar»); al llegar la respuesta se cierra", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = cuentaFalsa();
  let soltar: () => void = () => undefined;
  const compuerta = new Promise<void>((r) => (soltar = r));
  await simular(page, {
    cuentas: [c],
    responder: (p) =>
      p.accion === "balance-adjustments"
        ? { status: 200, cuerpo: { difference: "0.00", movement: null } }
        : undefined,
  });
  await page.route(
    `**/api/v1/spaces/${COMUN.spaceId}/accounts/${c.id}/balance-adjustments`,
    async (route) => {
      await compuerta;
      await route.fallback();
    },
  );
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("button", { name: "Ajustar al banco" }).click();
  const hoja = page.getByRole("dialog");
  await hoja.getByLabel("Saldo en el banco").fill("60.000");
  await hoja.getByRole("button", { name: "Ajustar", exact: true }).click();
  await expect(hoja.getByRole("button", { name: "Cancelar" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await expect(hoja).toBeVisible();
  soltar();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Ya coincidía. No se creó ningún ajuste.")).toBeVisible();
  await contexto.close();
});

test("28 (R) · un 404 en la recarga gana a los datos viejos; un fallo transitorio no tapa la cuenta", async ({
  browser,
}) => {
  const { contexto, page } = await comoAna(browser);
  const c = cuentaFalsa({ name: "Se va", balance: "0.00", openingBalance: "0.00" });
  const s = await simular(page, {
    cuentas: [c],
    responder: (p) => (p.accion === "archive" ? problema(409, "version_conflict") : undefined),
    leer: (p, sim) => {
      if (p.accion !== undefined) return undefined;
      const n = sim.contar("GET", undefined);
      if (n === 2) return problema(503, "busy");
      if (n >= 3) return problema(404, "not_found");
      return undefined;
    },
  });
  await abrir(page, `/cuentas/${c.id}`);
  await page.getByRole("button", { name: "Archivar" }).click(); // dispara la recarga n.º 2: 503
  await expect.poll(() => s.contar("GET", undefined)).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole("heading", { name: "Se va" })).toBeVisible();
  await page.reload(); // n.º 3: 404
  await expect(page.getByText("Esta cuenta no existe.")).toBeVisible();
  await contexto.close();
});

// ───────── Transversal ─────────
test("46 · sin scroll horizontal en 390 y 1280 px en /cuentas, /cuentas/nueva y /cuentas/[id] con la hoja abierta", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const larga = "Abcdefghij".repeat(6); // 60 letras sin espacios
  const prep = await comoAna(browser);
  const c = await cuentaPorApi(prep.page, COMUN.spaceId, COMUN.anaId, {
    name: larga,
    openingBalance: "999999999.99",
  });
  await prep.contexto.close();
  // 360 px lo cubre el caso 50 de `textos-largos.spec.ts` (con datos largos).
  for (const ancho of [390, 1280]) {
    const { contexto, page } = await comoAna(browser, { width: ancho, height: 800 });
    for (const ruta of ["/cuentas", "/cuentas/nueva", `/cuentas/${c.id}`]) {
      await abrir(page, ruta);
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.getByTestId("esqueleto-cuentas")).toHaveCount(0);
      await expect(page.getByRole("main").getByText(/Cargando…/)).toHaveCount(0);
      expect(await sinScrollHorizontal(page), `${ruta} a ${ancho}`).toBe(true);
    }
    await abrir(page, `/cuentas/${c.id}`);
    await page.getByRole("button", { name: "Ajustar al banco" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await sinScrollHorizontal(page), `hoja a ${ancho}`).toBe(true);
    await contexto.close();
  }
});
