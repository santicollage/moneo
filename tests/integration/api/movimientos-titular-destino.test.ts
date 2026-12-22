/**
 * F6-03b · `toHolder` (EN-39): el titular de la cuenta DESTINO de una transferencia, en E-26, E-27, E-29, E-30 y E-31,
 * por su route.ts de verdad contra Postgres real como `moneo_app`. Casos 1 a 5 de `Claude outputs/F6-03b/casos.md`,
 * aprobados por el autor el 2026-12-22. Todo se arma por la API.
 *
 * Reloj de la app fijado en 2026-11-20 (Bogotá). La sesión es un doble (`fijarVerificador`); la membresía y la base son
 * reales.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador } from "@/server/shared/auth/sesion";
import { fijarReloj } from "@/server/shared/reloj";
import { buildWorld, clientePrueba, URL_APP, type Mundo } from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");
const CABECERA = ["Idempotency", "Key"].join("-");
const AHORA_APP = new Date("2026-11-20T17:00:00.000Z");
const HOY = "2026-11-20";

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  movimientos: { GET: Ruta; POST: Ruta };
  movimiento: { GET: Ruta; PATCH: Ruta };
  anular: { POST: Ruta };
  ajustar: { POST: Ruta };
};
let R: Rutas;
let p: PrismaClient;
let m: Mundo;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", URL_APP);
  vi.stubEnv("APP_ORIGIN", ORIGEN);
  vi.stubEnv("RATE_LIMIT_HASH_KEY", LLAVE);
  vi.stubEnv("SUPABASE_URL", "http://supa.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", CLAVE_PUBLICA);
  const base = "@/app/api/v1/spaces/[spaceId]";
  R = {
    movimientos: await import(`${base}/movements/route`),
    movimiento: await import(`${base}/movements/[movementId]/route`),
    anular: await import(`${base}/movements/[movementId]/void/route`),
    ajustar: await import(`${base}/accounts/[accountId]/balance-adjustments/route`),
  };
  p = clientePrueba();
}, 60_000);
beforeEach(async () => {
  fijarReloj(() => AHORA_APP);
  m = await buildWorld(p);
  fijarVerificador(() => Promise.resolve(m.ana.sesion));
});
afterEach(() => {
  fijarReloj(undefined);
});
afterAll(async () => {
  fijarVerificador(undefined);
  vi.unstubAllEnvs();
  await p.$disconnect();
});

// ───────────────────────────── ayudantes ─────────────────────────────

type Titular = { kind: string; profileId?: string; displayName?: string };
type Mov = {
  id: string;
  kind: string;
  account: { id: string; name: string };
  toAccount?: { id: string; name: string };
  holder: Titular;
  toHolder?: Titular;
  version: number;
};

/** Llama a la ruta con la sesión de Ana, exige el estado y devuelve el cuerpo. */
async function pedir<T>(
  handler: Ruta,
  metodo: "GET" | "POST" | "PATCH",
  ruta: string,
  params: Record<string, string>,
  estado: number,
  datos?: unknown,
): Promise<T> {
  const res = await handler(
    new Request(`${ORIGEN}/api/v1/spaces/${m.X}/${ruta}`, {
      method: metodo,
      headers:
        metodo === "GET"
          ? {}
          : { origin: ORIGEN, "content-type": "application/json", [CABECERA]: randomUUID() },
      body: datos === undefined ? undefined : JSON.stringify(datos),
    }),
    { params: Promise.resolve({ spaceId: m.X, ...params }) },
  );
  expect(res.status).toBe(estado);
  return (await res.json()) as T;
}
/** E-29. */
const crear = async (datos: Record<string, unknown>) =>
  (
    await pedir<{ movement: Mov }>(R.movimientos.POST, "POST", "movements", {}, 201, {
      amount: "300.00",
      occurredOn: HOY,
      ...datos,
    })
  ).movement;
const transferir = (fromAccountId: string, toAccountId: string) =>
  crear({ kind: "transfer", fromAccountId, toAccountId });
/** E-27. */
const leer = (id: string) =>
  pedir<Mov>(R.movimiento.GET, "GET", `movements/${id}`, { movementId: id }, 200);
/** E-26: todos los del espacio, por id. */
const listar = async () => {
  const { items } = await pedir<{ items: Mov[] }>(R.movimientos.GET, "GET", "movements", {}, 200);
  return new Map(items.map((i) => [i.id, i]));
};
/** E-30. */
const editar = async (id: string, datos: Record<string, unknown>) =>
  (
    await pedir<{ movement: Mov }>(
      R.movimiento.PATCH,
      "PATCH",
      `movements/${id}`,
      { movementId: id },
      200,
      datos,
    )
  ).movement;

