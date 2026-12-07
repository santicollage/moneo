/**
 * El runner COMPARTIDO de las pruebas «por los servicios» (F5-04c [c61], F5-05c [c58]): un espacio nuevo con Ana y Beto, 3 categorías
 * con subcategorías y 3 cuentas sembrados por los servicios (`sembrar`) y la ejecución de una operación del dominio contra el
 * servicio que le toca, con la validación del contrato Zod que haría cada `route.ts` (`ejecutar`). Lo usan
 * `propiedad-servicios.test.ts` (acuerdo con el dominio, P-13 y derivados) y `plan-diferencial.test.ts` (el plan de cada periodo).
 * Los dos fijan el reloj de la app en `AHORA_APP` (`fijarReloj`) en sus propios hooks.
 */
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { EstadoEspacio, OperacionEspacio } from "@/domain/espacio";
import { SEMILLA } from "@/domain/categorias/semilla";
import { CrearCuenta, SoloVersion, AjustarSaldo } from "@/contracts/accounts";
import { CrearCategoria } from "@/contracts/categories";
import { NuevoMovimiento } from "@/contracts/movements";
import { FijarCelda, MoverAsignacion, RepetirMes } from "@/contracts/plan";
import { CrearEspacio } from "@/contracts/spaces";
import { formatCents } from "@/contracts/shared/money";
import * as cuentas from "@/server/accounts/accounts.service";
import * as categorias from "@/server/categories/categories.service";
import * as movimientos from "@/server/movements/movements.service";
import * as planes from "@/server/plan/plan.service";
import { crearEspacio } from "@/server/spaces/spaces.service";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import type { Actor } from "@/server/shared/auth/politica";
import { withNewSpace, withSpaceLock, withSpaceRead, type Tx } from "@/server/shared/db/locks";
import { ErrorApi } from "@/server/shared/http/errores";
import { CATALOGO } from "@/server/shared/http/problem";
import { validar } from "@/server/shared/http/validar";
import { estadoInicial } from "../../generadores/operaciones";
import { clientePrueba, type Persona } from "./_mundo";

/** El reloj de la app: 2026-11-20 12:00 en Bogotá. */
export const AHORA_APP = new Date("2026-11-20T17:00:00.000Z");
export const p: PrismaClient = clientePrueba();

export const deps = {
  ahora: () => AHORA_APP,
  withSpaceLock: <T>(a: { profileId: string }, s: string, fn: (tx: Tx) => Promise<T>) =>
    withSpaceLock(a, s, fn, p),
  withSpaceRead: <T>(s: string, fn: (tx: Tx, spaceId: string) => Promise<T>) =>
    withSpaceRead(s, fn, p),
};

export type { EstadoEspacio };

// ───────────────────────────── el espacio de una corrida ─────────────────────────────

export type Contexto = {
  spaceId: string;
  actores: [Actor, Actor];
  /** id del dominio → id real (personas, cuentas, categorías, subcategorías y movimientos). */
  real: Map<string, string>;
  /** Ids del dominio que no existen (los inventa la secuencia de control). */
  fantasmas: Map<string, string>;
  ana: Persona;
};

