/**
 * F6-02b · Ayudantes de E2E con personas reales (registro por Mailpit) y la API por `page.request`.
 *
 * Cada persona se registra por el correo (como `espacio.spec.ts`); el espacio, las cuentas y las invitaciones se arman
 * por la API, nunca por SQL. Las personas creadas se anotan para quitar su permiso al terminar (`quitarPersonas`).
 * El pool `dueno` NO se cierra aquí.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { permitir, quitarPermiso } from "../auth-local/_comun";
import { abrir, BASE, enlaceDelCorreo, reiniciarContadorIp } from "./_ayudantes";

const clave = `frase de prueba ${randomBytes(6).toString("hex")}`;

export type Persona = {
  correo: string;
  nombre: string;
  estado?: Awaited<ReturnType<BrowserContext["storageState"]>>;
};
const creadas: Persona[] = [];

export type CuentaApi = {
  id: string;
  name: string;
  type: string;
  holder: { kind: "member"; profileId: string; displayName: string } | { kind: "shared" };
  openedOn: string;
  openingBalance: string;
  balance: string;
  archived: boolean;
  version: number;
};

/** Registro por el correo; deja la sesión en `estado`. La persona queda permitida hasta `quitarPersonas`. */
export async function persona(browser: Browser, prefijo: string, nombre: string): Promise<Persona> {
  const p: Persona = { correo: `${prefijo}-${randomUUID()}@moneo.test`, nombre };
  creadas.push(p);
  await permitir(p.correo);
  const contexto = await browser.newContext({ baseURL: BASE });
  const page = await contexto.newPage();
  await reiniciarContadorIp();
  await abrir(page, "/registro");
  await page.getByLabel("Correo").fill(p.correo);
  await page.getByRole("button", { name: "Enviar enlace" }).click();
  await expect(page.getByRole("heading", { name: "Revisa tu correo" })).toBeVisible();
  const enlace = await enlaceDelCorreo(p.correo, "Confirma tu correo", "/confirmar");
  await page.goto(enlace);
  await page.getByLabel("Nombre").fill(nombre);
  await page.getByLabel("Contraseña", { exact: true }).fill(clave);
  await page.getByRole("button", { name: "Crear mi cuenta" }).click();
  await expect(page).toHaveURL(/\/(empezar|plan)$/);
  p.estado = await contexto.storageState();
  await contexto.close();
  return p;
}

export async function quitarPersonas(): Promise<void> {
  for (const p of creadas) await quitarPermiso(p.correo);
}

export async function conSesion(
  browser: Browser,
  p: Persona,
  tamano = { width: 390, height: 844 },
) {
  const contexto = await browser.newContext({
    baseURL: BASE,
    storageState: p.estado,
    viewport: tamano,
  });
  return { contexto, page: await contexto.newPage() };
}

const ORIGEN = { Origin: BASE };

/** Crea el espacio (E-11) y devuelve su id. */
export async function espacioPorApi(page: Page, nombre = "Casa"): Promise<string> {
  const r = await page.request.post("/api/v1/spaces", {
    headers: ORIGEN,
    data: { name: nombre, seedCategories: [] },
  });
  expect(r.status()).toBe(201);
  return ((await r.json()) as { spaceId: string }).spaceId;
}

/** Persona nueva con un espacio propio. */
export async function personaConEspacio(browser: Browser, prefijo: string, nombre: string) {
  const p = await persona(browser, prefijo, nombre);
  const s = await conSesion(browser, p);
  await s.page.goto("/plan");
  const spaceId = await espacioPorApi(s.page);
  const profileId = await perfilId(s.page);
  return { persona: p, ...s, spaceId, profileId };
}

export async function perfilId(page: Page): Promise<string> {
  const r = await page.request.get("/api/v1/me");
  expect(r.status()).toBe(200);
  return ((await r.json()) as { profile: { id: string } }).profile.id;
}

/** La dueña invita (E-14) y la otra persona acepta por la pantalla `/invitacion`. Devuelve su sesión ya con espacio. */
export async function sumarColaborador(
  browser: Browser,
  duena: Page,
  spaceId: string,
  colaborador: Persona,
) {
  const e14 = await duena.request.post(`/api/v1/spaces/${spaceId}/invitations`, {
    headers: ORIGEN,
    data: {},
  });
  expect(e14.status()).toBe(201);
  const { token } = (await e14.json()) as { token: string };
  const s = await conSesion(browser, colaborador);
  await s.page.goto(`${BASE}/invitacion#t=${token}`);
  await s.page.getByRole("button", { name: "Aceptar" }).click();
  await expect(s.page).toHaveURL(`${BASE}/plan`);
  return s;
}