/** E-31. */
const anular = (id: string, version: number) =>
  pedir<{ movement: Mov & { voided: boolean } }>(
    R.anular.POST,
    "POST",
    `movements/${id}/void`,
    { movementId: id },
    200,
    { version },
  );

const deAna = () => ({ kind: "member", profileId: m.ana.id, displayName: "Ana" });
const deBeto = () => ({ kind: "member", profileId: m.beto.id, displayName: "Beto" });
const COMPARTIDA = { kind: "shared" };

// ───────────────────────────── casos ─────────────────────────────

describe("F6-03b toHolder: el titular de la cuenta destino (EN-39)", () => {
  it("EN-39 [c1]: E-29, una transferencia de Ana a Beto → holder Ana y toHolder Beto; toAccount no cambia de forma", async () => {
    const t = await transferir(m.cuentas.nequiAna, m.cuentas.bancoBeto);
    expect(t.holder).toEqual(deAna());
    expect(t.toHolder).toEqual(deBeto());
    expect(t.toAccount).toEqual({ id: m.cuentas.bancoBeto, name: "Bancolombia Beto" });
  });

  it("EN-39 [c2]: hacia la compartida → toHolder compartida; desde la compartida hacia Ana → holder compartida y toHolder Ana", async () => {
    const hacia = await transferir(m.cuentas.nequiAna, m.cuentas.conjunta);
    expect(hacia.holder).toEqual(deAna());
    expect(hacia.toHolder).toEqual(COMPARTIDA);
    const desde = await transferir(m.cuentas.conjunta, m.cuentas.nequiAna);
    expect(desde.holder).toEqual(COMPARTIDA);
    expect(desde.toHolder).toEqual(deAna());
  });

  it("EN-39 [c3]: E-26 y E-27 devuelven el mismo toHolder que E-29", async () => {
    const creados = [
      await transferir(m.cuentas.nequiAna, m.cuentas.bancoBeto),
      await transferir(m.cuentas.bancoBeto, m.cuentas.nequiAna),
      await transferir(m.cuentas.nequiAna, m.cuentas.conjunta),
    ];
    expect(creados.map((t) => t.toHolder)).toEqual([deBeto(), deAna(), COMPARTIDA]);
    const lista = await listar();
    for (const t of creados) {
      expect((await leer(t.id)).toHolder).toEqual(t.toHolder);
      expect(lista.get(t.id)?.toHolder).toEqual(t.toHolder);
    }
  });

  it("EN-39 [c4]: E-30 con un toAccountId de otro titular trae el toHolder nuevo, y E-31 lo conserva", async () => {
    const t = await transferir(m.cuentas.nequiAna, m.cuentas.conjunta);
    expect(t.toHolder).toEqual(COMPARTIDA);
    const editado = await editar(t.id, { version: 1, toAccountId: m.cuentas.bancoBeto });
    expect(editado.holder).toEqual(deAna());
    expect(editado.toHolder).toEqual(deBeto());
    const { movement: anulado } = await anular(t.id, editado.version);
    expect(anulado.voided).toBe(true);
    expect(anulado.toHolder).toEqual(deBeto());
  });

  it("EN-39 [c5]: gasto, ingreso, reembolso y ajuste no llevan la clave toHolder en ninguna ruta", async () => {
    const accountId = m.cuentas.nequiAna;
    const categoryId = m.categorias.mercado;
    const creados = [
      await crear({ kind: "expense", accountId, categoryId }),
      await crear({ kind: "income", accountId }),
      await crear({ kind: "refund", accountId, categoryId }),
    ];
    // El saldo quedó en 300: el ajuste (E-25) lo lleva a 500.
    const { movement: ajuste } = await pedir<{ movement: { id: string } }>(
      R.ajustar.POST,
      "POST",
      `accounts/${accountId}/balance-adjustments`,
      { accountId },
      201,
      { targetBalance: "500.00", expectedBalance: "300.00" },
    );
    const editado = await editar(creados[0]!.id, { version: 1, amount: "10.00" });
    const { movement: anulado } = await anular(creados[1]!.id, 1);
    for (const r of [...creados, ajuste, editado, anulado]) {
      expect(r).not.toHaveProperty("toHolder");
    }

    const lista = await listar();
    expect([...lista.values()].map((i) => i.kind).sort()).toEqual([
      "balance_adjustment",
      "expense",
      "income",
      "refund",
    ]);
    for (const [id, item] of lista) {
      expect(item, item.kind).not.toHaveProperty("toHolder");
      expect(await leer(id), item.kind).not.toHaveProperty("toHolder");
    }
  });
});
