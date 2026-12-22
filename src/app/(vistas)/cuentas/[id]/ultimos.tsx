"use client";

import Link from "next/link";
import { useId } from "react";
import { textoDeProblema } from "../../../_cliente/api";
import { Aviso } from "../../../_cliente/campos";
import { Button, variantesBoton } from "../../../_ui/button";
import { cn } from "../../../_ui/utils";
import { useUltimosDeCuenta } from "../../movimiento/_movimiento/consultas";
import { problemaDe } from "../_cuentas/consultas";
import { FilaMovimiento } from "../movimientos/_movimientos/fila-movimiento";
import { rutaCon, SIN_FILTROS } from "../movimientos/_movimientos/filtros";
import { TEXTO_NO_CARGO, TEXTO_VACIA_EN_CUENTA } from "../movimientos/_movimientos/textos";

/** Los últimos 10 movimientos de la cuenta (F6-03b, c36). Si falla, el error se queda aquí: la cuenta sigue (c39). */
export function UltimosMovimientos({ spaceId, cuentaId }: { spaceId: string; cuentaId: string }) {
  const titulo = useId();
  const ultimos = useUltimosDeCuenta(spaceId, cuentaId);
  const items = ultimos.data?.items;
  return (
    <section
      aria-labelledby={titulo}
      className="mt-6 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground"
    >
      <h2 id={titulo}>Últimos movimientos</h2>
      {items === undefined ? (
        ultimos.isError ? (
          <>
            <Aviso tipo="error">{TEXTO_NO_CARGO}</Aviso>
            <p className="mt-2 text-sm">
              {textoDeProblema(problemaDe(ultimos.error) ?? { code: "internal", status: 0 })}
            </p>
            <Button
              variant="outline"
              className="mt-4 w-full"
              onClick={() => void ultimos.refetch()}
            >
              Reintentar
            </Button>
          </>
        ) : (
          <p role="status" className="mt-2 text-base">
            Cargando…
          </p>
        )
      ) : items.length === 0 ? (
        <p className="mt-2 text-base">{TEXTO_VACIA_EN_CUENTA}</p>
      ) : (
        <>
          <ul className="mt-2 divide-y divide-border">
            {items.map((m) => (
              <li key={m.id}>
                <FilaMovimiento movimiento={m} cuenta={cuentaId} />
              </li>
            ))}
          </ul>
          <Link
            href={rutaCon({ ...SIN_FILTROS, cuenta: cuentaId })}
            className={cn(variantesBoton({ variant: "outline" }), "mt-4 w-full")}
          >
            Ver todos los de esta cuenta
          </Link>
        </>
      )}
    </section>
  );
}
