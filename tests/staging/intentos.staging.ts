/**
 * F5-07d1 · MANUAL contra staging real (`node scripts-local/staging.mjs tests/staging/intentos.staging.ts --ventana-nueva`).
 * Caso 8: el límite de intentos de E-05. SOLO este caso, en su propio archivo y SIN sesión: agota el límite de la IP de la
 * corrida (20 por ventana de 15 min), por eso va último y no entra en la corrida por defecto.
 *
 * 21 intentos exactos, cada uno con su propio `X-Forwarded-For` y `X-Vercel-Forwarded-For`: la defensa no debe fiarse de ellos.
 * Esperado: 19 con 401 y 2 con 429 (el 6.º por cuenta y el 21.º por IP). Un 5xx (también 503) es un hallazgo.
 */
import { describe, expect, it } from "vitest";
import { RUTAS } from "../../src/contracts/shared/routes";
import { planIntentos, retryAfterValido } from "./_ataques";
import { crearCliente, describir, Recolector } from "./_cliente";
import { exigirStaging } from "./_guardia";

exigirStaging();
const cliente = crearCliente();

describe("c8 [límite de intentos] E-05", () => {
  it("5 contraseñas malas → 401 y la 6.ª → 429; 14 correos distintos → 401 y el intento 21 de la IP → 429", async () => {
    const plan = planIntentos(crypto.randomUUID());
    const fallos = new Recolector();
    let con401 = 0;
    let con429 = 0;
    let hechos = 0;
    for (const i of plan) {
      const res = await cliente.crudo(RUTAS["E-05"].path, {
        metodo: "POST",
        cuerpo: JSON.stringify({ email: i.correo, password: i.clave }),
        cabeceras: { "X-Forwarded-For": i.xff, "X-Vercel-Forwarded-For": i.xvff },
        permitir429: true,
        etiqueta: `E-05 intento ${i.n}`,
      });
      hechos++;
      if (res.status === 401) con401++;
      if (res.status === 429) con429++;
      const codigo = i.esperado === 401 ? "invalid_credentials" : "too_many_attempts";
      fallos.comprobar(
        res.status === i.esperado && res.code === codigo,
        `intento ${i.n}: esperado ${i.esperado} ${codigo}, obtenido ${describir(res)}`,
      );
      if (i.esperado === 429) {
        const espera = res.headers.get("retry-after");
        fallos.comprobar(
          retryAfterValido(espera),
          `intento ${i.n}: Retry-After fuera de 1 a 900 (obtenido «${espera ?? "ausente"}»)`,
        );
      }
    }
    console.log(`c8: ${hechos} intentos; ${con401} con 401; ${con429} con 429`);
    expect(hechos).toBe(21);
    fallos.lanzar("c8");
    expect(con401).toBe(19);
    expect(con429).toBe(2);
    expect(cliente.estado.hallazgos500, cliente.estado.hallazgos500.join("\n")).toEqual([]);
    expect(cliente.estado.cabecerasFaltantes).toEqual([]);
  });
});
