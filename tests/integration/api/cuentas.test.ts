/**
 * F5-02 · E-18 a E-25 (cuentas y saldos) por su route.ts de verdad (manejar + withPolicy + servicio +
 * repositorio + locks) contra Postgres real como `moneo_app`. Casos aprobados por el autor el
 * 2026-12-01 (`Claude outputs/F5-02/casos.md`); el título de cada prueba empieza por su origen
 * (RN-12, EN-7, M-20…) y lleva el número de caso: `[c23]`. Los casos U y P (dominio puro) viven en
 * `src/domain/cuentas`; el D (diferencial SQL ↔ dominio), en `saldos-diferencial.test.ts`.
 *
 * D1: E-29 llega en F5-04. Los ingresos, gastos, reembolsos y transferencias se insertan por SQL como
 * `moneo_app` (`movimiento()` de `_mundo.ts`); el único movimiento que crea la API es el ajuste (E-25).
 * D2: `MONEO_INVARIANTE_TX=1` está encendida para todo este proyecto (`vitest.config.mts`): cada
 * escritura de estas pruebas pasa por la comprobación CT-08 antes del commit.
 * La sesión es un doble (`fijarVerificador`); la membresía, el bloqueo y los índices son reales.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador, type Sesion } from "@/server/shared/auth/sesion";
import { withSpaceLock, withSpaceRead } from "@/server/shared/db/locks";
import { ErrorInvarianteSaldos, sumasDelInvariante } from "@/server/shared/db/invariante";
import { manejar } from "@/server/shared/http/manejar";
import { crearLogger } from "@/server/shared/log";
import { ErrorApi } from "@/server/shared/http/errores";
import { CUERPO_404 } from "@/server/shared/http/problem";
import { fijarReloj } from "@/server/shared/reloj";
import { agregados, saldoDeCuenta } from "@/domain/cuentas";
import { RUTAS, SUJETOS, type Sujeto } from "@/contracts/shared/routes";
import {
  buildWorld,
  clientePrueba,
  fijarSaldo,
  movimiento,
  nuevaPersona,
  URL_APP,
  type Mundo,
  type Persona,
} from "./_mundo";

const ORIGEN = "http://localhost:3000";
// En constantes: un texto entre comillas tras `KEY` lo marca gitleaks (regla 2 de F4-04c).
const LLAVE = "llave-de-prueba-de-32-caracteres-o-mas";
const CLAVE_PUBLICA = ["sb", "publishable", "MARCADOR"].join("_");

type Args = { params?: Promise<Record<string, string>> };
type Ruta = (peticion: Request, args?: Args) => Promise<Response>;
type Rutas = {
  lista: { GET: Ruta; POST: Ruta; maxDuration: number };
  una: { GET: Ruta; PATCH: Ruta; maxDuration: number };
  archivar: { POST: Ruta; maxDuration: number };
  desarchivar: { POST: Ruta; maxDuration: number };
  borrar: { POST: Ruta; maxDuration: number };
  ajustar: { POST: Ruta; maxDuration: number };
};
let R: Rutas;
let p: PrismaClient;

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", URL_APP);
  vi.stubEnv("APP_ORIGIN", ORIGEN);
  vi.stubEnv("RATE_LIMIT_HASH_KEY", LLAVE);
  vi.stubEnv("SUPABASE_URL", "http://supa.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", CLAVE_PUBLICA);
  const base = "@/app/api/v1/spaces/[spaceId]/accounts";
  R = {
    lista: await import(`${base}/route`),
    una: await import(`${base}/[accountId]/route`),
    archivar: await import(`${base}/[accountId]/archive/route`),
    desarchivar: await import(`${base}/[accountId]/unarchive/route`),
    borrar: await import(`${base}/[accountId]/delete/route`),
    ajustar: await import(`${base}/[accountId]/balance-adjustments/route`),
  };
  p = clientePrueba();
}, 60_000);
afterEach(() => {
  fijarReloj(undefined);
});
afterAll(async () => {
  fijarVerificador(undefined);
  vi.unstubAllEnvs();
  await p.$disconnect();
});

// ───────────────────────────── ayudantes ─────────────────────────────

type Quien = Sesion | null;
const como = (s: Quien) => fijarVerificador(() => Promise.resolve(s));

type CuentaJ = {
  id: string;
  name: string;
  type: string;
  holder: { kind: string; profileId?: string; displayName?: string };
  openedOn: string;
  openingBalance: string;
  balance: string;
  archived: boolean;
  version: number;
};
type ListaJ = {
  totals: {
    total: string;
    byHolder: { holder: { kind: string; displayName?: string }; balance: string }[];
  };
  accounts: CuentaJ[];
};
type AjusteJ = {
  difference: string;
  movement: null | {
    id: string;
    kind: string;
    direction: string;
    amount: string;
    accountId: string;
    occurredOn: string;
  };
};
type ProblemaJ = { code: string; status: number; field?: string; errors?: { field: string }[] };
const cuerpo = async <T>(res: Response) => (await res.json()) as T;

function llamar(
  s: Quien,
  handler: Ruta,
  metodo: "GET" | "POST" | "PATCH",
  ruta: string,
  params: Record<string, string>,
  datos?: unknown,
) {
  como(s);
  return handler(
    new Request(`${ORIGEN}${ruta}`, {
      method: metodo,
      headers: metodo === "GET" ? {} : { origin: ORIGEN, "content-type": "application/json" },
      body: datos === undefined ? undefined : JSON.stringify(datos),
    }),
    { params: Promise.resolve(params) },
  );
}

/** La URL de E-25 sale del registro, no se arma a mano. */
const rutaAjuste = (spaceId: string, accountId: string) =>
  RUTAS["E-25"].path.replace(":spaceId", spaceId).replace(":accountId", accountId);

const base = (spaceId: string) => `/api/v1/spaces/${spaceId}/accounts`;
const listar = (s: Quien, X: string) => llamar(s, R.lista.GET, "GET", base(X), { spaceId: X });
const crear = (s: Quien, X: string, d: unknown) =>
  llamar(s, R.lista.POST, "POST", base(X), { spaceId: X }, d);
const leer = (s: Quien, X: string, id: string) =>
  llamar(s, R.una.GET, "GET", `${base(X)}/${id}`, { spaceId: X, accountId: id });
const editar = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(s, R.una.PATCH, "PATCH", `${base(X)}/${id}`, { spaceId: X, accountId: id }, d);
const archivar = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(s, R.archivar.POST, "POST", `${base(X)}/${id}/archive`, { spaceId: X, accountId: id }, d);
const desarchivar = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(
    s,
    R.desarchivar.POST,
    "POST",
    `${base(X)}/${id}/unarchive`,
    { spaceId: X, accountId: id },
    d,
  );
const borrar = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(s, R.borrar.POST, "POST", `${base(X)}/${id}/delete`, { spaceId: X, accountId: id }, d);
const ajustar = (s: Quien, X: string, id: string, d: unknown) =>
  llamar(s, R.ajustar.POST, "POST", rutaAjuste(X, id), { spaceId: X, accountId: id }, d);

const centavos = (pesos: number) => BigInt(Math.round(pesos * 100));
const hoyReal = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date());

const nueva = (o: Partial<Record<string, unknown>> = {}) => ({
  name: "Nu",
  type: "wallet",
  holder: { kind: "shared" },
  openedOn: hoyReal(),
  openingBalance: "800.00",
  ...o,
});

/** Todo lo que una escritura podría tocar en el espacio, para comprobar «no cambió nada». */
async function huella(spaceId: string): Promise<string> {
  const cuentas = await p.account.findMany({ where: { spaceId }, orderBy: { id: "asc" } });
  const movimientos = await p.movement.count({ where: { spaceId } });
  const auditoria = await p.auditEvent.count({ where: { spaceId } });
  return JSON.stringify({ cuentas, movimientos, auditoria }, (_k, v: unknown) =>
    typeof v === "bigint" ? v.toString() : v,
  );
}

/** E y Σ ingresos, calculados por SQL directo (para RN-06, RN-12 y RN-23). */
async function entrada(spaceId: string): Promise<{ E: bigint; ingresos: bigint }> {
  const apertura = await p.account.aggregate({
    where: { spaceId, deletedAt: null },
    _sum: { openingBalanceCents: true },
  });
  const suma = async (where: object) =>
    (
      await p.movement.aggregate({
        where: { spaceId, voidedAt: null, ...where },
        _sum: { amountCents: true },
      })
    )._sum.amountCents ?? 0n;
  const ingresos = await suma({ kind: "income" });
  const entra = await suma({ kind: "balance_adjustment", direction: "inflow" });
  const sale = await suma({ kind: "balance_adjustment", direction: "outflow" });
  return { E: (apertura._sum.openingBalanceCents ?? 0n) + ingresos + entra - sale, ingresos };
}

const ajustesDe = (accountId: string) =>
  p.movement.findMany({ where: { accountId, kind: "balance_adjustment" } });

let m: Mundo;

// ───────────────────────────── 1. saldos (E-18, E-19) ─────────────────────────────

