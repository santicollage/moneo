/**
 * F4-03d · Los tiempos límite del rol `moneo_app` (M-4, R44) están puestos Y funcionan.
 * No usa el mundo de prueba: los bloqueos son advisory (no hacen falta filas) y nada se escribe.
 * La prueba contra el pooler real (6543) y el proceso cortado son manuales: tests/pooler-real.
 *
 * R79: los tiempos se miden en la base (`pg_stat_activity`, `clock_timestamp()`), no con relojes de
 * Node, y se espera por sondeo con plazo, nunca con sueños de duración fija.
 */
import pg from "pg";
import { describe, expect, it } from "vitest";
import { CODIGOS_TIEMPO, TIEMPOS_ROL } from "@/server/shared/db/tiempos";
import { hasta } from "../api/_carrera";
import { conexiones } from "./_conexion";

const { app, dueno } = conexiones();
const s = (ms: number) => `${ms / 1000}s`;
const codigo = (e: unknown) => (e as { code?: string }).code ?? String(e);
const SONDEO_MS = 100;
const dormirSondeo = () => new Promise((r) => setTimeout(r, SONDEO_MS));

describe("F4-03d tiempos del rol", () => {
  it("el rol tiene exactamente los tres tiempos del catálogo y la zona UTC (F5-07d3)", async () => {
    const r = await dueno.query<{ setconfig: string[] }>(
      `SELECT setconfig FROM pg_db_role_setting WHERE setrole = 'moneo_app'::regrole`,
    );
    const todos = r.rows.flatMap((f) => f.setconfig).sort();
    expect(todos).toEqual(
      [
        `idle_in_transaction_session_timeout=${s(TIEMPOS_ROL.idleInTransactionMs)}`,
        `lock_timeout=${s(TIEMPOS_ROL.lockTimeoutMs)}`,
        `statement_timeout=${s(TIEMPOS_ROL.statementTimeoutMs)}`,
        // F5-07d3 [c17]: Postgres guarda `timezone = 'UTC'` como `TimeZone=UTC`.
        "TimeZone=UTC",
      ].sort(),
    );
  });

  it("una conexión nueva de moneo_app arranca con esos valores", async () => {
    const r = await app.query<Record<string, string>>(
      `SELECT current_setting('lock_timeout') AS lock,
              current_setting('statement_timeout') AS sentencia,
              current_setting('idle_in_transaction_session_timeout') AS inactivo`,
    );
    expect(r.rows[0]).toEqual({
      lock: s(TIEMPOS_ROL.lockTimeoutMs),
      sentencia: s(TIEMPOS_ROL.statementTimeoutMs),
      inactivo: s(TIEMPOS_ROL.idleInTransactionMs),
    });
  });

  it("M-4 lock_timeout: la espera por un bloqueo vence a los 5 s con 55P03 (medido en la base)", async () => {
    const a = await app.connect();
    const b = await app.connect();
    // `a` (con su BEGIN) y `b` (transacción abortada tras el 55P03) quedan "idle in transaction": el rol
    // las mata a los 10 s. Es lo esperado; sin listener, Node lo trataría como excepción no capturada.
    a.on("error", () => undefined);
    b.on("error", () => undefined);
    try {
      await a.query("BEGIN");
      await a.query("SELECT pg_advisory_xact_lock(4303)");
      await b.query("BEGIN");
      const pidB = (await b.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;

      const ini = performance.now();
      const espera = await b.query("SELECT pg_advisory_xact_lock(4303)").then(
        () => "obtenido",
        (e: unknown) => codigo(e),
      );
      expect(espera).toBe(CODIGOS_TIEMPO.lockNoDisponible);

      // `state_change` es el fin de la sentencia que esperó el bloqueo; `query_start`, su inicio.
      const r = await dueno.query<{ ms: number; state: string }>(
        `SELECT (EXTRACT(EPOCH FROM state_change - query_start) * 1000)::int AS ms, state
           FROM pg_stat_activity WHERE pid = $1`,
        [pidB],
      );
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0]!.state).toBe("idle in transaction (aborted)");
      const ms = r.rows[0]!.ms;
      // Diagnóstico de tiempos (R79): se ve con --reporter=default --disableConsoleIntercept
      console.log(
        "R79",
        JSON.stringify({
          prueba: "M-4",
          pid: pidB,
          msBase: ms,
          msCliente: Math.round(performance.now() - ini),
        }),
      );
      expect(ms).toBeGreaterThanOrEqual(TIEMPOS_ROL.lockTimeoutMs);
      expect(ms).toBeLessThan(TIEMPOS_ROL.lockTimeoutMs + 1_000);
    } finally {
      await a.query("ROLLBACK").catch(() => undefined);
      await b.query("ROLLBACK").catch(() => undefined);
      a.release();
      b.release(true);
    }
  });

  it("R44 idle_in_transaction: la base cierra la conexión inactiva a los 10 s con 25P03 (medido en la base)", async () => {
    // Cliente propio: el pool del arnés tiene max 2. `conexiones()` ya comprobó que la URL es local.
    const inactiva = new pg.Client({ connectionString: process.env.TEST_APP_DATABASE_URL });
    // El listener resuelve con el código que la base mandó (FATAL 25P03) cuando el cliente lo procesa.
    const fatal = new Promise<string>((resolver) => {
      inactiva.on("error", (e) => resolver(codigo(e)));
    });
    await inactiva.connect();
    try {
      await inactiva.query("BEGIN");
      await inactiva.query("SELECT 1");
      const pid = (await inactiva.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!
        .pid;

      // `state_change` queda en el fin de la última sentencia de `inactiva`; a partir de ahí corren los 10 s.
      const ini = await dueno.query<{ state: string; desde: string }>(
        `SELECT state, state_change::text AS desde FROM pg_stat_activity WHERE pid = $1`,
        [pid],
      );
      expect(ini.rows).toHaveLength(1);
      expect(ini.rows[0]!.state).toBe("idle in transaction");
      const desde = ini.rows[0]!.desde;

      // Sondeo con plazo: la duración es la de la base (clock_timestamp() del primer sondeo sin sesión
      // menos state_change), sin relojes de Node.
      let ms: number | null = null;
      const iniCliente = performance.now();
      await hasta(async () => {
        const r = await dueno.query<{ ms: number; vive: boolean }>(
          `SELECT (EXTRACT(EPOCH FROM clock_timestamp() - $2::timestamptz) * 1000)::int AS ms,
                  EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid = $1) AS vive`,
          [pid, desde],
        );
        if (r.rows[0]!.vive) {
          await dormirSondeo();
          return false;
        }
        ms = r.rows[0]!.ms;
        return true;
      }, TIEMPOS_ROL.idleInTransactionMs + 3_000).catch((err: unknown) => {
        // Solo el plazo vencido de hasta() es «la base no cerró»; cualquier otro error (p. ej. un
        // fallo de SQL de dueno) se relanza tal cual.
        if (err instanceof Error && err.message === "la condición no se cumplió a tiempo") {
          throw new Error("la base no cerró la conexión inactiva dentro del plazo (R44)");
        }
        throw err;
      });
      // Diagnóstico de tiempos (R79): se ve con --reporter=default --disableConsoleIntercept
      console.log(
        "R79",
        JSON.stringify({
          prueba: "R44",
          pid,
          msBase: ms,
          msCliente: Math.round(performance.now() - iniCliente),
        }),
      );
      expect(ms).not.toBeNull();
      expect(ms!).toBeGreaterThanOrEqual(TIEMPOS_ROL.idleInTransactionMs);
      expect(ms!).toBeLessThan(TIEMPOS_ROL.idleInTransactionMs + 1_000);

      // El cliente se entera del FATAL con su propio ritmo: se espera el evento con un tope, no un sueño.
      let tope: NodeJS.Timeout | undefined;
      const recibido = await Promise.race([
        fatal,
        new Promise<string>((r) => {
          tope = setTimeout(() => r("sin-evento"), 3_000);
        }),
      ]).finally(() => clearTimeout(tope));
      expect(recibido).toBe(CODIGOS_TIEMPO.inactivoEnTransaccion);
      await expect(inactiva.query("SELECT 1")).rejects.toBeDefined();
    } finally {
      await inactiva.end().catch(() => undefined);
    }
  });
});
