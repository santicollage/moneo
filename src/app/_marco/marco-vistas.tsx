"use client";

import { usePathname } from "next/navigation";
import { Avisos } from "../_avisos/avisos";
import { cn } from "../_ui/utils";
import { conBotonNuevo, esPantallaCompleta } from "./activa";
import { BarraLateral, BotonNuevo, EnlaceAjustes, Pildora } from "./navegacion";

/**
 * Marco de las vistas (plan, cuentas, estadísticas, ajustes): degradado `.cielo` arriba, cabecera con el espacio y el
 * engranaje en móvil, y las dos navegaciones. Columna única de 560 px como máximo. Sobre el degradado todo el texto va en
 * `foreground`: `muted-foreground` no alcanza ahí.
 *
 * Al registrar o editar un movimiento (F6-03a, F6-03c) la pantalla es solo el formulario: en móvil no hay cabecera, píldora
 * ni «+», y los avisos esperan a que se salga de ahí.
 */
export function MarcoVistas({
  espacio,
  perfilId,
  children,
}: {
  espacio: string;
  perfilId: string | undefined;
  children: React.ReactNode;
}) {
  const ruta = usePathname();
  const completa = esPantallaCompleta(ruta);
  return (
    <div className="relative isolate min-h-dvh lg:pl-64">
      <div className="cielo" aria-hidden="true" />
      <BarraLateral espacio={espacio} />
      <div
        className={cn(
          "mx-auto w-full max-w-[560px] px-4 pt-4 lg:pt-10",
          completa ? "pb-0" : "pb-28 lg:pb-10",
          conBotonNuevo(ruta) && "pb-44",
        )}
      >
        {completa ? null : (
          <>
            <header className="mb-4 flex items-center gap-3 lg:hidden">
              <p className="min-w-0 flex-1 break-words text-base font-semibold text-foreground">
                {espacio}
              </p>
              <EnlaceAjustes />
            </header>
            <Avisos perfilId={perfilId} />
          </>
        )}
        <main>{children}</main>
      </div>
      {completa ? null : <Pildora />}
      {conBotonNuevo(ruta) ? <BotonNuevo /> : null}
    </div>
  );
}
