/**
 * Invariante de saldos dentro de la transacción (F5-02 caso 35, CT-08, RN-05.1, D2).
 *
 *   Σ saldos de las cuentas NO borradas (por patas, con UNION ALL) = E − Σ (gastos − reembolsos)
 *
 * con movimientos no anulados. Como PA + ΣD = E − ΣG para todo plan, esto ES RN-05.1 sin depender
 * de las asignaciones. Las dos orillas se calculan por separado a propósito: los saldos suman las
 * dos patas de cada transferencia; E suma aperturas + ingresos + ajustes con signo. Si una pata cae
 * en una cuenta borrada, o alguien tocó un dato fuera de la API, no cuadran y la transacción se
 * deshace (500 `internal`, sin escribir nada).
 *
 * Solo corre si `MONEO_INVARIANTE_TX=1` (pruebas y staging). Está apagada por omisión: si un error de
 * la propia consulta bloqueara todas las escrituras, sería en producción. Se revisa en G6.
 * Nada de esto se registra: ni montos ni ids salen en el error.
 */
import type { Tx } from "./locks";

/** Se lee del entorno en cada llamada: las pruebas lo encienden y apagan sin recargar la configuración. */
export function invarianteActivo(env: Record<string, string | undefined> = process.env): boolean {
  return env.MONEO_INVARIANTE_TX?.trim() === "1";
}

/**
 * Un invariante roto es un error INESPERADO a propósito (C2 de F5-02): `manejar()` lo vuelve 500
 * `internal` y lo reporta a Sentry por el camino de siempre (un `ErrorApi` se trata como esperado y
 * no se reportaría). El nombre de la clase es lo único que viaja (`errorCode`); ni el mensaje ni
 * el log llevan montos, ids ni las dos sumas.
 */
export class ErrorInvarianteSaldos extends Error {
  constructor() {
    super("invariante_saldos");
    this.name = "ErrorInvarianteSaldos";
  }
}

export type SumasInvariante = { readonly sumaSaldos: bigint; readonly esperado: bigint };

/** Las dos orillas de la igualdad, como `bigint` (`SUM(...)::bigint`). */
export async function sumasDelInvariante(tx: Tx, spaceId: string): Promise<SumasInvariante> {
  const filas = await tx.$queryRaw<{ suma_saldos: bigint; esperado: bigint }[]>`
    WITH cuentas AS (
      SELECT id, opening_balance_cents FROM account
      WHERE space_id = ${spaceId}::uuid AND deleted_at IS NULL
    ),
    patas AS (
      SELECT account_id AS cuenta,
             CASE WHEN kind = 'transfer' OR direction = 'outflow' THEN -amount_cents ELSE amount_cents END AS efecto
        FROM movement WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL
      UNION ALL
      SELECT counter_account_id AS cuenta, amount_cents AS efecto
        FROM movement
       WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL AND counter_account_id IS NOT NULL
    ),
    vivos AS (
      SELECT kind, direction, amount_cents FROM movement
      WHERE space_id = ${spaceId}::uuid AND voided_at IS NULL
    )
    SELECT
      (COALESCE((SELECT SUM(opening_balance_cents) FROM cuentas), 0)
       + COALESCE((SELECT SUM(efecto) FROM patas WHERE cuenta IN (SELECT id FROM cuentas)), 0))::bigint AS suma_saldos,
      (COALESCE((SELECT SUM(opening_balance_cents) FROM cuentas), 0)
       + COALESCE((SELECT SUM(amount_cents) FROM vivos WHERE kind = 'income'), 0)
       + COALESCE((SELECT SUM(CASE WHEN direction = 'outflow' THEN -amount_cents ELSE amount_cents END)
                     FROM vivos WHERE kind IN ('balance_adjustment', 'closing_adjustment')), 0)
       - COALESCE((SELECT SUM(CASE WHEN kind = 'expense' THEN amount_cents
                                    WHEN kind = 'refund' THEN -amount_cents ELSE 0 END) FROM vivos), 0))::bigint AS esperado`;
  const f = filas[0];
  if (!f) throw new ErrorInvarianteSaldos();
  return { sumaSaldos: f.suma_saldos, esperado: f.esperado };
}

/** Lanza `ErrorInvarianteSaldos` si no cuadra: la transacción de `withSpaceLock` se deshace. */
export async function verificarInvariante(tx: Tx, spaceId: string): Promise<void> {
  const { sumaSaldos, esperado } = await sumasDelInvariante(tx, spaceId);
  if (sumaSaldos !== esperado) throw new ErrorInvarianteSaldos();
}