describe("F5-02 saldos · E-18 y E-19", () => {
  it("RN-02 [c1] + P-3 [c8]: Nequi Ana 500, Bancolombia Beto 300 y Tarjeta Beto −200 → total 600, Ana 500, Beto 100, compartida 0, y total = Σ byHolder", async () => {
    m = await buildWorld(p);
    const c = m.cuentas;
    await fijarSaldo(p, m.X, m.ana, c.nequiAna, centavos(500));
    await fijarSaldo(p, m.X, m.beto, c.bancoBeto, centavos(300));
    await fijarSaldo(p, m.X, m.beto, c.tarjetaBeto, centavos(-200));
    const res = await listar(m.ana.sesion, m.X);
    expect(res.status).toBe(200);
    const j = await cuerpo<ListaJ>(res);
    expect(j.totals.total).toBe("600.00");
    expect(j.totals.byHolder.map((h) => [h.holder.kind, h.holder.displayName, h.balance])).toEqual([
      ["member", "Ana", "500.00"],
      ["member", "Beto", "100.00"],
      ["shared", undefined, "0.00"],
    ]);
    const suma = j.totals.byHolder.reduce((s, h) => s + BigInt(h.balance.replace(".", "")), 0n);
    expect(suma).toBe(BigInt(j.totals.total.replace(".", "")));
    const saldos = Object.fromEntries(j.accounts.map((a) => [a.name, a.balance]));
    expect(saldos).toEqual({
      "Nequi Ana": "500.00",
      "Bancolombia Beto": "300.00",
      "Tarjeta Beto": "-200.00",
      Conjunta: "0.00",
    });
  });

  it("RN-02 límite [c2]: 500 y un gasto de 700 en la misma cuenta → −200, sin error", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(500));
    await movimiento(p, m.X, m.ana, {
      kind: "expense",
      cuenta: m.cuentas.nequiAna,
      monto: centavos(700),
    });
    const res = await leer(m.ana.sesion, m.X, m.cuentas.nequiAna);
    expect(res.status).toBe(200);
    expect((await cuerpo<CuentaJ>(res)).balance).toBe("-200.00");
  });

  it("RN-10 / M-20 [c3]: transferencia de 300 de Nequi Ana a Bancolombia Beto → el total no cambia, Ana baja 300 y Beto sube 300", async () => {
    m = await buildWorld(p);
    const c = m.cuentas;
    await fijarSaldo(p, m.X, m.ana, c.nequiAna, centavos(500));
    await fijarSaldo(p, m.X, m.beto, c.bancoBeto, centavos(300));
    const antes = await cuerpo<ListaJ>(await listar(m.ana.sesion, m.X));
    await movimiento(p, m.X, m.ana, {
      kind: "transfer",
      cuenta: c.nequiAna,
      contra: c.bancoBeto,
      monto: centavos(300),
    });
    const despues = await cuerpo<ListaJ>(await listar(m.ana.sesion, m.X));
    expect(despues.totals.total).toBe(antes.totals.total);
    expect(despues.totals.byHolder.map((h) => h.balance)).toEqual(["200.00", "600.00", "0.00"]);
  });

  it("RN-10 / M-20 [c3]: una cuenta que SOLO recibió la transferencia vale su saldo inicial + 300 (la pata destino cuenta)", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(500));
    const res = await crear(
      m.beto.sesion,
      m.X,
      nueva({ name: "Destino", openingBalance: "100.00" }),
    );
    const destino = await cuerpo<CuentaJ>(res);
    await movimiento(p, m.X, m.ana, {
      kind: "transfer",
      cuenta: m.cuentas.nequiAna,
      contra: destino.id,
      monto: centavos(300),
    });
    expect((await cuerpo<CuentaJ>(await leer(m.ana.sesion, m.X, destino.id))).balance).toBe(
      "400.00",
    );
  });

  it("ADR-006 [c5]: un gasto anulado y una transferencia anulada no cuentan en ninguna cuenta", async () => {
    m = await buildWorld(p);
    const c = m.cuentas;
    await fijarSaldo(p, m.X, m.ana, c.nequiAna, centavos(500));
    await fijarSaldo(p, m.X, m.beto, c.bancoBeto, centavos(300));
    await movimiento(p, m.X, m.ana, {
      kind: "expense",
      cuenta: c.nequiAna,
      monto: centavos(100),
      anulado: true,
    });
    await movimiento(p, m.X, m.ana, {
      kind: "transfer",
      cuenta: c.nequiAna,
      contra: c.bancoBeto,
      monto: centavos(300),
      anulado: true,
    });
    const j = await cuerpo<ListaJ>(await listar(m.ana.sesion, m.X));
    const saldos = Object.fromEntries(j.accounts.map((a) => [a.name, a.balance]));
    expect(saldos["Nequi Ana"]).toBe("500.00");
    expect(saldos["Bancolombia Beto"]).toBe("300.00");
  });

  it("E-18 [c6]: trae activas y archivadas (marcadas), no las borradas; los totales solo suman las activas", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const nuevaA = async (nombre: string) =>
      cuerpo<CuentaJ>(await crear(ana, m.X, nueva({ name: nombre, openingBalance: "0" })));
    const archivada = await nuevaA("Archivada");
    const borrada = await nuevaA("Borrada");
    expect((await archivar(ana, m.X, archivada.id, { version: 1 })).status).toBe(200);
    expect((await borrar(ana, m.X, borrada.id, { version: 1 })).status).toBe(204);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(50));
    const j = await cuerpo<ListaJ>(await listar(ana, m.X));
    const porNombre = Object.fromEntries(j.accounts.map((a) => [a.name, a.archived]));
    expect(porNombre).toEqual({
      "Nequi Ana": false,
      "Bancolombia Beto": false,
      "Tarjeta Beto": false,
      Conjunta: false,
      Archivada: true,
    });
    expect(j.totals.total).toBe("50.00");
  });

  it("[decide 7 = A] E-18 [c7]: byHolder trae un elemento por miembro activo y «compartida» al final, aunque valgan 0", async () => {
    m = await buildWorld(p);
    // Z solo tiene a Eva: sin cuentas, `byHolder` = Eva y la compartida, ambas en 0.
    const z = await cuerpo<ListaJ>(await listar(m.eva.sesion, m.Z));
    expect(z.totals.total).toBe("0.00");
    expect(z.totals.byHolder.map((h) => [h.holder.kind, h.holder.displayName, h.balance])).toEqual([
      ["member", "Eva", "0.00"],
      ["shared", undefined, "0.00"],
    ]);
    // X tiene dos miembros: Ana, Beto y la compartida (orden por nombre, compartida al final).
    const x = await cuerpo<ListaJ>(await listar(m.ana.sesion, m.X));
    expect(x.totals.byHolder.map((h) => h.holder.displayName ?? "compartida")).toEqual([
      "Ana",
      "Beto",
      "compartida",
    ]);
  });
});

// ───────────────────────────── 2. crear cuenta (E-20) ─────────────────────────────