/** Un espacio nuevo con Ana y Beto, 3 categorías con subcategorías y 3 cuentas, TODO por los servicios. */
export async function sembrar(): Promise<Contexto> {
  const crearPersona = async (nombre: string): Promise<Persona> => {
    const id = randomUUID();
    await p.profile.create({ data: { id, displayName: nombre } });
    return { id, sesion: { profileId: id, amr: [], correo: `${id}@moneo.test` } };
  };
  const ana = await crearPersona("Ana");
  const beto = await crearPersona("Beto");
  const { id: spaceId } = await p.space.create({
    data: { kind: "shared", name: "Propiedad", createdById: ana.id },
    select: { id: true },
  });
  await p.membership.create({ data: { spaceId, profileId: ana.id, role: "owner" } });
  await p.membership.create({ data: { spaceId, profileId: beto.id, role: "collaborator" } });
  const actores: [Actor, Actor] = [
    { profileId: ana.id, spaceId, rol: "owner" },
    { profileId: beto.id, spaceId, rol: "collaborator" },
  ];
  const real = new Map<string, string>([
    ["ana", ana.id],
    ["beto", beto.id],
  ]);
  const inicial = estadoInicial();
  for (const [i, c] of inicial.categorias.entries()) {
    const cat = await categorias.crearCategoria(
      actores[0],
      { name: `Categoría ${i + 1}`, group: "needs" },
      deps,
    );
    real.set(c.id, cat.id);
    for (const [j, s] of c.subcategorias.entries()) {
      const sub = await categorias.crearSubcategoria(
        actores[0],
        cat.id,
        { name: `Sub ${c.id}-${j + 1}` },
        deps,
      );
      real.set(s.id, sub.id);
    }
  }
  const ctx: Contexto = { spaceId, actores, real, fantasmas: new Map(), ana };
  for (const c of inicial.cuentas) {
    const sembrada = await ejecutar(ctx, 0, {
      tipo: "crear_cuenta",
      id: c.id,
      holder: c.holder,
      openedOn: c.openedOn,
      openingBalanceCents: c.openingBalanceCents,
    });
    expect(sembrada.ok, `la cuenta sembrada ${c.id} debe aceptarse`).toBe(true);
  }
  return ctx;
}

/** El id real de uno del dominio; un id que la secuencia inventa (no existe) recibe un UUID nuevo y estable. */
export function idReal(ctx: Contexto, id: string): string {
  const r = ctx.real.get(id);
  if (r) return r;
  let f = ctx.fantasmas.get(id);
  if (!f) {
    f = randomUUID();
    ctx.fantasmas.set(id, f);
  }
  return f;
}

// ───────────────────────────── ejecutar una operación contra los servicios ─────────────────────────────

export type Salida = { ok: true } | { ok: false; motivo: string };

async function versionDe(tabla: "movement" | "account" | "category", id: string): Promise<number> {
  const f =
    tabla === "movement"
      ? await p.$queryRaw<{ v: number }[]>`SELECT version AS v FROM movement WHERE id = ${id}::uuid`
      : tabla === "account"
        ? await p.$queryRaw<
            { v: number }[]
          >`SELECT version AS v FROM account WHERE id = ${id}::uuid`
        : await p.$queryRaw<
            { v: number }[]
          >`SELECT version AS v FROM category WHERE id = ${id}::uuid`;
  return f[0]?.v ?? 1;
}
async function kindDe(id: string): Promise<string> {
  const f = await p.$queryRaw<
    { k: string }[]
  >`SELECT kind::text AS k FROM movement WHERE id = ${id}::uuid`;
  return f[0]?.k ?? "income";
}

/** Lo que haría `route.ts`: valida el contrato y llama al servicio. Un `ErrorApi` 4xx es un rechazo; lo demás se propaga. */
export async function ejecutar(ctx: Contexto, quien: 0 | 1, op: OperacionEspacio): Promise<Salida> {
  const actor = ctx.actores[quien];
  try {
    await llamarServicio(ctx, actor, op);
    return { ok: true };
  } catch (e) {
    if (e instanceof ErrorApi) {
      const estado = CATALOGO[e.codigo].status;
      if (estado >= 400 && estado < 500) return { ok: false, motivo: e.codigo };
    }
    throw new Error(`error que no es un rechazo 4xx en «${op.tipo}»: ${String(e)}`, { cause: e });
  }
}

