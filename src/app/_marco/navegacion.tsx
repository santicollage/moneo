"use client";

import { ChartColumn, Landmark, LayoutGrid, Plus, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "../_ui/utils";
import { RUTA_NUEVO, rutaActiva } from "./activa";

/** La misma lista para las dos navegaciones (píldora en móvil, barra lateral en escritorio). */
const PESTANAS = [
  { href: "/plan", nombre: "Plan", Icono: LayoutGrid },
  { href: "/cuentas", nombre: "Cuentas", Icono: Landmark },
  { href: "/estadisticas", nombre: "Estadísticas", Icono: ChartColumn },
] as const;

const NUEVO = { href: RUTA_NUEVO, nombre: "Nuevo movimiento", Icono: Plus } as const;
const AJUSTES = { href: "/ajustes", nombre: "Ajustes", Icono: Settings } as const;

/** Enlace de la navegación: la activa es menta lisa (sin grano) y lleva aria-current="page". */
function Enlace({
  href,
  nombre,
  Icono,
  activo,
  lateral,
  quieto,
}: {
  href: string;
  nombre: string;
  Icono: typeof Settings;
  activo: boolean;
  lateral?: boolean;
  /** Si ya se está ahí, no navega: abriría otra entrada del mismo formulario en el historial. */
  quieto?: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={activo ? "page" : undefined}
      onClick={quieto && activo ? (e) => e.preventDefault() : undefined}
      className={cn(
        "flex items-center justify-center rounded-full font-medium outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nav-ring",
        lateral
          ? "h-12 flex-row justify-start gap-3 px-4 text-base"
          : "h-14 flex-1 flex-col gap-0.5 text-sm",
        activo
          ? "bg-nav-active text-nav-active-foreground"
          : "text-nav-foreground hover:bg-white/10",
      )}
    >
      <Icono aria-hidden="true" className="size-5 shrink-0" />
      <span>{nombre}</span>
    </Link>
  );
}

/** Píldora fija abajo en móvil (hasta 1023 px). `display: none` desde `lg`, para que no reciba Tab. */
export function Pildora() {
  const ruta = usePathname();
  return (
    <nav
      aria-label="Principal"
      className="grain sobre-nav fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 mx-auto flex max-w-[544px] gap-1 rounded-full bg-nav p-1.5 lg:hidden"
    >
      {PESTANAS.map((p) => (
        <Enlace key={p.href} {...p} activo={rutaActiva(ruta, p.href)} />
      ))}
    </nav>
  );
}

/** Barra lateral en escritorio (desde 1024 px). `display: none` en móvil. El nombre del espacio es texto de React. */
export function BarraLateral({ espacio }: { espacio: string }) {
  const ruta = usePathname();
  return (
    <nav
      aria-label="Principal"
      className="grain sobre-nav fixed inset-y-0 left-0 z-20 hidden w-64 flex-col gap-2 bg-nav p-4 lg:flex"
    >
      <p className="mb-4 min-w-0 break-words px-4 pt-2 text-base font-semibold text-primary-foreground">
        {espacio}
      </p>
      {PESTANAS.map((p) => (
        <Enlace key={p.href} {...p} activo={rutaActiva(ruta, p.href)} lateral />
      ))}
      <Enlace {...NUEVO} activo={rutaActiva(ruta, NUEVO.href)} lateral quieto />
      <div className="mt-auto">
        <Enlace {...AJUSTES} activo={rutaActiva(ruta, AJUSTES.href)} lateral />
      </div>
    </nav>
  );
}

/**
 * El «+» en móvil (F6-03a, c1): encima de la píldora, a la derecha y fuera de su <nav>. Azul noche con el signo en menta:
 * no lleva fondo menta porque cada pantalla ya tiene su botón de ese color.
 */
export function BotonNuevo() {
  return (
    <Link
      href={NUEVO.href}
      aria-label={NUEVO.nombre}
      className="fixed right-4 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+5rem)] z-20 grid size-14 place-items-center rounded-full bg-nav text-nav-active shadow-lg lg:hidden"
    >
      <Plus aria-hidden="true" className="size-7" />
    </Link>
  );
}

/** Enlace con el engranaje de la cabecera móvil: «Ajustes» como nombre accesible y 44 px como mínimo. */
export function EnlaceAjustes() {
  const ruta = usePathname();
  return (
    <Link
      href={AJUSTES.href}
      aria-label={AJUSTES.nombre}
      aria-current={rutaActiva(ruta, AJUSTES.href) ? "page" : undefined}
      className="grid size-11 shrink-0 place-items-center rounded-full text-foreground hover:bg-muted lg:hidden"
    >
      <Settings aria-hidden="true" className="size-6" />
    </Link>
  );
}