describe("F5-02 crear cuenta · E-20", () => {
  it("UC-09 [c10]: Ana crea «Nu» (wallet, titular Ana, apertura hoy, 800) → 201 con balance = openingBalance, version 1, archived false y 1 audit_event", async () => {
    m = await buildWorld(p);
    const hoy = hoyReal();
    const res = await crear(
      m.ana.sesion,
      m.X,
      nueva({ holder: { kind: "member", profileId: m.ana.id }, openedOn: hoy }),
    );
    expect(res.status).toBe(201);
    const j = await cuerpo<CuentaJ>(res);
    expect(j).toMatchObject({
      name: "Nu",
      type: "wallet",
      holder: { kind: "member", profileId: m.ana.id, displayName: "Ana" },
      openedOn: hoy,
      openingBalance: "800.00",
      balance: "800.00",
      archived: false,
      version: 1,
    });
    const fila = await p.account.findUniqueOrThrow({ where: { id: j.id } });
    expect([fila.spaceId, fila.createdById, fila.updatedById]).toEqual([m.X, m.ana.id, m.ana.id]);
    const eventos = await p.auditEvent.findMany({ where: { spaceId: m.X, entityId: j.id } });
    expect(eventos.map((e) => [e.entity, e.action, e.actorId])).toEqual([
      ["account", "create", m.ana.id],
    ]);
  });

  it("RN-06 [c11]: la apertura de 800 sube E en 800 y no cambia los ingresos; una tarjeta con −200 baja E en 200", async () => {
    m = await buildWorld(p);
    const antes = await entrada(m.X);
    await crear(m.ana.sesion, m.X, nueva({ openingBalance: "800.00" }));
    const medio = await entrada(m.X);
    expect(medio.E - antes.E).toBe(centavos(800));
    expect(medio.ingresos).toBe(antes.ingresos);
    await crear(
      m.ana.sesion,
      m.X,
      nueva({ name: "Tarjeta", type: "credit_card", openingBalance: "-200.00" }),
    );
    const despues = await entrada(m.X);
    expect(despues.E - medio.E).toBe(centavos(-200));
    expect(despues.ingresos).toBe(antes.ingresos);
  });

  it("RN-06 fechas [c12] [decide]: mañana según el reloj de la app → 422 date_out_of_range (field openedOn); hoy → 201; antes de 2000-01-01 → 422; 2000-01-01 → 201", async () => {
    m = await buildWorld(p);
    // Reloj fijo en el pasado: si el servicio usara la fecha real, «mañana» (2026-11-16) sería válido.
    fijarReloj(() => new Date("2026-11-15T17:00:00.000Z"));
    const antes = await p.account.count({ where: { spaceId: m.X } });
    const manana = await crear(m.ana.sesion, m.X, nueva({ openedOn: "2026-11-16" }));
    expect(manana.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(manana)).toMatchObject({
      code: "date_out_of_range",
      field: "openedOn",
    });
    const antiguo = await crear(m.ana.sesion, m.X, nueva({ openedOn: "1999-12-31" }));
    expect(antiguo.status).toBe(422);
    expect((await cuerpo<ProblemaJ>(antiguo)).field).toBe("openedOn");
    expect(await p.account.count({ where: { spaceId: m.X } })).toBe(antes);
    expect((await crear(m.ana.sesion, m.X, nueva({ openedOn: "2026-11-15" }))).status).toBe(201);
    expect(
      (await crear(m.ana.sesion, m.X, nueva({ name: "Vieja", openedOn: "2000-01-01" }))).status,
    ).toBe(201);
  });

  it("RN-06 fechas [c12]: «hoy» es el día de Bogotá, no el de UTC (a las 22:00 en Bogotá ya es el día siguiente en UTC)", async () => {
    m = await buildWorld(p);
    fijarReloj(() => new Date("2026-11-16T03:00:00.000Z")); // 2026-11-15 22:00 en Bogotá
    expect((await crear(m.ana.sesion, m.X, nueva({ openedOn: "2026-11-16" }))).status).toBe(422);
    expect((await crear(m.ana.sesion, m.X, nueva({ openedOn: "2026-11-15" }))).status).toBe(201);
  });

  it("A-10 [c13]: titular de otro espacio, UUID inventado o membresía terminada → el mismo 422 invalid_reference (holder.profileId); no se escribe nada; un miembro activo sí", async () => {
    m = await buildWorld(p);
    const ex = await nuevaPersona(p, "Ex");
    // Estado que v1 no produce (salir es v1.1): membresía terminada insertada a mano.
    await p.membership.create({
      data: {
        spaceId: m.X,
        profileId: ex.id,
        role: "collaborator",
        createdAt: new Date(Date.now() - 86_400_000),
        endedAt: new Date(Date.now() - 3_600_000),
      },
    });
    const antes = await huella(m.X);
    const respuestas = [];
    for (const profileId of [m.carla.id, randomUUID(), ex.id]) {
      const res = await crear(m.ana.sesion, m.X, nueva({ holder: { kind: "member", profileId } }));
      respuestas.push([res.status, await cuerpo<ProblemaJ>(res)] as const);
    }
    for (const [estado, j] of respuestas) {
      expect(estado).toBe(422);
      expect(j).toMatchObject({ code: "invalid_reference", field: "holder.profileId" });
    }
    expect(await huella(m.X)).toBe(antes);
    const ok = await crear(
      m.ana.sesion,
      m.X,
      nueva({ holder: { kind: "member", profileId: m.beto.id } }),
    );
    expect(ok.status).toBe(201);
  });

  it.each([
    ["nombre vacío", { name: "" }],
    ["nombre de solo espacios", { name: "   " }],
    ["nombre de 61 caracteres", { name: "a".repeat(61) }],
    ["nombre con carácter de control", { name: "Nu\u0000" }],
    ["tipo desconocido", { type: "bitcoin" }],
    ["saldo inicial -0", { openingBalance: "-0" }],
    ["saldo inicial con un decimal", { openingBalance: "1.5" }],
    ["saldo inicial sobre el máximo de A-1", { openingBalance: "1000000000.00" }],
    ["saldo inicial como número JSON", { openingBalance: 800 }],
    ["campo extra balance", { balance: "800.00" }],
    ["campo extra spaceId", { spaceId: randomUUID() }],
    ["campo extra version", { version: 1 }],
    ["compartida con profileId", { holder: { kind: "shared", profileId: randomUUID() } }],
    ["titular miembro sin profileId", { holder: { kind: "member" } }],
    ["fecha inexistente", { openedOn: "2026-02-30" }],
  ])("Validación [c14]: %s → 400 invalid_request y no se crea nada", async (_, cambio) => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const res = await crear(m.ana.sesion, m.X, nueva(cambio));
    expect(res.status).toBe(400);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("invalid_request");
    expect(await huella(m.X)).toBe(antes);
  });

  it("Validación [c14]: sin cuerpo → 400", async () => {
    m = await buildWorld(p);
    const res = await crear(m.ana.sesion, m.X, undefined);
    expect(res.status).toBe(400);
  });

  it("[decide 14] [c14]: el nombre se recorta antes de validar y se guarda sin espacios; 60 caracteres con espacios a los lados valen", async () => {
    m = await buildWorld(p);
    const a = await cuerpo<CuentaJ>(await crear(m.ana.sesion, m.X, nueva({ name: "  Nu  " })));
    expect(a.name).toBe("Nu");
    expect((await p.account.findUniqueOrThrow({ where: { id: a.id } })).name).toBe("Nu");
    const largo = "b".repeat(60);
    const b = await crear(m.ana.sesion, m.X, nueva({ name: ` ${largo} ` }));
    expect(b.status).toBe(201);
    expect((await cuerpo<CuentaJ>(b)).name).toBe(largo);
  });
});

// ───────────────────────────── 3. editar, archivar, desarchivar, borrar ─────────────────────────────