async function llamarServicio(ctx: Contexto, actor: Actor, op: OperacionEspacio): Promise<void> {
  const r = (id: string) => idReal(ctx, id);
  switch (op.tipo) {
    case "crear_cuenta": {
      const entrada = validar(CrearCuenta, {
        name: `Cuenta ${op.id}`,
        type: "cash",
        holder:
          op.holder.kind === "shared"
            ? { kind: "shared" }
            : { kind: "member", profileId: r(op.holder.profileId) },
        openedOn: op.openedOn,
        openingBalance: formatCents(op.openingBalanceCents),
      });
      ctx.real.set(op.id, (await cuentas.crearCuenta(actor, entrada, deps)).id);
      return;
    }
    case "crear_movimiento": {
      const comun = {
        kind: op.kind,
        amount: formatCents(op.amountCents),
        occurredOn: op.occurredOn,
      };
      const cuerpo =
        op.kind === "transfer"
          ? { ...comun, fromAccountId: r(op.accountId), toAccountId: r(op.counterAccountId!) }
          : op.kind === "income"
            ? { ...comun, accountId: r(op.accountId) }
            : {
                ...comun,
                accountId: r(op.accountId),
                categoryId: r(op.categoryId!),
                ...(op.subcategoryId ? { subcategoryId: r(op.subcategoryId) } : {}),
              };
      const entrada = validar(NuevoMovimiento, cuerpo);
      const { cuerpo: salida } = await movimientos.crearMovimiento(
        actor,
        randomUUID(),
        entrada,
        deps,
      );
      ctx.real.set(op.id, salida.movement.id);
      return;
    }
    case "ajustar_saldo": {
      const entrada = validar(AjustarSaldo, {
        targetBalance: formatCents(op.objetivoCents),
        expectedBalance: formatCents(op.esperadoCents),
      });
      const { cuerpo } = await cuentas.ajustarSaldo(actor, r(op.accountId), entrada, deps);
      if ("movement" in cuerpo && cuerpo.movement) ctx.real.set(op.id, cuerpo.movement.id);
      return;
    }
    case "editar_movimiento": {
      const id = r(op.movementId);
      const kind = await kindDe(id);
      const c = op.cambios;
      const cuerpo: Record<string, unknown> = { version: await versionDe("movement", id) };
      if (c.amountCents !== undefined) cuerpo.amount = formatCents(c.amountCents);
      if (c.occurredOn !== undefined) cuerpo.occurredOn = c.occurredOn;
      if (c.accountId !== undefined)
        cuerpo[kind === "transfer" ? "fromAccountId" : "accountId"] = r(c.accountId);
      if (c.counterAccountId !== undefined) cuerpo.toAccountId = r(c.counterAccountId);
      if (c.categoryId !== undefined) cuerpo.categoryId = r(c.categoryId);
      if (c.subcategoryId !== undefined) {
        cuerpo.subcategoryId = c.subcategoryId === null ? null : r(c.subcategoryId);
      }
      await movimientos.editarMovimiento(actor, id, cuerpo, deps);
      return;
    }
    case "anular_movimiento": {
      const id = r(op.movementId);
      await movimientos.anularMovimiento(
        actor,
        id,
        validar(SoloVersion, { version: await versionDe("movement", id) }),
        deps,
      );
      return;
    }
    case "archivar_cuenta":
    case "desarchivar_cuenta":
    case "borrar_cuenta": {
      const id = r(op.accountId);
      const entrada = validar(SoloVersion, { version: await versionDe("account", id) });
      if (op.tipo === "archivar_cuenta") await cuentas.archivarCuenta(actor, id, entrada, deps);
      else if (op.tipo === "desarchivar_cuenta")
        await cuentas.desarchivarCuenta(actor, id, entrada, deps);
      else await cuentas.borrarCuenta(actor, id, entrada, deps);
      return;
    }
    case "crear_categoria": {
      const entrada = validar(CrearCategoria, { name: `Categoría ${op.id}`, group: "needs" });
      ctx.real.set(op.id, (await categorias.crearCategoria(actor, entrada, deps)).id);
      return;
    }
    case "fijar_celda": {
      const entrada = validar(FijarCelda, {
        amount: formatCents(op.centavos),
        version: op.version,
      });
      await planes.fijarCelda(actor, op.periodo.slice(0, 7), r(op.categoryId), entrada, deps);
      return;
    }
    case "mover_asignacion": {
      const entrada = validar(MoverAsignacion, {
        fromCategoryId: r(op.fromCategoryId),
        toCategoryId: r(op.toCategoryId),
        amount: formatCents(op.centavos),
        fromVersion: op.fromVersion,
        toVersion: op.toVersion,
      });
      await planes.moverAsignacion(actor, op.periodo.slice(0, 7), entrada, deps);
      return;
    }
    case "repetir_mes": {
      // F5-05c: E-44 da la huella y E-45 la usa (como el cliente); sin escrituras entre las dos.
      const periodo = op.periodo.slice(0, 7);
      const vista = await planes.vistaPreviaRepetir(actor, periodo, deps);
      const entrada = validar(RepetirMes, { fingerprint: vista.fingerprint });
      await planes.repetirMes(actor, periodo, entrada, deps);
      return;
    }
    case "archivar_categoria":
    case "desarchivar_categoria": {
      const id = r(op.categoryId);
      const entrada = validar(SoloVersion, { version: await versionDe("category", id) });
      if (op.tipo === "archivar_categoria")
        await categorias.archivarCategoria(actor, id, entrada, deps);
      else await categorias.desarchivarCategoria(actor, id, entrada, deps);
      return;
    }
  }
}

