/**
 * Captura de las sentencias SQL que ejecuta una llamada de la app (F5-05d, c62 y c64). Dos formas, que se cruzan:
 *   · `proxearTx`: un `Proxy` sobre `tx` (como en c17) que cuenta cada `$queryRaw`/`$executeRaw` y cada llamada a un modelo de Prisma;
 *   · `capturarEnElCable`: parchea `pg.Client.prototype.query` mientras dura la llamada y anota el TEXTO y los valores reales de cada
 *     sentencia que sale hacia Postgres (incluidas las que Prisma genera para `findMany`). De ahí salen los `EXPLAIN`.
 * El parche se quita siempre (`finally`). Se usa SOLO en una lectura instrumentada, nunca dentro de una serie cronometrada.
 */
import pg from "pg";
import type { Tx } from "@/server/shared/db/locks";

export type Sentencia = { texto: string; valores: unknown[] };

type Consulta = (this: pg.Client, ...args: unknown[]) => unknown;

export async function capturarEnElCable<T>(
  fn: () => Promise<T>,
): Promise<{ resultado: T; sentencias: Sentencia[] }> {
  const proto = pg.Client.prototype as unknown as { query: Consulta };
  const original = proto.query;
  const sentencias: Sentencia[] = [];
  proto.query = function (this: pg.Client, ...args: unknown[]) {
    const a0 = args[0];
    if (typeof a0 === "string") {
      sentencias.push({ texto: a0, valores: Array.isArray(args[1]) ? (args[1] as unknown[]) : [] });
    } else if (a0 !== null && typeof a0 === "object" && "text" in a0) {
      const c = a0 as { text: string; values?: unknown[] };
      sentencias.push({ texto: c.text, valores: c.values ?? [] });
    }
    return original.apply(this, args);
  };
  try {
    const resultado = await fn();
    return { resultado, sentencias };
  } finally {
    proto.query = original;
  }
}

/** Las que sirven para dar estructura a la transacción (no son «lo que ejecuta E-41»). */
export const esEstructural = (texto: string): boolean =>
  /^\s*(BEGIN|COMMIT|ROLLBACK|SET\s+TRANSACTION|START\s+TRANSACTION)\b/i.test(texto);

export type LlamadaProxy = { via: "queryRaw" | "executeRaw" | "modelo"; detalle: string };

/** Un `Proxy` sobre `tx` que anota cada llamada en `registro` y las deja pasar tal cual. */
export function proxearTx(tx: Tx, registro: LlamadaProxy[]): Tx {
  const crudo = new Set(["$queryRaw", "$executeRaw", "$queryRawUnsafe", "$executeRawUnsafe"]);
  return new Proxy(tx, {
    get(obj, k, receptor) {
      const valor = Reflect.get(obj, k, receptor) as unknown;
      if (typeof k === "string" && crudo.has(k) && typeof valor === "function") {
        return (...args: unknown[]) => {
          registro.push({ via: k.includes("query") ? "queryRaw" : "executeRaw", detalle: k });
          return (valor as (...a: unknown[]) => unknown).apply(obj, args);
        };
      }
      if (
        typeof k === "string" &&
        !k.startsWith("$") &&
        valor !== null &&
        typeof valor === "object"
      ) {
        // Un modelo de Prisma (`tx.membership`): cada método que se llame es una consulta.
        return new Proxy(valor as object, {
          get(m, metodo, r2) {
            const f = Reflect.get(m, metodo, r2) as unknown;
            if (typeof f !== "function") return f;
            return (...args: unknown[]) => {
              registro.push({ via: "modelo", detalle: `${k}.${String(metodo)}` });
              return (f as (...a: unknown[]) => unknown).apply(m, args);
            };
          },
        });
      }
      return valor;
    },
  });
}
