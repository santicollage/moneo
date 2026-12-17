import { BarraLateral, EnlaceAjustes, Pildora } from "./navegacion";

/**
 * Marco de las vistas (plan, cuentas, estadísticas, ajustes): degradado `.cielo` arriba, cabecera con el espacio y el
 * engranaje en móvil, y las dos navegaciones. Columna única de 560 px como máximo. Sobre el degradado todo el texto va en
 * `foreground`: `muted-foreground` no alcanza ahí.
 */
export function MarcoVistas({ espacio, children }: { espacio: string; children: React.ReactNode }) {
  return (
    <div className="relative isolate min-h-dvh lg:pl-64">
      <div className="cielo" aria-hidden="true" />
      <BarraLateral espacio={espacio} />
      <div className="mx-auto w-full max-w-[560px] px-4 pt-4 pb-28 lg:pt-10 lg:pb-10">
        <header className="mb-4 flex items-center gap-3 lg:hidden">
          <p className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-base font-semibold text-foreground">
            {espacio}
          </p>
          <EnlaceAjustes />
        </header>
        <main>{children}</main>
      </div>
      <Pildora />
    </div>
  );
}
