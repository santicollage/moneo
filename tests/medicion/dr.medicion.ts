/**
 * F5-05d [c61] · Carga del DR en Supabase LOCAL, POR LOS SERVICIOS (E2), con el invariante APAGADO, y sus medidas:
 *   · crea el espacio por el servicio de E-11 con las 20 claves y ejecuta cada operación del plan con `ejecutar` del runner;
 *   · si ya existe un espacio con ese nombre NO vuelve a cargar: lo reutiliza solo si sus conteos coinciden EXACTAMENTE con los
 *     del plan; si no, PARA y pregunta (no borra nada);
 *   · si un servicio rechaza una operación del plan, falla con el índice, el tipo y el código (es un fallo del plan);
 *   · después, como dueño: ANALYZE, conteos exactos, P-1 y P-5 por SQL, y el tamaño antes y después.
 *
 *   node scripts-local/pruebas.mjs test:medicion tests/medicion/dr.medicion.ts --reporter=verbose
 *
 * Solo contra la base local (D10): la guardia corre antes de crear cualquier cliente.
 */
import { performance } from "node:perf_hooks";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aplicarOperacion, type EstadoEspacio, type OperacionEspacio } from "@/domain/espacio";
import {
  CLAVES_SEMILLA_DR,
  CUENTAS_TARJETA_DR,
  VOLUMENES_DR,
  estadoInicialDR,
  huellaPlan,
  idCategoriaSemilla,
  planDR,
} from "./dr";
import {
  SEMILLA_ESPACIO_1,
  SEMILLA_ESPACIO_2,
  ahoraTexto,
  buscarDR,
  conectar,
  guardarSalida,
  memoriaLibreMB,
  nombreDelDR,
  prepararEntorno,
} from "./_entorno";
import {
  contar,
  esperadosDelPlan,
  medirTamanos,
  restarTamanos,
  verificarP1,
  verificarP5,
  type Conteos,
  type Tamanos,
} from "./_verificaciones";

type Servicios = typeof import("../integration/api/_servicios");

const LIMITE_CARGA_MS = 45 * 60 * 1000;
const PERIODO_ACTUAL = "2026-11-01";
const PERIODO_SIGUIENTE = "2026-12-01";
const BYTES_500_MB = 500n * 1024n * 1024n;

let S: Servicios;
let dueno: pg.Client;

type EspacioCargado = {
  semilla: number;
  nombre: string;
  spaceId: string;
  huella: string;
  operaciones: number;
  reutilizado: boolean;
  segundos: number | null;
  conteos: Conteos;
  esperados: Omit<Conteos, "auditoria">;
};
const cargados: EspacioCargado[] = [];
const tamanos: Record<string, Tamanos> = {};
const resultados: Record<string, unknown> = { inicio: ahoraTexto() };

/** El plan entero contra el dominio: lo que debe quedar en la base. */
function estadoFinalDelPlan(ops: readonly OperacionEspacio[]): EstadoEspacio {
  let estado = estadoInicialDR();
  for (const [i, op] of ops.entries()) {
    const r = aplicarOperacion(estado, op);
    if (!r.ok)
      throw new Error(
        `El plan no es válido: la operación ${i} (${op.tipo}) se rechaza (${r.motivo}).`,
      );
    estado = r.estado;
  }
  return estado;
}

async function marcarTarjetas(ctx: Awaited<ReturnType<Servicios["sembrarDR"]>>): Promise<void> {
  const cuentas = await import("@/server/accounts/accounts.service");
  const { EditarCuenta } = await import("@/contracts/accounts");
  const { validar } = await import("@/server/shared/http/validar");
  for (const id of CUENTAS_TARJETA_DR) {
    const real = ctx.real.get(id)!;
    const fila = await S.p.account.findUniqueOrThrow({
      where: { id: real },
      select: { version: true },
    });
    await cuentas.editarCuenta(
      ctx.actores[0],
      real,
      validar(EditarCuenta, { type: "credit_card", version: fila.version }),
      S.deps,
    );
  }
}

