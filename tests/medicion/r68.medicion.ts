/**
 * F5-05d [c63] · R68: el costo de `verificarInvariante` por escritura con el DR. 100 gastos por el servicio de E-29 en el espacio 1,
 * periodo actual, montos pequeños en una categoría con fondos, ALTERNADOS: los impares con `MONEO_INVARIANTE_TX=1`, los pares sin
 * él (`invarianteActivo` lee `process.env` en cada llamada; se restaura en `finally`). Cada impar con el par que le sigue forma un
 * par (con − sin): 50 pares. Reporta p50 y p95 de cada grupo y de la diferencia.
 *
 * Los 100 gastos QUEDAN ESCRITOS en el espacio 1 (no se borran). Corre DESPUÉS de `e41.medicion.ts`, nunca antes.
 *
 *   node scripts-local/pruebas.mjs test:medicion tests/medicion/r68.medicion.ts --reporter=verbose
 *
 * Sin calentamiento propio (no puede haber más de 100 escrituras): la conexión ya está caliente por la lectura del plan que elige
 * la categoría. El impar va siempre primero en su par; es el orden que pide la orden.
 */
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/shared/auth/politica";
import {
  SEMILLA_ESPACIO_1,
  ahoraTexto,
  buscarDR,
  conectar,
  guardarSalida,
  memoriaLibreMB,
  nombreDelDR,
  prepararEntorno,
} from "./_entorno";
import { contar, verificarP1 } from "./_verificaciones";
import { percentil } from "./estadistica";

type Servicios = typeof import("../integration/api/_servicios");

const GASTOS = 100;
const MONTO = "5.00";
const FECHA = "2026-11-15";

let S: Servicios;
let dueno: pg.Client;
let actor: Actor;
const resultados: Record<string, unknown> = { inicio: ahoraTexto() };

/** `1234.56` → centavos. */
const aCentavos = (texto: string): bigint => BigInt(texto.replace(".", ""));

beforeAll(async () => {
  // La guardia (D10) ANTES de crear cualquier cliente. El invariante tiene que estar apagado al arrancar; R68 lo enciende por su cuenta.
  const { dueno: urlDueno } = prepararEntorno({ dueno: true });
  dueno = await conectar(urlDueno!);
  S = await import("../integration/api/_servicios");
  const { fijarReloj } = await import("@/server/shared/reloj");
  fijarReloj(() => S.AHORA_APP);
  const dr = await buscarDR(dueno, SEMILLA_ESPACIO_1);
  if (!dr)
    throw new Error(`No existe «${nombreDelDR(SEMILLA_ESPACIO_1)}»: corre antes dr.medicion.ts.`);
  actor = { profileId: dr.anaId, spaceId: dr.spaceId, rol: "owner" };
  await S.p.$queryRaw`SELECT 1`;
}, 120_000);

afterAll(async () => {
  guardarSalida("r68-resultados.json", resultados);
  await dueno?.end();
  await S?.p.$disconnect();
});

describe("F5-05d [c63] R68: costo del invariante por escritura", () => {
  it(`c63 ${GASTOS} gastos alternados (impares CON invariante, pares SIN) y la diferencia pareada`, async () => {
    const planes = await import("@/server/plan/plan.service");
    const movimientos = await import("@/server/movements/movements.service");
    const { NuevoMovimiento } = await import("@/contracts/movements");
    const { validar } = await import("@/server/shared/http/validar");

    // Una categoría con fondos: la activa de 2026-11 con más disponible.
    const plan = await planes.leerPlan(actor, "2026-11", S.deps);
    const candidatas = plan.groups.flatMap((g) => g.categories).filter((c) => !c.archived);
    const categoria = candidatas.reduce((mejor, c) =>
      aCentavos(c.available) > aCentavos(mejor.available) ? c : mejor,
    );
    expect(aCentavos(categoria.available) > 0n, "la categoría elegida tiene fondos").toBe(true);
    const cuenta = await dueno.query<{ id: string }>(
      "SELECT id FROM account WHERE space_id = $1 AND archived_at IS NULL AND deleted_at IS NULL ORDER BY name LIMIT 1",
      [actor.spaceId],
    );
    const accountId = cuenta.rows[0]!.id;
    const antes = await contar(dueno, actor.spaceId!);

    const original = process.env.MONEO_INVARIANTE_TX;
    const con: number[] = [];
    const sin: number[] = [];
    const memoriaAntes = memoriaLibreMB();
    try {
      for (let i = 1; i <= GASTOS; i++) {
        const conInvariante = i % 2 === 1;
        if (conInvariante) process.env.MONEO_INVARIANTE_TX = "1";
        else delete process.env.MONEO_INVARIANTE_TX;
        const entrada = validar(NuevoMovimiento, {
          kind: "expense",
          amount: MONTO,
          occurredOn: FECHA,
          accountId,
          categoryId: categoria.id,
        });
        const a = performance.now();
        await movimientos.crearMovimiento(actor, randomUUID(), entrada, S.deps);
        (conInvariante ? con : sin).push(performance.now() - a);
      }
    } finally {
      if (original === undefined) delete process.env.MONEO_INVARIANTE_TX;
      else process.env.MONEO_INVARIANTE_TX = original;
    }

    expect(con).toHaveLength(GASTOS / 2);
    expect(sin).toHaveLength(GASTOS / 2);
    const diferencias = con.map((c, k) => c - sin[k]!);
    const resumen = (xs: number[]) => ({
      p50: percentil(xs, 50),
      p95: percentil(xs, 95),
      n: xs.length,
    });
    const despues = await contar(dueno, actor.spaceId!);
    const p1 = await verificarP1(dueno, actor.spaceId!, "2026-11-01", "2026-12-01");
    resultados.categoria = categoria.id;
    resultados.conInvarianteMs = resumen(con);
    resultados.sinInvarianteMs = resumen(sin);
    resultados.diferenciaPareadaMs = resumen(diferencias);
    resultados.diferencias = diferencias;
    resultados.conteosAntes = antes;
    resultados.conteosDespues = despues;
    resultados.p1Despues = p1;
    resultados.memoriaLibreAntesMB = memoriaAntes;
    resultados.memoriaLibreDespuesMB = memoriaLibreMB();
    resultados.nota =
      "Los 100 gastos quedan escritos en el espacio 1 (categoría con fondos, 2026-11-15, 5,00 cada uno).";
    resultados.fin = ahoraTexto();
    console.info(
      `[R68] con ${JSON.stringify(resumen(con))} · sin ${JSON.stringify(resumen(sin))} · diferencia ${JSON.stringify(resumen(diferencias))}`,
    );

    expect(despues.movimientos - antes.movimientos).toBe(GASTOS);
    expect(p1.diferencia, "P-1 sigue en pie tras los 100 gastos").toBe(0n);
    expect(process.env.MONEO_INVARIANTE_TX).toBe(original);
  });
});