describe("F5-02 editar, archivar, desarchivar, borrar · E-21 a E-24", () => {
  it("UC-10 [c15]: Ana cambia nombre y tipo de Conjunta con su version → 200 con version + 1, updated_by de Ana y el antes/después en audit_event", async () => {
    m = await buildWorld(p);
    const res = await editar(m.ana.sesion, m.X, m.cuentas.conjunta, {
      name: "  Casa  ",
      type: "savings",
      version: 1,
    });
    expect(res.status).toBe(200);
    expect(await cuerpo<CuentaJ>(res)).toMatchObject({ name: "Casa", type: "savings", version: 2 });
    const fila = await p.account.findUniqueOrThrow({ where: { id: m.cuentas.conjunta } });
    expect([fila.updatedById, fila.version]).toEqual([m.ana.id, 2]);
    const evento = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entityId: m.cuentas.conjunta, action: "update" },
    });
    expect(evento.actorId).toBe(m.ana.id);
    expect(evento.changes).toMatchObject({
      name: ["Conjunta", "Casa"],
      type: ["checking", "savings"],
    });
  });

  it.each([
    ["holder", { holder: { kind: "shared" } }],
    ["openedOn", { openedOn: "2026-01-01" }],
    ["openingBalance", { openingBalance: "5.00" }],
    ["balance", { balance: "5.00" }],
  ])("M-6 [c16]: un PATCH con %s → 400 y no cambia nada", async (_, extra) => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const res = await editar(m.ana.sesion, m.X, m.cuentas.conjunta, {
      name: "Otro",
      version: 1,
      ...extra,
    });
    expect(res.status).toBe(400);
    expect(await huella(m.X)).toBe(antes);
  });

  it("M-6 [c16]: un PATCH solo con la version, sin name ni type → 400 y no cambia nada", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    expect((await editar(m.ana.sesion, m.X, m.cuentas.conjunta, { version: 1 })).status).toBe(400);
    expect(await huella(m.X)).toBe(antes);
  });

  it("A-3 / CT-05 [c17]: con una version vieja, E-21, E-22, E-23 y E-24 responden 409 version_conflict y no cambian nada", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const id = m.cuentas.conjunta;
    // Beto la renombra (v2) y luego la archiva (v3): Ana sigue con la version 1.
    expect((await editar(m.beto.sesion, m.X, id, { name: "Nueva", version: 1 })).status).toBe(200);
    for (const pedir of [
      () => editar(ana, m.X, id, { name: "Pisada", version: 1 }),
      () => archivar(ana, m.X, id, { version: 1 }),
      () => desarchivar(ana, m.X, id, { version: 1 }),
      () => borrar(ana, m.X, id, { version: 1 }),
    ]) {
      const antes = await huella(m.X);
      const res = await pedir();
      expect(res.status).toBe(409);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("version_conflict");
      expect(await huella(m.X)).toBe(antes);
    }
    // Control: con la version vigente sí pasa.
    expect((await archivar(ana, m.X, id, { version: 2 })).status).toBe(200);
  });

  it("RN-21 [c18] [decide]: editar el nombre de una cuenta archivada → 409 resource_archived; después de desarchivarla sí se puede", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.conjunta;
    expect((await archivar(m.ana.sesion, m.X, id, { version: 1 })).status).toBe(200);
    const antes = await huella(m.X);
    const res = await editar(m.ana.sesion, m.X, id, { name: "Nuevo", version: 2 });
    expect(res.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("resource_archived");
    expect(await huella(m.X)).toBe(antes);
    expect((await desarchivar(m.ana.sesion, m.X, id, { version: 2 })).status).toBe(200);
    const ok = await editar(m.ana.sesion, m.X, id, { name: "Nuevo", version: 3 });
    expect(ok.status).toBe(200);
    expect((await cuerpo<CuentaJ>(ok)).name).toBe("Nuevo");
  });

  it("RN-13 [c19]: con saldo +1 centavo o −1 centavo no se archiva (409 has_balance); con saldo 0 sí y sigue en 0", async () => {
    m = await buildWorld(p);
    const c = m.cuentas;
    await fijarSaldo(p, m.X, m.ana, c.nequiAna, 1n);
    await fijarSaldo(p, m.X, m.beto, c.tarjetaBeto, -1n);
    for (const id of [c.nequiAna, c.tarjetaBeto]) {
      const antes = await huella(m.X);
      const res = await archivar(m.ana.sesion, m.X, id, { version: 1 });
      expect(res.status).toBe(409);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("has_balance");
      expect(await huella(m.X)).toBe(antes);
    }
    const ok = await archivar(m.ana.sesion, m.X, c.conjunta, { version: 1 });
    expect(ok.status).toBe(200);
    expect(await cuerpo<CuentaJ>(ok)).toMatchObject({
      archived: true,
      balance: "0.00",
      version: 2,
    });
    const evento = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entityId: c.conjunta, action: "archive" },
    });
    expect(evento.changes).toMatchObject({ archived: [false, true] });
  });

  it("RN-13 [c20]: desarchivar devuelve la cuenta activa con saldo 0; si el titular ya no es miembro → 409 holder_inactive y sigue archivada; la compartida siempre se puede", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    expect((await archivar(ana, m.X, m.cuentas.bancoBeto, { version: 1 })).status).toBe(200);
    const ok = await desarchivar(ana, m.X, m.cuentas.bancoBeto, { version: 2 });
    expect(ok.status).toBe(200);
    expect(await cuerpo<CuentaJ>(ok)).toMatchObject({
      archived: false,
      balance: "0.00",
      version: 3,
    });

    // Titular con la membresía terminada (estado que v1 no produce): cuenta archivada de Ex.
    const ex = await nuevaPersona(p, "Ex");
    await p.membership.create({
      data: {
        spaceId: m.X,
        profileId: ex.id,
        role: "collaborator",
        createdAt: new Date(Date.now() - 86_400_000),
        endedAt: new Date(Date.now() - 3_600_000),
      },
    });
    const { id: deEx } = await p.account.create({
      data: {
        spaceId: m.X,
        name: "De Ex",
        type: "cash",
        holderKind: "member",
        holderProfileId: ex.id,
        openedOn: new Date("2026-01-01T00:00:00.000Z"),
        openingBalanceCents: 0n,
        createdById: m.ana.id,
        updatedById: m.ana.id,
        archivedAt: new Date(),
      },
      select: { id: true },
    });
    const antes = await huella(m.X);
    const res = await desarchivar(ana, m.X, deEx, { version: 1 });
    expect(res.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("holder_inactive");
    expect(await huella(m.X)).toBe(antes);
    expect((await p.account.findUniqueOrThrow({ where: { id: deEx } })).archivedAt).not.toBeNull();

    expect((await archivar(ana, m.X, m.cuentas.conjunta, { version: 1 })).status).toBe(200);
    expect((await desarchivar(ana, m.X, m.cuentas.conjunta, { version: 2 })).status).toBe(200);
  });

  it("RN-23 [c21]: una cuenta sin ningún movimiento se borra (204): desaparece de E-18, E-19 da el 404 canónico y su saldo inicial sale de E (que puede quedar negativo)", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const tarjeta = await cuerpo<CuentaJ>(
      await crear(
        ana,
        m.X,
        nueva({ name: "Tarjeta nueva", type: "credit_card", openingBalance: "-200.00" }),
      ),
    );
    const grande = await cuerpo<CuentaJ>(
      await crear(ana, m.X, nueva({ name: "Grande", openingBalance: "500.00" })),
    );
    expect((await entrada(m.X)).E).toBe(centavos(300));
    const res = await borrar(ana, m.X, grande.id, { version: 1 });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect((await entrada(m.X)).E).toBe(centavos(-200));
    const lista = await cuerpo<ListaJ>(await listar(ana, m.X));
    expect(lista.accounts.map((a) => a.id)).not.toContain(grande.id);
    expect(lista.accounts.map((a) => a.id)).toContain(tarjeta.id);
    const leida = await leer(ana, m.X, grande.id);
    expect(leida.status).toBe(404);
    expect(await leida.text()).toBe(CUERPO_404);
    const evento = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entityId: grande.id, action: "delete" },
    });
    expect(evento.actorId).toBe(m.ana.id);
  });

  it("RN-23 [c21]: una cuenta archivada y sin movimientos también se borra (el CHECK de exclusión exige limpiar archived_at)", async () => {
    m = await buildWorld(p);
    expect((await archivar(m.ana.sesion, m.X, m.cuentas.conjunta, { version: 1 })).status).toBe(
      200,
    );
    expect((await borrar(m.ana.sesion, m.X, m.cuentas.conjunta, { version: 2 })).status).toBe(204);
    const fila = await p.account.findUniqueOrThrow({ where: { id: m.cuentas.conjunta } });
    expect([fila.deletedAt === null, fila.archivedAt === null]).toEqual([false, true]);
  });

  it("CT-07 [c34]: borrar una cuenta archivada deja en audit_event deleted: [false, true] Y archived: [true, false] (el borrado limpia archived_at y la historia lo dice)", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.conjunta;
    expect((await archivar(m.ana.sesion, m.X, id, { version: 1 })).status).toBe(200);
    expect((await borrar(m.ana.sesion, m.X, id, { version: 2 })).status).toBe(204);
    const evento = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entityId: id, action: "delete" },
    });
    expect(evento.changes).toMatchObject({ deleted: [false, true], archived: [true, false] });
    // Una cuenta activa que se borra NO inventa un cambio de archived.
    const activa = m.cuentas.cajaCarla;
    expect((await borrar(m.carla.sesion, m.Y, activa, { version: 1 })).status).toBe(204);
    const sin = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.Y, entityId: activa, action: "delete" },
    });
    expect(sin.changes).toMatchObject({ deleted: [false, true] });
    expect(sin.changes).not.toHaveProperty("archived");
  });

  it.each([
    ["(a) un gasto", "gasto"],
    ["(b) SOLO un movimiento anulado", "anulado"],
    ["(c) SOLO una transferencia recibida (es el counter_account_id)", "recibida"],
    ["(d) SOLO un ajuste", "ajuste"],
  ] as const)(
    "RN-23 / M-20 [c21]: %s → 409 has_movements y la cuenta sigue ahí",
    async (_, variante) => {
      m = await buildWorld(p);
      const c = m.cuentas;
      let objetivo = c.nequiAna;
      if (variante === "gasto") {
        await movimiento(p, m.X, m.ana, { kind: "expense", cuenta: objetivo, monto: 100n });
      } else if (variante === "anulado") {
        await movimiento(p, m.X, m.ana, {
          kind: "income",
          cuenta: objetivo,
          monto: 100n,
          anulado: true,
        });
      } else if (variante === "recibida") {
        objetivo = c.conjunta;
        // El origen tiene saldo; el destino no tiene NINGÚN movimiento con account_id = destino.
        await fijarSaldo(p, m.X, m.ana, c.nequiAna, 1000n);
        await movimiento(p, m.X, m.ana, {
          kind: "transfer",
          cuenta: c.nequiAna,
          contra: objetivo,
          monto: 300n,
        });
      } else {
        await movimiento(p, m.X, m.ana, {
          kind: "balance_adjustment",
          cuenta: objetivo,
          monto: 100n,
        });
      }
      const antes = await huella(m.X);
      const res = await borrar(m.ana.sesion, m.X, objetivo, { version: 1 });
      expect(res.status).toBe(409);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("has_movements");
      expect(await huella(m.X)).toBe(antes);
      expect((await p.account.findUniqueOrThrow({ where: { id: objetivo } })).deletedAt).toBeNull();
    },
  );

  it("RN-23 [c22]: archivar o borrar una cuenta ya borrada → el 404 canónico", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const id = m.cuentas.conjunta;
    expect((await borrar(ana, m.X, id, { version: 1 })).status).toBe(204);
    for (const res of [
      await borrar(ana, m.X, id, { version: 2 }),
      await archivar(ana, m.X, id, { version: 2 }),
      await desarchivar(ana, m.X, id, { version: 2 }),
      await editar(ana, m.X, id, { name: "Otra", version: 2 }),
      await ajustar(ana, m.X, id, { targetBalance: "1.00", expectedBalance: "0.00" }),
    ]) {
      expect(res.status).toBe(404);
      expect(await res.text()).toBe(CUERPO_404);
    }
  });
});

// ───────────────────────────── 4. ajuste de saldo (E-25) ─────────────────────────────