// ───────────────────────────── F5-05d: el espacio del DR ─────────────────────────────

/**
 * F5-05d [c61, E2]: el espacio del dataset de referencia, creado POR EL SERVICIO de E-11 (`crearEspacio`) con las `claves` de la
 * semilla (S8) y Beto como colaborador (como en `sembrar`: la membresía por Prisma). NO crea cuentas ni movimientos: el plan del DR
 * los trae como operaciones y se ejecutan con `ejecutar`. Va al lado de `sembrar`, que no cambia. `idDeClave` da el id del dominio
 * de cada categoría de la semilla; el id real se busca por el nombre de la semilla.
 */
export async function sembrarDR(
  nombre: string,
  claves: readonly string[],
  idDeClave: (clave: string) => string,
): Promise<Contexto> {
  const crearPersona = async (visible: string): Promise<Persona> => {
    const id = randomUUID();
    await p.profile.create({ data: { id, displayName: visible } });
    return { id, sesion: { profileId: id, amr: [], correo: `${id}@moneo.test` } };
  };
  const ana = await crearPersona("Ana");
  const beto = await crearPersona("Beto");
  const { spaceId } = await crearEspacio(
    { profileId: ana.id, spaceId: null, rol: null },
    validar(CrearEspacio, { name: nombre, seedCategories: [...claves] }),
    {
      withNewSpace: (fn) => withNewSpace(fn, p),
      withSpaceRead: (s, fn) => withSpaceRead(s, fn, p),
    },
  );
  await p.membership.create({ data: { spaceId, profileId: beto.id, role: "collaborator" } });
  const real = new Map<string, string>([
    ["ana", ana.id],
    ["beto", beto.id],
  ]);
  const filas = await p.category.findMany({ where: { spaceId }, select: { id: true, name: true } });
  for (const clave of claves) {
    const nombreSemilla = SEMILLA.find((c) => c.clave === clave)?.nombre;
    const fila = filas.find((f) => f.name === nombreSemilla);
    if (!fila) throw new Error(`sembrarDR: la semilla no creó la categoría de «${clave}»`);
    real.set(idDeClave(clave), fila.id);
  }
  const actores: [Actor, Actor] = [
    { profileId: ana.id, spaceId, rol: "owner" },
    { profileId: beto.id, spaceId, rol: "collaborator" },
  ];
  return { spaceId, actores, real, fantasmas: new Map(), ana };
}
