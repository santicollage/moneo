/**
 * `buildWorld()` (F5-01, `13-estrategia-de-testing.md` §2.2): el mundo de las pruebas de API, con
 * los 5 sujetos (T-3). Se inserta COMO `moneo_app` y QUEDA escrito: las rutas usan su propio pool y
 * no ven una transacción de la prueba. Cada llamada crea personas y espacios nuevos (UUID al azar),
 * así que las pruebas no se pisan y solo miran sus propias filas (regla 2 de F4-05c).
 *
 *   X (lleno):     Ana (Pr) y Beto (Co); una invitación abierta insertada por SQL (con 2 miembros
 *                  la API no deja crearla, pero E-13, E-15 y el caso Co del token la necesitan).
 *   Y:             Carla (Pr), para «mismo id, otro espacio» (Ot).
 *   Z (con cupo):  Eva (Pr) y su invitación abierta, para E-16/E-17 con SE y Ot.
 *   Dani:          con sesión y sin espacio (SE).
 *
 * Cuentas (F5-02), todas con saldo inicial 0 y apertura 2026-01-01; los saldos de cada prueba se fijan
 * con `movimiento()` (D1: E-29 llega en F5-04, así que ingresos, gastos, reembolsos y transferencias
 * se insertan por SQL como `moneo_app`):
 *   X:  «Nequi Ana» (`wallet`, Ana), «Bancolombia Beto» (`savings`, Beto), «Tarjeta Beto»
 *       (`credit_card`, Beto) y «Conjunta» (`checking`, compartida).
 *   Y:  «Caja Carla» (`cash`, Carla).
 * Categorías (F5-03): en X, «Mercado» (needs; subcategorías «Proteína» y «Aseo»), «Gatos» (needs), «Motos»
 *   (wants) y «Ropa» (wants); en Y, «Hogar» (needs; subcategoría «Luz»). Todas con version 1 y sin asignaciones.
 * Las asignaciones nuevas van por E-42 y E-43 (F5-05b); `asignacion()` queda SOLO para lo que la API no produce (una celda en ±MAX, el caso 40)
 * y para las pruebas anteriores a F5-05b, y cada uso lleva su comentario.
 * Un estado que la API de v1 no produce (membresía terminada) se inserta con este mismo cliente: el
 * INSERT de `moneo_app` lo permite; la fábrica lo marca en un comentario donde lo use.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { crearPrisma } from "@/server/shared/db/client";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import type { Sesion } from "@/server/shared/auth/sesion";
import { crearLogger } from "@/server/shared/log";
import { fechaBogota } from "@/server/shared/reloj";

export const URL_APP = (() => {
  const url = process.env.TEST_APP_DATABASE_URL;
  if (!url)
    throw new Error("TEST_APP_DATABASE_URL no está definida (README, «Pruebas de la base»).");
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(url).hostname)) {
    throw new Error("Estas pruebas solo corren contra un Postgres local.");
  }
  return url;
})();

export function clientePrueba(): PrismaClient {
  return crearPrisma(
    { url: URL_APP, local: true, ca: undefined },
    crearLogger(() => {}),
  );
}

export type Persona = { id: string; sesion: Sesion };

export type Mundo = {
  ana: Persona;
  beto: Persona;
  carla: Persona;
  eva: Persona;
  dani: Persona;
  X: string;
  Y: string;
  Z: string;
  /** Token en claro de la invitación abierta de cada espacio (en la base solo está su hash). */
  tokenX: string;
  tokenZ: string;
  invitacionX: string;
  invitacionZ: string;
  cuentas: {
    nequiAna: string;
    bancoBeto: string;
    tarjetaBeto: string;
    conjunta: string;
    cajaCarla: string;
  };
  categorias: { mercado: string; gatos: string; motos: string; ropa: string; hogar: string };
  subcategorias: { proteina: string; aseo: string; luz: string };
};

/** SHA-256 del token (S-6): lo mismo que guardará E-14. */
export const hashToken = (token: string) => createHash("sha256").update(token).digest();