describe("F5-02 ajuste de saldo · E-25", () => {
  it("RN-12 [c23]: saldo 480, objetivo 500 esperado 480 → 201 con difference 20.00 y un inflow de 20; la cuenta queda en 500 y E sube 20 (los ingresos no cambian)", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.nequiAna;
    await fijarSaldo(p, m.X, m.ana, id, centavos(480));
    const antes = await entrada(m.X);
    const res = await ajustar(m.ana.sesion, m.X, id, {
      targetBalance: "500.00",
      expectedBalance: "480.00",
    });
    expect(res.status).toBe(201);
    const j = await cuerpo<AjusteJ>(res);
    expect(j.difference).toBe("20.00");
    expect(j.movement).toMatchObject({
      kind: "balance_adjustment",
      direction: "inflow",
      amount: "20.00",
      accountId: id,
    });
    expect((await cuerpo<CuentaJ>(await leer(m.ana.sesion, m.X, id))).balance).toBe("500.00");
    const despues = await entrada(m.X);
    expect(despues.E - antes.E).toBe(centavos(20));
    expect(despues.ingresos).toBe(antes.ingresos);
    const [ajuste] = await ajustesDe(id);
    expect([ajuste?.direction, ajuste?.amountCents, ajuste?.createdById, ajuste?.voidedAt]).toEqual(
      ["inflow", centavos(20), m.ana.id, null],
    );
    const evento = await p.auditEvent.findFirstOrThrow({
      where: { spaceId: m.X, entity: "movement", entityId: j.movement!.id },
    });
    expect(evento.changes).toMatchObject({ accountBalanceCents: ["48000", "50000"] });
  });

  it("RN-12 [c24]: 480 → 450 → 201 con difference −30.00 y un outflow de 30; la cuenta queda en 450 y E baja 30", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.nequiAna;
    await fijarSaldo(p, m.X, m.ana, id, centavos(480));
    const antes = await entrada(m.X);
    const res = await ajustar(m.ana.sesion, m.X, id, {
      targetBalance: "450.00",
      expectedBalance: "480.00",
    });
    expect(res.status).toBe(201);
    const j = await cuerpo<AjusteJ>(res);
    expect(j.difference).toBe("-30.00");
    expect(j.movement).toMatchObject({ direction: "outflow", amount: "30.00" });
    expect((await cuerpo<CuentaJ>(await leer(m.ana.sesion, m.X, id))).balance).toBe("450.00");
    expect((await entrada(m.X)).E - antes.E).toBe(centavos(-30));
  });

  it("RN-12 [g3]: ajustar 1 centavo: 480,00 → 480,01 → 201 con difference 0.01 y la cuenta queda en 480,01; y de vuelta → 201 con difference −0.01 y queda en 480,00", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.nequiAna;
    await fijarSaldo(p, m.X, m.ana, id, centavos(480));
    const sube = await ajustar(m.ana.sesion, m.X, id, {
      targetBalance: "480.01",
      expectedBalance: "480.00",
    });
    expect(sube.status).toBe(201);
    const js = await cuerpo<AjusteJ>(sube);
    expect(js.difference).toBe("0.01");
    expect(js.movement).toMatchObject({ direction: "inflow", amount: "0.01" });
    expect((await cuerpo<CuentaJ>(await leer(m.ana.sesion, m.X, id))).balance).toBe("480.01");
    const baja = await ajustar(m.ana.sesion, m.X, id, {
      targetBalance: "480.00",
      expectedBalance: "480.01",
    });
    expect(baja.status).toBe(201);
    const jb = await cuerpo<AjusteJ>(baja);
    expect(jb.difference).toBe("-0.01");
    expect(jb.movement).toMatchObject({ direction: "outflow", amount: "0.01" });
    expect((await cuerpo<CuentaJ>(await leer(m.ana.sesion, m.X, id))).balance).toBe("480.00");
  });

  it("EN-7 reintento [c25]: repetir el caso 23 → 200 con difference 0.00 y movement null, y sigue habiendo UN solo ajuste; con el saldo ya igual al objetivo también, aunque expectedBalance sea otro", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.nequiAna;
    await fijarSaldo(p, m.X, m.ana, id, centavos(480));
    const pedido = { targetBalance: "500.00", expectedBalance: "480.00" };
    expect((await ajustar(m.ana.sesion, m.X, id, pedido)).status).toBe(201);
    const otra = await ajustar(m.ana.sesion, m.X, id, pedido);
    expect(otra.status).toBe(200);
    expect(await cuerpo<AjusteJ>(otra)).toEqual({ difference: "0.00", movement: null });
    const distinto = await ajustar(m.ana.sesion, m.X, id, {
      targetBalance: "500.00",
      expectedBalance: "1.00",
    });
    expect(distinto.status).toBe(200);
    expect(await cuerpo<AjusteJ>(distinto)).toEqual({ difference: "0.00", movement: null });
    expect(await ajustesDe(id)).toHaveLength(1);
  });

  it("EN-7 [c26]: Moneo dice 480, la pantalla mostró 470, el objetivo es 500 → 409 balance_changed y no se crea nada", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.nequiAna;
    await fijarSaldo(p, m.X, m.ana, id, centavos(480));
    const antes = await huella(m.X);
    const res = await ajustar(m.ana.sesion, m.X, id, {
      targetBalance: "500.00",
      expectedBalance: "470.00",
    });
    expect(res.status).toBe(409);
    expect((await cuerpo<ProblemaJ>(res)).code).toBe("balance_changed");
    expect(await huella(m.X)).toBe(antes);
  });

  it("UC-16 A2 [c27]: ajustar una cuenta archivada → 409 resource_archived, aunque la diferencia sea 0", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.conjunta;
    expect((await archivar(m.ana.sesion, m.X, id, { version: 1 })).status).toBe(200);
    const antes = await huella(m.X);
    for (const cuerpoPedido of [
      { targetBalance: "0.00", expectedBalance: "0.00" },
      { targetBalance: "0", expectedBalance: "7.00" },
      { targetBalance: "100.00", expectedBalance: "0.00" },
    ]) {
      const res = await ajustar(m.ana.sesion, m.X, id, cuerpoPedido);
      expect(res.status).toBe(409);
      expect((await cuerpo<ProblemaJ>(res)).code).toBe("resource_archived");
    }
    expect(await huella(m.X)).toBe(antes);
  });

  it("[decide 28] [c28]: el ajuste se registra con la fecha de HOY según el reloj de la app, en Bogotá (a las 22:00 de Bogotá es el día anterior al de UTC)", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.nequiAna;
    fijarReloj(() => new Date("2026-11-16T03:00:00.000Z")); // 2026-11-15 22:00 en Bogotá
    const res = await ajustar(m.ana.sesion, m.X, id, {
      targetBalance: "10.00",
      expectedBalance: "0.00",
    });
    expect(res.status).toBe(201);
    expect((await cuerpo<AjusteJ>(res)).movement?.occurredOn).toBe("2026-11-15");
    const [ajuste] = await ajustesDe(id);
    expect(ajuste?.occurredOn.toISOString().slice(0, 10)).toBe("2026-11-15");
    // Y la API no deja elegir la fecha en v1: un campo `occurredOn` es 400.
    const extra = await ajustar(m.ana.sesion, m.X, id, {
      targetBalance: "20.00",
      expectedBalance: "10.00",
      occurredOn: "2026-01-01",
    });
    expect(extra.status).toBe(400);
  });

  it("A-1 [c29] [decide]: saldo −900.000.000 y objetivo +900.000.000 → 422 amount_out_of_range con field targetBalance, sin llegar a la base; un objetivo sobre el máximo → 400", async () => {
    m = await buildWorld(p);
    const hondo = await cuerpo<CuentaJ>(
      await crear(m.ana.sesion, m.X, nueva({ name: "Hondo", openingBalance: "-900000000.00" })),
    );
    const antes = await huella(m.X);
    const res = await ajustar(m.ana.sesion, m.X, hondo.id, {
      targetBalance: "900000000.00",
      expectedBalance: "-900000000.00",
    });
    expect(res.status).toBe(422);
    expect(await cuerpo<ProblemaJ>(res)).toMatchObject({
      code: "amount_out_of_range",
      field: "targetBalance",
    });
    expect(await huella(m.X)).toBe(antes);
    const sobre = await ajustar(m.ana.sesion, m.X, hondo.id, {
      targetBalance: "1000000000.00",
      expectedBalance: "-900000000.00",
    });
    expect(sobre.status).toBe(400);
  });

  it("A-1 [c29]: una diferencia EXACTAMENTE en el máximo (999.999.999,99) sí se crea; un centavo más → 422", async () => {
    m = await buildWorld(p);
    const f = await cuerpo<CuentaJ>(
      await crear(m.ana.sesion, m.X, nueva({ name: "Borde", openingBalance: "-500000000.00" })),
    );
    const sobre = await ajustar(m.ana.sesion, m.X, f.id, {
      targetBalance: "500000000.00",
      expectedBalance: "-500000000.00",
    });
    expect(sobre.status).toBe(422);
    const justo = await ajustar(m.ana.sesion, m.X, f.id, {
      targetBalance: "499999999.99",
      expectedBalance: "-500000000.00",
    });
    expect(justo.status).toBe(201);
    expect((await cuerpo<AjusteJ>(justo)).difference).toBe("999999999.99");
  });
});

// ───────────────────────────── 5. concurrencia y el invariante ─────────────────────────────

/** Espera hasta que `cond` sea verdadera (sin sleeps fijos). */
async function hasta(cond: () => Promise<boolean>, plazoMs: number): Promise<void> {
  const fin = Date.now() + plazoMs;
  while (!(await cond())) {
    if (Date.now() > fin) throw new Error("la condición no se cumplió a tiempo");
    await new Promise((r) => setTimeout(r, 25));
  }
}

/**
 * Sesiones esperando, directa o en cadena, el bloqueo que retiene la conexión `pid`. En cadena porque
 * con tres sesiones sobre la misma fila la segunda espera el candado de la primera, no el del dueño.
 */
async function esperandoA(pid: number): Promise<number> {
  const filas = await p.$queryRaw<{ n: bigint }[]>`
    WITH RECURSIVE cadena(pid) AS (
      SELECT ${pid}::int
      UNION
      SELECT a.pid FROM pg_stat_activity a JOIN cadena c ON c.pid = ANY(pg_blocking_pids(a.pid))
    )
    SELECT count(*) - 1 AS n FROM cadena`;
  return Number(filas[0]?.n ?? 0n);
}

