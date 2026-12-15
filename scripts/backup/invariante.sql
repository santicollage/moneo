-- Moneo · RN-05.1 por SQL, para todos los espacios (F5-07c; runbook R-5, «capa M»). SOLO LECTURA, como `postgres`.
--
-- La misma igualdad de src/server/shared/db/invariante.ts y entrada.ts, espacio por espacio:
--   Σ saldos de las cuentas NO borradas (saldo inicial + patas de los movimientos no anulados)
--     = E − Σ (gastos − reembolsos)
--   con E = Σ saldo inicial de las cuentas NO borradas + Σ ingresos + Σ ajustes con signo (sin anulados).
-- Las dos orillas se calculan por separado a propósito: si una cuenta con movimientos aparece borrada, o alguien
-- tocó un dato fuera de la API, no cuadran.
--
-- Imprime UNA fila: `RESUMEN ok`, `RESUMEN FALLA` o, con 0 espacios, `RESUMEN SIN DATOS` (no prueba nada),
-- con el número de espacios revisados y de descuadrados. Sin montos ni ids.
-- Compatible con `scripts/supabase-real/correr-sql.sh <archivo> hook`: SIN DATOS y FALLA salen con código ≠ 0.
\set ON_ERROR_STOP 1
SET default_transaction_read_only = on;

WITH por_espacio AS (
  SELECT
    (COALESCE((SELECT SUM(a.opening_balance_cents) FROM public.account a
                WHERE a.space_id = s.id AND a.deleted_at IS NULL), 0)
     + COALESCE((SELECT SUM(CASE WHEN m.kind = 'transfer' OR m.direction = 'outflow' THEN -m.amount_cents ELSE m.amount_cents END)
                   FROM public.movement m
                  WHERE m.space_id = s.id AND m.voided_at IS NULL
                    AND m.account_id IN (SELECT a.id FROM public.account a WHERE a.space_id = s.id AND a.deleted_at IS NULL)), 0)
     + COALESCE((SELECT SUM(m.amount_cents) FROM public.movement m
                  WHERE m.space_id = s.id AND m.voided_at IS NULL AND m.counter_account_id IS NOT NULL
                    AND m.counter_account_id IN (SELECT a.id FROM public.account a WHERE a.space_id = s.id AND a.deleted_at IS NULL)), 0)
    ) AS suma_saldos,
    (COALESCE((SELECT SUM(a.opening_balance_cents) FROM public.account a
                WHERE a.space_id = s.id AND a.deleted_at IS NULL), 0)
     + COALESCE((SELECT SUM(m.amount_cents) FROM public.movement m
                  WHERE m.space_id = s.id AND m.voided_at IS NULL AND m.kind = 'income'), 0)
     + COALESCE((SELECT SUM(CASE WHEN m.direction = 'outflow' THEN -m.amount_cents ELSE m.amount_cents END) FROM public.movement m
                  WHERE m.space_id = s.id AND m.voided_at IS NULL AND m.kind IN ('balance_adjustment', 'closing_adjustment')), 0)
     - COALESCE((SELECT SUM(CASE WHEN m.kind = 'expense' THEN m.amount_cents
                                 WHEN m.kind = 'refund' THEN -m.amount_cents ELSE 0 END) FROM public.movement m
                  WHERE m.space_id = s.id AND m.voided_at IS NULL), 0)
    ) AS esperado
  FROM public.space s
),
totales AS (
  SELECT count(*) AS n, count(*) FILTER (WHERE suma_saldos <> esperado) AS d FROM por_espacio
)
SELECT CASE
         WHEN n = 0 THEN 'RESUMEN SIN DATOS · espacios: 0 · 0 espacios: no prueba nada'
         WHEN d = 0 THEN format('RESUMEN ok · espacios: %s · descuadrados: 0', n)
         ELSE format('RESUMEN FALLA · espacios: %s · descuadrados: %s', n, d)
       END AS resumen
  FROM totales;