/** La fecha de hoy en Bogotá (AAAA-MM-DD). */
export const hoyBogota = () => new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10);

/** Crea una cuenta por la API (E-20). Por defecto: de ahorros, de `profileId`, con saldo 0. */
export async function cuentaPorApi(
  page: Page,
  spaceId: string,
  profileId: string,
  parcial: {
    name?: string;
    type?: string;
    holder?: { kind: "member"; profileId: string } | { kind: "shared" };
    openingBalance?: string;
    /** Por defecto, hoy: con «Ayer» E-29 daría 422 `date_out_of_range`. */
    openedOn?: string;
  } = {},
): Promise<CuentaApi> {
  const r = await page.request.post(`/api/v1/spaces/${spaceId}/accounts`, {
    headers: ORIGEN,
    data: {
      name: parcial.name ?? `Cuenta ${randomBytes(3).toString("hex")}`,
      type: parcial.type ?? "savings",
      holder: parcial.holder ?? { kind: "member", profileId },
      openedOn: parcial.openedOn ?? hoyBogota(),
      openingBalance: parcial.openingBalance ?? "0.00",
    },
  });
  expect(r.status()).toBe(201);
  return (await r.json()) as CuentaApi;
}

/** Archiva por la API (E-22) con la versión vigente. */
export async function archivarPorApi(page: Page, spaceId: string, cuenta: CuentaApi) {
  const r = await page.request.post(`/api/v1/spaces/${spaceId}/accounts/${cuenta.id}/archive`, {
    headers: ORIGEN,
    data: { version: cuenta.version },
  });
  expect(r.status()).toBe(200);
  return (await r.json()) as CuentaApi;
}

/** Un gasto de `monto` (E-29) en `cuenta`, con una categoría creada para eso (E-33). */
export async function gastoPorApi(page: Page, spaceId: string, cuentaId: string, monto: string) {
  const c = await page.request.post(`/api/v1/spaces/${spaceId}/categories`, {
    headers: ORIGEN,
    data: { name: `Comida ${randomBytes(3).toString("hex")}`, group: "needs" },
  });
  expect(c.status()).toBe(201);
  const { id: categoryId } = (await c.json()) as { id: string };
  const g = await page.request.post(`/api/v1/spaces/${spaceId}/movements`, {
    headers: { ...ORIGEN, "Idempotency-Key": randomUUID() },
    data: {
      kind: "expense",
      amount: monto,
      accountId: cuentaId,
      categoryId,
      occurredOn: hoyBogota(),
    },
  });
  expect(g.status()).toBe(201);
}

export const sinScrollHorizontal = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

// ───────── Categorías (F6-02c) ─────────
export type SubcategoriaApi = { id: string; name: string; archived: boolean; version: number };
export type CategoriaApi = {
  id: string;
  name: string;
  group: "needs" | "wants" | "savings" | "investment";
  archived: boolean;
  version: number;
  subcategories: SubcategoriaApi[];
};

/** Crea el espacio (E-11) con algunas claves de la semilla (`[]` si no se pasa ninguna) y devuelve su id. */
export async function espacioConSemilla(
  page: Page,
  semilla: string[],
  nombre = "Casa",
): Promise<string> {
  const r = await page.request.post("/api/v1/spaces", {
    headers: ORIGEN,
    data: { name: nombre, seedCategories: semilla },
  });
  expect(r.status()).toBe(201);
  return ((await r.json()) as { spaceId: string }).spaceId;
}

/** Crea una categoría (E-33). Por defecto, del grupo «needs». */
export async function categoriaPorApi(
  page: Page,
  spaceId: string,
  name: string,
  group: CategoriaApi["group"] = "needs",
): Promise<CategoriaApi> {
  const r = await page.request.post(`/api/v1/spaces/${spaceId}/categories`, {
    headers: ORIGEN,
    data: { name, group },
  });
  expect(r.status()).toBe(201);
  return (await r.json()) as CategoriaApi;
}