async function cargarEspacio(semilla: number): Promise<EspacioCargado> {
  const nombre = nombreDelDR(semilla);
  const ops = planDR(semilla);
  const huella = huellaPlan(ops);
  const esperados = esperadosDelPlan(estadoFinalDelPlan(ops));
  expect(esperados.movimientos).toBe(VOLUMENES_DR.movimientos);
  expect(esperados.celdas).toBe(VOLUMENES_DR.celdas);

  const existente = await buscarDR(dueno, semilla);
  if (existente) {
    const conteos = await contar(dueno, existente.spaceId);
    const { auditoria: _ignorada, ...sinAuditoria } = conteos;
    void _ignorada;
    if (JSON.stringify(sinAuditoria) !== JSON.stringify(esperados)) {
      throw new Error(
        `PARAR Y PREGUNTAR: ya existe «${nombre}» pero sus conteos no coinciden con los del plan ` +
          `(base ${JSON.stringify(sinAuditoria)} · plan ${JSON.stringify(esperados)}). ` +
          "Parece una carga cortada a mitad. No reutilizo el espacio ni borro nada.",
      );
    }
    console.info(`[DR] «${nombre}» ya estaba cargado con los conteos del plan: se reutiliza.`);
    return {
      semilla,
      nombre,
      spaceId: existente.spaceId,
      huella,
      operaciones: ops.length,
      reutilizado: true,
      segundos: null,
      conteos,
      esperados,
    };
  }

  const inicio = performance.now();
  const ctx = await S.sembrarDR(nombre, CLAVES_SEMILLA_DR, idCategoriaSemilla);
  const ultimaCuenta = ops.map((o) => o.tipo).lastIndexOf("crear_cuenta");
  for (const [i, op] of ops.entries()) {
    if (performance.now() - inicio > LIMITE_CARGA_MS) {
      throw new Error(
        `PARAR Y PREGUNTAR: la carga de «${nombre}» pasó de 45 minutos (va en la operación ${i} de ${ops.length}). ` +
          "Queda a medias; no se borra nada.",
      );
    }
    try {
      const r = await S.ejecutar(ctx, 0, op);
      if (!r.ok) {
        throw new Error(`el servicio rechazó la operación del plan con el código «${r.motivo}»`);
      }
    } catch (e) {
      throw new Error(
        `Carga de «${nombre}»: falló la operación ${i} de ${ops.length} (${op.tipo}): ${String(e)}`,
        {
          cause: e,
        },
      );
    }
    if (i === ultimaCuenta) await marcarTarjetas(ctx);
    if ((i + 1) % 1000 === 0) {
      const s = (performance.now() - inicio) / 1000;
      console.info(
        `[DR] «${nombre}»: ${i + 1}/${ops.length} operaciones · ${s.toFixed(0)} s · ${((i + 1) / s).toFixed(1)} op/s · ` +
          `memoria libre ${memoriaLibreMB()} MB`,
      );
    }
  }
  const segundos = (performance.now() - inicio) / 1000;
  await dueno.query("ANALYZE");
  return {
    semilla,
    nombre,
    spaceId: ctx.spaceId,
    huella,
    operaciones: ops.length,
    reutilizado: false,
    segundos,
    conteos: await contar(dueno, ctx.spaceId),
    esperados,
  };
}

beforeAll(async () => {
  // La guardia (D10) ANTES de crear cualquier cliente: ni `pg` ni Prisma.
  const { dueno: urlDueno } = prepararEntorno({ dueno: true });
  dueno = await conectar(urlDueno!);
  S = await import("../integration/api/_servicios");
  await S.p.$queryRaw`SELECT 1`; // calienta el pool de la app
  resultados.memoriaLibreInicioMB = memoriaLibreMB();
}, 120_000);

afterAll(async () => {
  guardarSalida("dr-resultados.json", resultados);
  await dueno?.end();
  await S?.p.$disconnect();
});