/**
 * Dos (o más) peticiones realmente simultáneas: una conexión retiene el bloqueo del espacio, se lanzan
 * las peticiones, se espera —medido en la base, por pid— a que TODAS estén esperando ese bloqueo, y
 * solo entonces se suelta. Sin sleeps fijos; el plazo (2 s, R83) es menor que el `lock_timeout` (5 s).
 */
async function carrera(
  mundo: Mundo,
  pedidos: ((quien: string) => Promise<Response>)[],
  sesiones: Record<string, Sesion>,
): Promise<Response[]> {
  // R83: se abren las conexiones de las rutas ANTES de tomar el bloqueo (lecturas inocuas en paralelo), para que
  // los 2 s del plazo midan solo la espera del bloqueo y no el arranque de las conexiones.
  await Promise.all(pedidos.map(() => listar(mundo.ana.sesion, mundo.X)));
  let soltar!: () => void;
  const retenido = new Promise<void>((r) => (soltar = r));
  let entro!: (pid: number) => void;
  const dentro = new Promise<number>((r) => (entro = r));
  const bloqueo = withSpaceLock(
    { profileId: mundo.ana.id },
    mundo.X,
    async (tx) => {
      const filas = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      entro(filas[0]!.pid);
      await retenido;
    },
    p,
  );
  const pid = await dentro;
  // Cada petición lleva su sesión en una cabecera; `como()` global no sirve con varias a la vez.
  fijarVerificador((req) => Promise.resolve(sesiones[req.headers.get("x-quien") ?? ""] ?? null));
  const todas = Promise.all(pedidos.map((f, i) => f(`p${i}`)));
  try {
    await hasta(async () => (await esperandoA(pid)) >= pedidos.length, 2_000);
  } finally {
    soltar();
    await bloqueo;
  }
  return todas;
}

/** Una petición con la sesión del encabezado `x-quien` (la que fija `carrera`). */
function conQuien(
  handler: Ruta,
  metodo: "POST",
  ruta: string,
  params: Record<string, string>,
  datos: unknown,
) {
  return (quien: string) =>
    handler(
      new Request(`${ORIGEN}${ruta}`, {
        method: metodo,
        headers: { origin: ORIGEN, "content-type": "application/json", "x-quien": quien },
        body: JSON.stringify(datos),
      }),
      { params: Promise.resolve(params) },
    );
}

describe("F5-02 concurrencia real · dos peticiones esperando el mismo bloqueo", () => {
  it("EN-7 doble envío [c31]: dos ajustes simultáneos de 480 → 500 a la misma cuenta → uno 201 y el otro 200 con difference 0.00; un solo ajuste y saldo 500", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.nequiAna;
    await fijarSaldo(p, m.X, m.ana, id, centavos(480));
    const pedir = () =>
      conQuien(
        R.ajustar.POST,
        "POST",
        rutaAjuste(m.X, id),
        { spaceId: m.X, accountId: id },
        {
          targetBalance: "500.00",
          expectedBalance: "480.00",
        },
      );
    const [a, b] = await carrera(m, [pedir(), pedir()], { p0: m.ana.sesion, p1: m.ana.sesion });
    expect([a!.status, b!.status].sort()).toEqual([200, 201]);
    const sinCambio = [a!, b!].find((r) => r.status === 200)!;
    expect(await cuerpo<AjusteJ>(sinCambio)).toEqual({ difference: "0.00", movement: null });
    expect(await ajustesDe(id)).toHaveLength(1);
    expect((await cuerpo<CuentaJ>(await leer(m.ana.sesion, m.X, id))).balance).toBe("500.00");
  });

  it("EN-7 objetivos distintos [c32]: Ana manda 480 → 500 y Beto 480 → 510 a la vez → uno 201 y el otro 409 balance_changed; el saldo es 500 o 510, nunca 530", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.nequiAna;
    await fijarSaldo(p, m.X, m.ana, id, centavos(480));
    const pedir = (objetivo: string) =>
      conQuien(
        R.ajustar.POST,
        "POST",
        rutaAjuste(m.X, id),
        { spaceId: m.X, accountId: id },
        {
          targetBalance: objetivo,
          expectedBalance: "480.00",
        },
      );
    const [a, b] = await carrera(m, [pedir("500.00"), pedir("510.00")], {
      p0: m.ana.sesion,
      p1: m.beto.sesion,
    });
    expect([a!.status, b!.status].sort()).toEqual([201, 409]);
    const rechazada = [a!, b!].find((r) => r.status === 409)!;
    expect((await cuerpo<ProblemaJ>(rechazada)).code).toBe("balance_changed");
    const saldo = (await cuerpo<CuentaJ>(await leer(m.ana.sesion, m.X, id))).balance;
    expect(["500.00", "510.00"]).toContain(saldo);
    expect(await ajustesDe(id)).toHaveLength(1);
  });

  it("RN-13 vs ajuste [c33]: cuenta con saldo 0, Ana la archiva y Beto la ajusta a 100 a la vez → o archivo y luego resource_archived, o ajuste y luego has_balance; nunca archivada con saldo ≠ 0", async () => {
    m = await buildWorld(p);
    const id = m.cuentas.conjunta;
    const archiva = conQuien(
      R.archivar.POST,
      "POST",
      `${base(m.X)}/${id}/archive`,
      { spaceId: m.X, accountId: id },
      { version: 1 },
    );
    const ajusta = conQuien(
      R.ajustar.POST,
      "POST",
      rutaAjuste(m.X, id),
      { spaceId: m.X, accountId: id },
      {
        targetBalance: "100.00",
        expectedBalance: "0.00",
      },
    );
    const [ra, rj] = await carrera(m, [archiva, ajusta], { p0: m.ana.sesion, p1: m.beto.sesion });
    const codigo = async (r: Response) =>
      r.status >= 400 ? (await cuerpo<ProblemaJ>(r)).code : "ok";
    const resultado = [ra!.status, await codigo(rj!)];
    const otro = [rj!.status, await codigo(ra!)];
    const archivoPrimero = resultado[0] === 200 && resultado[1] === "resource_archived";
    const ajustePrimero = otro[0] === 201 && otro[1] === "has_balance";
    expect(archivoPrimero || ajustePrimero).toBe(true);
    const fin = await cuerpo<CuentaJ>(await leer(m.ana.sesion, m.X, id));
    expect(fin.archived && fin.balance !== "0.00").toBe(false);
    expect(fin.archived ? "0.00" : "100.00").toBe(fin.balance);
  });

  it("RN-13 vs ajuste [c33]: en secuencia, archivar y luego ajustar → resource_archived; ajustar y luego archivar → has_balance", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const a = m.cuentas.conjunta;
    const b = m.cuentas.bancoBeto;
    expect((await archivar(ana, m.X, a, { version: 1 })).status).toBe(200);
    const r1 = await ajustar(ana, m.X, a, { targetBalance: "100.00", expectedBalance: "0.00" });
    expect([r1.status, (await cuerpo<ProblemaJ>(r1)).code]).toEqual([409, "resource_archived"]);
    expect(
      (await ajustar(ana, m.X, b, { targetBalance: "100.00", expectedBalance: "0.00" })).status,
    ).toBe(201);
    const r2 = await archivar(ana, m.X, b, { version: 1 });
    expect([r2.status, (await cuerpo<ProblemaJ>(r2)).code]).toEqual([409, "has_balance"]);
  });
});

