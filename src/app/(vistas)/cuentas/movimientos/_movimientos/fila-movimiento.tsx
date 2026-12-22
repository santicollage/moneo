import { Ban } from "lucide-react";
import Link from "next/link";
import type { SalidaMovimiento } from "@/contracts/movements";
import { Correo } from "../../../../_ui/correo";
import { cn } from "../../../../_ui/utils";
import { textoDeFila } from "./fila";
import { RUTA_LISTA } from "./filtros";

/** Una fila: toda ella es el enlace al detalle (c19). Con `cuenta`, vista desde esa cuenta (c36, c37). */
export function FilaMovimiento({
  movimiento: m,
  cuenta,
}: {
  movimiento: SalidaMovimiento;
  cuenta?: string;
}) {
  const t = textoDeFila(m, cuenta);
  const tachado = m.voided && "line-through";
  return (
    <Link
      href={`${RUTA_LISTA}/${m.id}`}
      // Una lista puede tener cientos: no se adelanta el detalle de cada una.
      prefetch={false}
      data-testid="fila-movimiento"
      className="flex min-h-14 w-full items-center justify-between gap-3 py-2 outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span className="min-w-0 flex-1">
        <span
          data-testid="fila-titulo"
          className={cn("block break-words text-base font-semibold", tachado)}
        >
          <Correo valor={t.titulo} />
        </span>
        <span
          data-testid="fila-segunda"
          className="block break-words text-sm text-muted-foreground"
        >
          <Correo valor={t.segunda} />
        </span>
        {m.voided ? (
          <span className="mt-1 flex items-center gap-1 text-sm font-semibold">
            <Ban aria-hidden="true" className="size-4 shrink-0" />
            Anulado
          </span>
        ) : null}
      </span>
      <span
        data-testid="fila-monto"
        className={cn("shrink-0 whitespace-nowrap text-base font-semibold", tachado)}
      >
        {t.monto}
      </span>
    </Link>
  );
}