export async function buildWorld(p: PrismaClient): Promise<Mundo> {
  const persona = async (nombre: string): Promise<Persona> => {
    const id = randomUUID();
    await p.profile.create({ data: { id, displayName: nombre } });
    return { id, sesion: { profileId: id, amr: [], correo: `${id}@moneo.test` } };
  };
  const [ana, beto, carla, eva, dani] = [
    await persona("Ana"),
    await persona("Beto"),
    await persona("Carla"),
    await persona("Eva"),
    await persona("Dani"),
  ];

  const hace = (min: number) => new Date(Date.now() - min * 60_000);
  const espacio = async (nombre: string, duena: Persona) => {
    const { id } = await p.space.create({
      data: { kind: "shared", name: nombre, createdById: duena.id },
      select: { id: true },
    });
    await p.membership.create({
      data: { spaceId: id, profileId: duena.id, role: "owner", createdAt: hace(60) },
    });
    return id;
  };
  const X = await espacio("Casa X", ana);
  const Y = await espacio("Casa Y", carla);
  const Z = await espacio("Casa Z", eva);
  await p.membership.create({
    data: { spaceId: X, profileId: beto.id, role: "collaborator", createdAt: hace(30) },
  });

  const invitacion = async (spaceId: string, por: Persona) => {
    const token = randomBytes(32).toString("base64url");
    const { id } = await p.invitation.create({
      data: {
        spaceId,
        tokenHash: hashToken(token),
        createdById: por.id,
        expiresAt: new Date(Date.now() + 72 * 3_600_000),
      },
      select: { id: true },
    });
    return { id, token };
  };
  const ix = await invitacion(X, ana);
  const iz = await invitacion(Z, eva);

  const cuentas = {
    nequiAna: randomUUID(),
    bancoBeto: randomUUID(),
    tarjetaBeto: randomUUID(),
    conjunta: randomUUID(),
    cajaCarla: randomUUID(),
  };
  const filaCuenta = (
    id: string,
    spaceId: string,
    name: string,
    type: "wallet" | "savings" | "credit_card" | "checking" | "cash",
    titular: Persona | null,
  ) => ({
    id,
    spaceId,
    name,
    type,
    holderKind: titular ? ("member" as const) : ("shared" as const),
    holderProfileId: titular?.id ?? null,
    openedOn: new Date("2026-01-01T00:00:00.000Z"),
    openingBalanceCents: 0n,
    createdById: (titular ?? ana).id,
    updatedById: (titular ?? ana).id,
  });
  await p.account.createMany({
    data: [
      filaCuenta(cuentas.nequiAna, X, "Nequi Ana", "wallet", ana),
      filaCuenta(cuentas.bancoBeto, X, "Bancolombia Beto", "savings", beto),
      filaCuenta(cuentas.tarjetaBeto, X, "Tarjeta Beto", "credit_card", beto),
      filaCuenta(cuentas.conjunta, X, "Conjunta", "checking", null),
      filaCuenta(cuentas.cajaCarla, Y, "Caja Carla", "cash", carla),
    ],
  });

  const categorias = {
    mercado: randomUUID(),
    gatos: randomUUID(),
    motos: randomUUID(),
    ropa: randomUUID(),
    hogar: randomUUID(),
  };
  const filaCategoria = (
    id: string,
    spaceId: string,
    name: string,
    group: "needs" | "wants",
    autor: Persona,
  ) => ({
    id,
    spaceId,
    name,
    group,
    nameKey: name.toLowerCase(),
    createdById: autor.id,
    updatedById: autor.id,
  });
  await p.category.createMany({
    data: [
      filaCategoria(categorias.mercado, X, "Mercado", "needs", ana),
      filaCategoria(categorias.gatos, X, "Gatos", "needs", ana),
      filaCategoria(categorias.motos, X, "Motos", "wants", ana),
      filaCategoria(categorias.ropa, X, "Ropa", "wants", ana),
      filaCategoria(categorias.hogar, Y, "Hogar", "needs", carla),
    ],
  });
  const subcategorias = { proteina: randomUUID(), aseo: randomUUID(), luz: randomUUID() };
  const filaSub = (
    id: string,
    spaceId: string,
    categoryId: string,
    name: string,
    autor: Persona,
  ) => ({
    id,
    spaceId,
    categoryId,
    name,
    nameKey: name.toLowerCase(),
    createdById: autor.id,
    updatedById: autor.id,
  });
  await p.subcategory.createMany({
    data: [
      filaSub(subcategorias.proteina, X, categorias.mercado, "Proteína", ana),
      filaSub(subcategorias.aseo, X, categorias.mercado, "Aseo", ana),
      filaSub(subcategorias.luz, Y, categorias.hogar, "Luz", carla),
    ],
  });

  return {
    ana,
    beto,
    carla,
    eva,
    dani,
    X,
    Y,
    Z,
    tokenX: ix.token,
    tokenZ: iz.token,
    invitacionX: ix.id,
    invitacionZ: iz.id,
    cuentas,
    categorias,
    subcategorias,
  };
}

/**
 * D1 de F5-02: ingresos, gastos, reembolsos y transferencias se insertan POR SQL como `moneo_app`.
 * E-29 (la API de movimientos) llega en F5-04; hasta entonces este ayudante es la única forma de
 * tener historia en una cuenta. El único movimiento que crea la API en este paso es el ajuste (E-25).
 * Gastos y reembolsos necesitan categoría (CHECK): se crea una por llamada, con nombre al azar.
 */