describe("RN-05 / CT-08 · invariante dentro de la transacción (F5-02, D2)", () => {
  const quien = (id: string) => ({ profileId: id });

  it("CT-08 [c35]: las escrituras normales de la API pasan la comprobación (y ésta no es vacía: las dos orillas valen lo mismo y no son 0)", async () => {
    m = await buildWorld(p);
    await fijarSaldo(p, m.X, m.ana, m.cuentas.nequiAna, centavos(480));
    await movimiento(p, m.X, m.ana, {
      kind: "expense",
      cuenta: m.cuentas.bancoBeto,
      monto: centavos(10),
    });
    await movimiento(p, m.X, m.ana, {
      kind: "transfer",
      cuenta: m.cuentas.nequiAna,
      contra: m.cuentas.conjunta,
      monto: centavos(40),
    });
    expect(
      (
        await ajustar(m.ana.sesion, m.X, m.cuentas.nequiAna, {
          targetBalance: "500.00",
          expectedBalance: "440.00",
        })
      ).status,
    ).toBe(201);
    expect((await crear(m.ana.sesion, m.X, nueva({ openingBalance: "-7.00" }))).status).toBe(201);
    const sumas = await withSpaceRead(m.X, (tx) => sumasDelInvariante(tx, m.X), p);
    expect(sumas.sumaSaldos).toBe(sumas.esperado);
    expect(sumas.sumaSaldos).not.toBe(0n);
    expect(typeof sumas.sumaSaldos).toBe("bigint");
  });

  /** Una transferencia hacia una cuenta borrada: la pata destino se pierde y los saldos ya no cuadran. */
  async function corromper(mundo: Mundo, tx: Parameters<Parameters<typeof withSpaceLock>[2]>[0]) {
    const borrada = await tx.account.create({
      data: {
        spaceId: mundo.X,
        name: "Borrada",
        type: "cash",
        holderKind: "shared",
        openedOn: new Date("2026-01-01T00:00:00.000Z"),
        openingBalanceCents: 0n,
        createdById: mundo.ana.id,
        updatedById: mundo.ana.id,
        deletedAt: new Date(),
      },
      select: { id: true },
    });
    await tx.movement.create({
      data: {
        spaceId: mundo.X,
        kind: "transfer",
        amountCents: 500n,
        accountId: mundo.cuentas.nequiAna,
        counterAccountId: borrada.id,
        occurredOn: new Date(`${hoyReal()}T00:00:00.000Z`),
        createdById: mundo.ana.id,
        updatedById: mundo.ana.id,
      },
      select: { id: true },
    });
  }

  it("CT-08 [c35]: con el bloqueo tomado, corromper un dato por SQL (transferencia hacia una cuenta borrada) hace fallar la escritura con internal y se revierte todo", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const err = await withSpaceLock(quien(m.ana.id), m.X, (tx) => corromper(m, tx), p).catch(
      (e: unknown) => e,
    );
    // Inesperado a propósito (C2): un ErrorApi no se reportaría a Sentry.
    expect(err).toBeInstanceOf(ErrorInvarianteSaldos);
    expect(err).not.toBeInstanceOf(ErrorApi);
    expect(await huella(m.X)).toBe(antes); // ni la cuenta borrada ni la transferencia quedaron
  });

  it("CT-08 [c35] C2: el invariante roto sale por manejar() como el 500 canónico, SE REPORTA a Sentry (con solo el nombre de la clase) y no deja nada escrito ni en el log", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const lineas: string[] = [];
    const reportar = vi.fn();
    const h = manejar(
      { ruta: "/api/v1/spaces/:spaceId/accounts", metodo: "POST" },
      async () => {
        await withSpaceLock(quien(m.ana.id), m.X, (tx) => corromper(m, tx), p);
        return Response.json({});
      },
      {
        appOrigin: () => ORIGEN,
        log: crearLogger((l) => lineas.push(l)),
        nuevoId: () => "id-fijo",
        reportar,
      },
    );
    const res = await h(
      new Request(`${ORIGEN}/api/v1/spaces/x/accounts`, {
        method: "POST",
        headers: { origin: ORIGEN },
      }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      type: "urn:moneo:problem:internal",
      title: "Error interno",
      status: 500,
      code: "internal",
      requestId: "id-fijo",
    });
    expect(reportar).toHaveBeenCalledTimes(1);
    const [err, datos] = reportar.mock.calls[0] as [Error, Record<string, string>];
    expect(err).toBeInstanceOf(ErrorInvarianteSaldos);
    expect(err.message).toBe("invariante_saldos");
    expect(datos).toEqual({
      requestId: "id-fijo",
      ruta: "/api/v1/spaces/:spaceId/accounts",
      errorCode: "ErrorInvarianteSaldos",
      metodo: "POST",
    });
    // Ni montos ni ids: el log y el reporte no llevan las sumas (500 centavos) ni los UUID del mundo.
    // Del log solo se mira lo que describe el error: ts y durationMs son números del reloj.
    const camposLog = lineas.map((l) => {
      const linea = JSON.parse(l) as Record<string, unknown>;
      return JSON.stringify([linea.level, linea.event, linea.route, linea.method, linea.errorCode]);
    });
    const todo = camposLog.join(" ") + JSON.stringify(datos) + err.message;
    expect(todo).not.toMatch(/500|[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(await huella(m.X)).toBe(antes);
  });

  it("CT-08 [c35]: con MONEO_INVARIANTE_TX apagada (0 o ausente) la comprobación NO se ejecuta: la misma corrupción se confirma", async () => {
    for (const valor of ["0", undefined]) {
      m = await buildWorld(p);
      if (valor === undefined) vi.stubEnv("MONEO_INVARIANTE_TX", undefined);
      else vi.stubEnv("MONEO_INVARIANTE_TX", valor);
      try {
        await withSpaceLock(quien(m.ana.id), m.X, (tx) => corromper(m, tx), p);
      } finally {
        vi.stubEnv("MONEO_INVARIANTE_TX", "1");
      }
      expect(await p.movement.count({ where: { spaceId: m.X, kind: "transfer" } })).toBe(1);
      // La prueba de control: la comprobación, si se corre a mano, sí detecta el descuadre.
      const sumas = await withSpaceRead(m.X, (tx) => sumasDelInvariante(tx, m.X), p);
      expect(sumas.sumaSaldos).not.toBe(sumas.esperado);
    }
  });
});

// ───────────────────────────── 6. autorización y espacios (Z) ─────────────────────────────

type Pedido = {
  handler: Ruta;
  metodo: "GET" | "POST" | "PATCH";
  ruta: string;
  params: Record<string, string>;
  datos?: unknown;
  /** Estado de éxito para quien pasa la autorización. */
  exito: number;
};

/** Cómo se llama cada ruta de cuentas con una cuenta real del mundo (version 1, saldo 0). */
function pedidoDe(id: string, X: string, cuenta: string, etiqueta: string): Pedido {
  const b = base(X);
  const params = { spaceId: X, accountId: cuenta };
  const t: Record<string, Omit<Pedido, "params">> = {
    "E-18": { handler: R.lista.GET, metodo: "GET", ruta: b, exito: 200 },
    "E-19": { handler: R.una.GET, metodo: "GET", ruta: `${b}/${cuenta}`, exito: 200 },
    "E-20": {
      handler: R.lista.POST,
      metodo: "POST",
      ruta: b,
      datos: nueva({ name: `Nueva ${etiqueta}`, openingBalance: "0" }),
      exito: 201,
    },
    "E-21": {
      handler: R.una.PATCH,
      metodo: "PATCH",
      ruta: `${b}/${cuenta}`,
      datos: { name: `Renombrada ${etiqueta}`, version: 1 },
      exito: 200,
    },
    "E-22": {
      handler: R.archivar.POST,
      metodo: "POST",
      ruta: `${b}/${cuenta}/archive`,
      datos: { version: 1 },
      exito: 200,
    },
    "E-23": {
      handler: R.desarchivar.POST,
      metodo: "POST",
      ruta: `${b}/${cuenta}/unarchive`,
      datos: { version: 1 },
      exito: 200,
    },
    "E-24": {
      handler: R.borrar.POST,
      metodo: "POST",
      ruta: `${b}/${cuenta}/delete`,
      datos: { version: 1 },
      exito: 204,
    },
    "E-25": {
      handler: R.ajustar.POST,
      metodo: "POST",
      ruta: rutaAjuste(X, cuenta),
      datos: { targetBalance: "10.00", expectedBalance: "0.00" },
      exito: 201,
    },
  };
  return { ...t[id]!, params };
}

const IDS_CUENTAS = ["E-18", "E-19", "E-20", "E-21", "E-22", "E-23", "E-24", "E-25"] as const;

describe("F5-02 autorización · T-3, filas de E-18 a E-25", () => {
  it("T-3 [c36]: el registro tiene E-18 a E-25 con perfil member, y cada route.ts declara maxDuration = 25", () => {
    for (const id of IDS_CUENTAS) expect(RUTAS[id].access).toBe("member");
    for (const r of Object.values(R)) expect(r.maxDuration).toBe(25);
  });

  it.each(IDS_CUENTAS)(
    "T-3 [c36]: %s → An 401, SE 404, Ot 404 (cuerpo exacto y sin escribir nada), Pr ✓ y Co ✓",
    async (id) => {
      m = await buildWorld(p);
      const sujetos: Record<Sujeto, Persona | null> = {
        An: null,
        SE: m.dani,
        Pr: m.ana,
        Co: m.beto,
        Ot: m.carla,
      };
      expect(Object.keys(sujetos).sort()).toEqual([...SUJETOS].sort());
      const llamarComo = (sujeto: Sujeto, cuenta: string) => {
        const pe = pedidoDe(id, m.X, cuenta, sujeto);
        return llamar(
          sujetos[sujeto]?.sesion ?? null,
          pe.handler,
          pe.metodo,
          pe.ruta,
          pe.params,
          pe.datos,
        );
      };
      const antes = await huella(m.X);
      const sinSesion = await llamarComo("An", m.cuentas.nequiAna);
      expect(sinSesion.status).toBe(401);
      expect((await cuerpo<ProblemaJ>(sinSesion)).code).toBe("unauthenticated");
      for (const s of ["SE", "Ot"] as const) {
        const res = await llamarComo(s, m.cuentas.nequiAna);
        expect(res.status, `${id} ${s}`).toBe(404);
        expect(await res.text(), `${id} ${s}`).toBe(CUERPO_404);
      }
      expect(await huella(m.X)).toBe(antes);
      // Pr y Co pasan la autorización: cada uno con SU cuenta, para que ninguna petición dependa de la otra.
      const pr = await llamarComo("Pr", m.cuentas.nequiAna);
      expect(pr.status, `${id} Pr`).toBe(pedidoDe(id, m.X, "x", "Pr").exito);
      const co = await llamarComo("Co", m.cuentas.bancoBeto);
      expect(co.status, `${id} Co`).toBe(pedidoDe(id, m.X, "x", "Co").exito);
    },
  );
});