describe("F5-05d [c61] DR: carga por los servicios y medidas", () => {
  it("c61 tamaño ANTES de cargar (pg_database_size y pg_total_relation_size por tabla de public)", async () => {
    tamanos.antes = await medirTamanos(dueno);
    resultados.tamanoAntes = tamanos.antes;
    console.info(`[DR] base antes de cargar: ${tamanos.antes.baseBytes} bytes`);
  });

  it("c61 carga el espacio 1 (semilla 1) por los servicios", async () => {
    const e = await cargarEspacio(SEMILLA_ESPACIO_1);
    cargados.push(e);
    tamanos.despuesEspacio1 = await medirTamanos(dueno);
    resultados.espacio1 = e;
    resultados.tamanoDespuesEspacio1 = tamanos.despuesEspacio1;
    guardarSalida("dr-resultados.json", resultados);
    const { auditoria: _a, ...sin } = e.conteos;
    void _a;
    expect(sin).toEqual(e.esperados);
  });

  it("c61 E4: carga el espacio 2 (otra semilla, los mismos volúmenes) por los servicios", async () => {
    const e = await cargarEspacio(SEMILLA_ESPACIO_2);
    cargados.push(e);
    expect(e.huella).not.toBe(cargados[0]!.huella);
    tamanos.despues = await medirTamanos(dueno);
    resultados.espacio2 = e;
    resultados.tamanoDespues = tamanos.despues;
    guardarSalida("dr-resultados.json", resultados);
    const { auditoria: _a, ...sin } = e.conteos;
    void _a;
    expect(sin).toEqual(e.esperados);
  });

  it("c61 P-1 y P-5 por SQL en cada espacio (escritos en este archivo, no por la respuesta de un servicio)", async () => {
    const verificaciones: Record<string, unknown> = {};
    for (const e of cargados) {
      const p1 = await verificarP1(dueno, e.spaceId, PERIODO_ACTUAL, PERIODO_SIGUIENTE);
      const p5 = await verificarP5(dueno, e.spaceId);
      verificaciones[e.nombre] = { p1, p5 };
      expect(p1.diferencia, `P-1 de ${e.nombre}`).toBe(0n);
      expect(p5.conSaldoDistintoDeCero, `P-5 de ${e.nombre}`).toEqual([]);
    }
    resultados.verificaciones = verificaciones;
  });

  it("c61 tamaño DESPUÉS: delta total y por tabla, bytes por movimiento y el delta de un espacio como % de 500 MB", async () => {
    const antes = tamanos.antes!;
    const despues = tamanos.despues ?? (await medirTamanos(dueno));
    const delta = restarTamanos(despues, antes);
    const movimientos = BigInt(cargados.reduce((s, e) => s + e.conteos.movimientos, 0));
    const deltaEspacio1 = restarTamanos(tamanos.despuesEspacio1 ?? despues, antes).totalBytes;
    const deltaEspacio2 = restarTamanos(despues, tamanos.despuesEspacio1 ?? antes).totalBytes;
    const porCien = (bytes: bigint) => Number((bytes * 10_000n) / BYTES_500_MB) / 100;
    const resumen = {
      reutilizado: cargados.some((e) => e.reutilizado),
      deltaTotalBytes: delta.totalBytes,
      deltaPorTabla: delta.porTabla,
      movimientosDeLosDosEspacios: movimientos,
      bytesPorMovimiento: movimientos > 0n ? Number(delta.totalBytes) / Number(movimientos) : null,
      deltaEspacio1Bytes: deltaEspacio1,
      deltaEspacio2Bytes: deltaEspacio2,
      porcientoDe500MB_espacio1: porCien(deltaEspacio1),
      porcientoDe500MB_espacio2: porCien(deltaEspacio2),
    };
    resultados.tamano = resumen;
    resultados.fin = ahoraTexto();
    resultados.memoriaLibreFinMB = memoriaLibreMB();
    console.info(
      `[DR] tamaño: ${JSON.stringify(resumen, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v))}`,
    );
    expect(delta.totalBytes > 0n).toBe(true);
  });
});