export type MovimientoPrueba = {
  kind: "income" | "expense" | "refund" | "transfer" | "balance_adjustment";
  /** Cuenta de origen (`account_id`). */
  cuenta: string;
  /** Destino de una transferencia (`counter_account_id`). */
  contra?: string;
  /** Centavos, siempre > 0. */
  monto: bigint;
  /** Solo para `balance_adjustment`. */
  direction?: "inflow" | "outflow";
  anulado?: boolean;
  /** `YYYY-MM-DD`; por defecto hoy en Bogotá. */
  fecha?: string;
  /** Solo gastos y reembolsos: la categoría a la que se imputan. Sin ella se crea una al azar. */
  categoria?: string;
};

export async function movimiento(
  p: PrismaClient,
  spaceId: string,
  autor: Persona,
  mv: MovimientoPrueba,
): Promise<string> {
  const direction =
    mv.kind === "transfer"
      ? null
      : mv.kind === "expense"
        ? "outflow"
        : mv.kind === "balance_adjustment"
          ? (mv.direction ?? "inflow")
          : "inflow";
  let categoryId: string | null = null;
  if ((mv.kind === "expense" || mv.kind === "refund") && mv.categoria) categoryId = mv.categoria;
  else if (mv.kind === "expense" || mv.kind === "refund") {
    const nombre = `Cat ${randomUUID().slice(0, 8)}`;
    ({ id: categoryId } = await p.category.create({
      data: {
        spaceId,
        group: "needs",
        name: nombre,
        nameKey: nombre.toLowerCase(),
        createdById: autor.id,
        updatedById: autor.id,
      },
      select: { id: true },
    }));
  }
  const { id } = await p.movement.create({
    data: {
      spaceId,
      kind: mv.kind,
      direction,
      amountCents: mv.monto,
      accountId: mv.cuenta,
      counterAccountId: mv.contra ?? null,
      categoryId,
      occurredOn: new Date(`${mv.fecha ?? fechaBogota(new Date())}T00:00:00.000Z`),
      createdById: autor.id,
      updatedById: autor.id,
      voidedAt: mv.anulado ? new Date() : null,
      voidedById: mv.anulado ? autor.id : null,
    },
    select: { id: true },
  });
  return id;
}

/** Deja la cuenta con `centavos` de saldo agregando un ingreso (o un gasto si es negativo). */
export async function fijarSaldo(
  p: PrismaClient,
  spaceId: string,
  autor: Persona,
  cuenta: string,
  centavos: bigint,
): Promise<void> {
  if (centavos === 0n) return;
  await movimiento(p, spaceId, autor, {
    kind: centavos > 0n ? "income" : "expense",
    cuenta,
    monto: centavos > 0n ? centavos : -centavos,
  });
}

/**
 * Asignación A(c, p) insertada POR SQL como `moneo_app`. Desde F5-05b la API existe (E-42, E-43): úsala; esto es solo para lo que la API
 * no produce (una celda en ±MAX: la API pide PA y A-1 corta en MAX) y para las pruebas anteriores.
 * `periodo` es el primer día del mes (`YYYY-MM-01`) y no puede ser futuro respecto al `now()` de la base.
 */
export async function asignacion(
  p: PrismaClient,
  spaceId: string,
  autor: Persona,
  categoryId: string,
  periodo: string,
  centavos: bigint,
): Promise<string> {
  const { id } = await p.allocation.create({
    data: {
      spaceId,
      categoryId,
      period: new Date(`${periodo}T00:00:00.000Z`),
      amountCents: centavos,
      createdById: autor.id,
      updatedById: autor.id,
    },
    select: { id: true },
  });
  return id;
}

/** Persona nueva con sesión y sin espacio (p. ej. la «otra persona» de la carrera del caso 21). */
export async function nuevaPersona(p: PrismaClient, nombre: string): Promise<Persona> {
  const id = randomUUID();
  await p.profile.create({ data: { id, displayName: nombre } });
  return { id, sesion: { profileId: id, amr: [], correo: `${id}@moneo.test` } };
}

/**
 * Invitación insertada por SQL con fechas a la medida (F5-01b): vencida, en el borde de 72 h, usada
 * o revocada. `moneo_app` puede insertarla con esas columnas (INSERT de toda la fila); una
 * invitación ABIERTA choca con `invitation_one_open_per_space` si el espacio ya tiene otra.
 */
export async function invitacionA(
  p: PrismaClient,
  spaceId: string,
  por: Persona,
  f: { creadaEn: Date; venceEn: Date; revocadaEn?: Date; aceptadaPor?: Persona },
): Promise<{ id: string; token: string }> {
  const token = randomBytes(32).toString("base64url");
  const { id } = await p.invitation.create({
    data: {
      spaceId,
      tokenHash: hashToken(token),
      createdById: por.id,
      createdAt: f.creadaEn,
      expiresAt: f.venceEn,
      revokedAt: f.revocadaEn ?? null,
      acceptedAt: f.aceptadaPor ? f.creadaEn : null,
      acceptedById: f.aceptadaPor?.id ?? null,
    },
    select: { id: true },
  });
  return { id, token };
}