describe("F5-02 espacios · CT-01 capa 2 y colaborador", () => {
  it("CT-01 capa 2 [c37]: Carla pide, archiva, borra y ajusta una cuenta de X desde Y → el 404 canónico, byte a byte igual al de un UUID inventado y al de uno mal formado; la cuenta de X no cambia", async () => {
    m = await buildWorld(p);
    const ajena = m.cuentas.nequiAna;
    await fijarSaldo(p, m.X, m.ana, ajena, centavos(5));
    const antes = await huella(m.X);
    const carla = m.carla.sesion;
    const ids = [ajena, randomUUID(), "no-es-uuid"];
    const pedidos: [string, (id: string) => Promise<Response>][] = [
      ["leer", (id) => leer(carla, m.Y, id)],
      ["editar", (id) => editar(carla, m.Y, id, { name: "Robada", version: 1 })],
      ["archivar", (id) => archivar(carla, m.Y, id, { version: 1 })],
      ["desarchivar", (id) => desarchivar(carla, m.Y, id, { version: 1 })],
      ["borrar", (id) => borrar(carla, m.Y, id, { version: 1 })],
      [
        "ajustar",
        (id) => ajustar(carla, m.Y, id, { targetBalance: "1.00", expectedBalance: "5.00" }),
      ],
    ];
    for (const [nombre, pedir] of pedidos) {
      for (const id of ids) {
        const res = await pedir(id);
        expect(res.status, `${nombre} ${id}`).toBe(404);
        expect(await res.text(), `${nombre} ${id}`).toBe(CUERPO_404);
      }
    }
    expect(await huella(m.X)).toBe(antes);
    // La cuenta de Y, en cambio, Carla sí la ve (control: el 404 es por el espacio, no por la ruta).
    expect((await leer(carla, m.Y, m.cuentas.cajaCarla)).status).toBe(200);
  });

  it("RN-26 / Colaborador [c38]: Beto (colaborador) crea, edita, archiva y ajusta cuentas, incluidas las de Ana", async () => {
    m = await buildWorld(p);
    const beto = m.beto.sesion;
    const nueva1 = await crear(
      beto,
      m.X,
      nueva({ name: "De Beto", holder: { kind: "member", profileId: m.beto.id } }),
    );
    expect(nueva1.status).toBe(201);
    const deAna = m.cuentas.nequiAna;
    expect((await editar(beto, m.X, deAna, { name: "Nequi (Beto)", version: 1 })).status).toBe(200);
    expect(
      (await ajustar(beto, m.X, deAna, { targetBalance: "10.00", expectedBalance: "0.00" })).status,
    ).toBe(201);
    expect(
      (await ajustar(beto, m.X, deAna, { targetBalance: "0", expectedBalance: "10.00" })).status,
    ).toBe(201);
    expect((await archivar(beto, m.X, deAna, { version: 2 })).status).toBe(200);
    const fila = await p.account.findUniqueOrThrow({ where: { id: deAna } });
    expect([fila.updatedById, fila.archivedAt === null]).toEqual([m.beto.id, false]);
    // …y quien la creó queda como Ana.
    expect(fila.createdById).toBe(m.ana.id);
  });
});

// ───────────────────────────── hallazgos del revisor sin contexto ─────────────────────────────

describe("F5-02 revisión · invariante con historia real, orden de reglas y 422 idénticos", () => {
  it("CT-08 [c35]: con ingresos, reembolsos, anulados y un ajuste de cierre, la comprobación SQL coincide con el dominio (agregados y saldos) y la API sigue escribiendo", async () => {
    m = await buildWorld(p);
    const c = m.cuentas;
    await fijarSaldo(p, m.X, m.ana, c.nequiAna, centavos(500));
    await movimiento(p, m.X, m.ana, { kind: "refund", cuenta: c.nequiAna, monto: centavos(30) });
    await movimiento(p, m.X, m.ana, {
      kind: "income",
      cuenta: c.bancoBeto,
      monto: centavos(99),
      anulado: true,
    });
    await movimiento(p, m.X, m.ana, {
      kind: "expense",
      cuenta: c.bancoBeto,
      monto: centavos(41),
      anulado: true,
    });
    await movimiento(p, m.X, m.ana, { kind: "expense", cuenta: c.nequiAna, monto: centavos(70) });
    await p.movement.create({
      data: {
        spaceId: m.X,
        kind: "closing_adjustment",
        direction: "outflow",
        amountCents: centavos(5),
        accountId: c.nequiAna,
        occurredOn: new Date(`${hoyReal()}T00:00:00.000Z`),
        createdById: m.ana.id,
        updatedById: m.ana.id,
      },
    });
    // La API escribe con la comprobación encendida: si el SQL y el dominio discreparan, daría 500.
    expect(
      (
        await ajustar(m.ana.sesion, m.X, c.nequiAna, {
          targetBalance: "500.00",
          expectedBalance: "455.00",
        })
      ).status,
    ).toBe(201);
    const cuentas = await p.account.findMany({ where: { spaceId: m.X, deletedAt: null } });
    const filas = await p.movement.findMany({ where: { spaceId: m.X } });
    const movs = filas.map((f) => ({
      kind: f.kind,
      direction: f.direction,
      amountCents: f.amountCents,
      accountId: f.accountId,
      counterAccountId: f.counterAccountId,
      voided: f.voidedAt !== null,
    }));
    const a = agregados(
      cuentas.map((x) => ({
        id: x.id,
        openingBalanceCents: x.openingBalanceCents,
        deleted: false,
      })),
      movs,
    );
    const sumaDominio = cuentas.reduce(
      (s, x) => s + saldoDeCuenta(x.openingBalanceCents, x.id, movs),
      0n,
    );
    const sql = await withSpaceRead(m.X, (tx) => sumasDelInvariante(tx, m.X), p);
    expect(sql.sumaSaldos).toBe(sumaDominio);
    expect(sql.esperado).toBe(a.entradaCents - a.gastosNetosCents);
    expect(sql.sumaSaldos).toBe(centavos(500 + 30 - 70 - 5 + 45)); // saldo final real, no 0
  });

  it("CT-08 [c35]: un gasto sobre una cuenta borrada también rompe el invariante y se revierte", async () => {
    m = await buildWorld(p);
    const antes = await huella(m.X);
    const err = await withSpaceLock(
      { profileId: m.ana.id },
      m.X,
      async (tx) => {
        const borrada = await tx.account.create({
          data: {
            spaceId: m.X,
            name: "Borrada",
            type: "cash",
            holderKind: "shared",
            openedOn: new Date("2026-01-01T00:00:00.000Z"),
            openingBalanceCents: 0n,
            createdById: m.ana.id,
            updatedById: m.ana.id,
            deletedAt: new Date(),
          },
          select: { id: true },
        });
        const cat = await tx.category.create({
          data: {
            spaceId: m.X,
            group: "needs",
            name: "Z",
            nameKey: "z",
            createdById: m.ana.id,
            updatedById: m.ana.id,
          },
          select: { id: true },
        });
        await tx.movement.create({
          data: {
            spaceId: m.X,
            kind: "expense",
            direction: "outflow",
            amountCents: 100n,
            accountId: borrada.id,
            categoryId: cat.id,
            occurredOn: new Date(`${hoyReal()}T00:00:00.000Z`),
            createdById: m.ana.id,
            updatedById: m.ana.id,
          },
          select: { id: true },
        });
      },
      p,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ErrorInvarianteSaldos);
    expect(await huella(m.X)).toBe(antes);
  });

  it("A-3 / EN-7: el orden de las reglas es 404 → version_conflict → regla de negocio (versión vieja con saldo ≠ 0 o con movimientos da version_conflict)", async () => {
    m = await buildWorld(p);
    const ana = m.ana.sesion;
    const c = m.cuentas;
    await fijarSaldo(p, m.X, m.ana, c.nequiAna, centavos(5));
    expect((await editar(ana, m.X, c.nequiAna, { name: "v2", version: 1 })).status).toBe(200);
    const a = await archivar(ana, m.X, c.nequiAna, { version: 1 });
    expect([a.status, (await cuerpo<ProblemaJ>(a)).code]).toEqual([409, "version_conflict"]);
    const b = await borrar(ana, m.X, c.nequiAna, { version: 1 });
    expect([b.status, (await cuerpo<ProblemaJ>(b)).code]).toEqual([409, "version_conflict"]);
    // Con la versión vigente aparecen las reglas de negocio.
    const a2 = await archivar(ana, m.X, c.nequiAna, { version: 2 });
    expect((await cuerpo<ProblemaJ>(a2)).code).toBe("has_balance");
    const b2 = await borrar(ana, m.X, c.nequiAna, { version: 2 });
    expect((await cuerpo<ProblemaJ>(b2)).code).toBe("has_movements");
  });

  it("A-10 [c13]: los tres 422 de titular inválido son idénticos byte a byte (salvo requestId)", async () => {
    m = await buildWorld(p);
    const ex = await nuevaPersona(p, "Ex");
    await p.membership.create({
      data: {
        spaceId: m.X,
        profileId: ex.id,
        role: "collaborator",
        createdAt: new Date(Date.now() - 86_400_000),
        endedAt: new Date(Date.now() - 3_600_000),
      },
    });
    const cuerpos: string[] = [];
    for (const profileId of [m.carla.id, randomUUID(), ex.id]) {
      const res = await crear(m.ana.sesion, m.X, nueva({ holder: { kind: "member", profileId } }));
      expect(res.status).toBe(422);
      cuerpos.push((await res.text()).replace(/"requestId":"[^"]+"/, ""));
    }
    expect(new Set(cuerpos).size).toBe(1);
  });
});