/** Crea una subcategoría (E-37). */
export async function subcategoriaPorApi(
  page: Page,
  spaceId: string,
  categoriaId: string,
  name: string,
): Promise<SubcategoriaApi> {
  const r = await page.request.post(
    `/api/v1/spaces/${spaceId}/categories/${categoriaId}/subcategories`,
    { headers: ORIGEN, data: { name } },
  );
  expect(r.status()).toBe(201);
  return (await r.json()) as SubcategoriaApi;
}

/** Archiva una categoría por la API (E-35) con la versión que se le pasa. */
export async function archivarCategoriaPorApi(
  page: Page,
  spaceId: string,
  categoria: { id: string; version: number },
): Promise<CategoriaApi> {
  const r = await page.request.post(
    `/api/v1/spaces/${spaceId}/categories/${categoria.id}/archive`,
    { headers: ORIGEN, data: { version: categoria.version } },
  );
  expect(r.status()).toBe(200);
  return (await r.json()) as CategoriaApi;
}

/** Archiva una subcategoría por la API (E-39). */
export async function archivarSubcategoriaPorApi(
  page: Page,
  spaceId: string,
  sub: { id: string; version: number },
): Promise<SubcategoriaApi> {
  const r = await page.request.post(`/api/v1/spaces/${spaceId}/subcategories/${sub.id}/archive`, {
    headers: ORIGEN,
    data: { version: sub.version },
  });
  expect(r.status()).toBe(200);
  return (await r.json()) as SubcategoriaApi;
}

/** Renombra una categoría por la API (E-34): otra persona la cambió mientras esta pantalla estaba abierta. */
export async function renombrarCategoriaPorApi(
  page: Page,
  spaceId: string,
  categoria: { id: string; version: number },
  name: string,
): Promise<CategoriaApi> {
  const r = await page.request.patch(`/api/v1/spaces/${spaceId}/categories/${categoria.id}`, {
    headers: ORIGEN,
    data: { name, version: categoria.version },
  });
  expect(r.status()).toBe(200);
  return (await r.json()) as CategoriaApi;
}

/** La lista de E-32 tal como la ve el servidor. */
export async function categoriasPorApi(page: Page, spaceId: string): Promise<CategoriaApi[]> {
  const r = await page.request.get(`/api/v1/spaces/${spaceId}/categories`);
  expect(r.status()).toBe(200);
  return ((await r.json()) as { categories: CategoriaApi[] }).categories;
}

// ───────── Movimientos (F6-03a) ─────────
/** Entra por la pantalla con la clave con la que se registró. No espera a dónde llega. */
export async function entrarPorPantalla(page: Page, p: Persona): Promise<void> {
  await page.getByLabel("Correo").fill(p.correo);
  await page.getByLabel("Contraseña", { exact: true }).fill(clave);
  await page.getByRole("button", { name: "Entrar" }).click();
}

export type MovimientoApi = { id: string; version: number };
/** Registra un movimiento (E-29) con una clave nueva. */
export async function movimientoPorApi(
  page: Page,
  spaceId: string,
  cuerpo: Record<string, unknown>,
): Promise<MovimientoApi> {
  const r = await page.request.post(`/api/v1/spaces/${spaceId}/movements`, {
    headers: { ...ORIGEN, "Idempotency-Key": randomUUID() },
    data: { occurredOn: hoyBogota(), ...cuerpo },
  });
  expect(r.status()).toBe(201);
  return ((await r.json()) as { movement: MovimientoApi }).movement;
}

/** Anula un movimiento (E-31). */
export async function anularPorApi(page: Page, spaceId: string, m: MovimientoApi): Promise<void> {
  const r = await page.request.post(`/api/v1/spaces/${spaceId}/movements/${m.id}/void`, {
    headers: ORIGEN,
    data: { version: m.version },
  });
  expect(r.status()).toBe(200);
}

/** El saldo de una cuenta (E-19), como lo da el servidor. */
export async function saldoPorApi(page: Page, spaceId: string, cuentaId: string): Promise<string> {
  const r = await page.request.get(`/api/v1/spaces/${spaceId}/accounts/${cuentaId}`);
  expect(r.status()).toBe(200);
  return ((await r.json()) as CuentaApi).balance;
}
