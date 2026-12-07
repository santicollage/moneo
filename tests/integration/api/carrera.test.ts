/**
 * Diagnóstico de `carrera()` (heredado del fix R84, F5-05c): si vence el plazo de la espera, el error lleva `esperandoA`, el
 * tiempo transcurrido (con `Date.now()` y con `performance.now()`) y, por cada `client backend`, su pid, estado, evento de
 * espera y quién lo bloquea. Una carrera cuyo pedido NUNCA espera el bloqueo (resuelve solo) tiene que vencer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/server/shared/db/generated/client";
import { fijarVerificador } from "@/server/shared/auth/sesion";
import { carrera } from "./_carrera";
import { buildWorld, clientePrueba, type Mundo } from "./_mundo";

let p: PrismaClient;
let m: Mundo;

beforeAll(async () => {
  p = clientePrueba();
  m = await buildWorld(p);
}, 60_000);
afterAll(async () => {
  fijarVerificador(undefined);
  await p.$disconnect();
});

describe("carrera(): diagnóstico al vencer el plazo", () => {
  it("R84 [diag] un pedido que nunca espera el bloqueo vence con esperandoA = 0 y las filas de pg_stat_activity", async () => {
    // El pedido resuelve solo (no toca el bloqueo del espacio): `esperandoA` se queda en 0 y el plazo de 2 s vence.
    const pedido = () => Promise.resolve(new Response(null, { status: 204 }));
    const error = await carrera(p, m, [pedido], {}).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    const texto = (error as Error).message;
    expect(texto).toMatch(/esperandoA = 0\b/);
    expect(texto).toMatch(/Date\.now\(\) \d+ ms, performance\.now\(\) \d+ ms/);
    // Al menos una fila de diagnóstico: la conexión que retiene el bloqueo (`pid=… state=… wait=…/… bloqueado_por=[…]`).
    expect(texto).toMatch(/pid=\d+ state=\S+ wait=\S+\/\S+ bloqueado_por=\[[\d,]*\]/);
    // La conexión que retiene el bloqueo aparece (`idle in transaction`), no solo la de la consulta de diagnóstico.
    expect(texto).toMatch(/pid=\d+ state=idle in transaction /);
    // Sin la columna `query`: ningún texto de consultas en el mensaje.
    expect(texto).not.toMatch(/SELECT|INSERT|UPDATE/);
    // El error original se conserva como causa.
    expect(((error as Error).cause as Error).message).toBe("la condición no se cumplió a tiempo");
  });
});
