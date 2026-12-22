import Link from "next/link";
import { cn } from "../../../_ui/utils";

const SECCIONES = [
  { href: "/cuentas", nombre: "Cuentas" },
  { href: "/cuentas/movimientos", nombre: "Movimientos" },
] as const;

/** Los dos enlaces de arriba en `/cuentas` y `/cuentas/movimientos` (F6-03b, c14). La activa va en azul, nunca en menta. */
export function Secciones({ activa }: { activa: (typeof SECCIONES)[number]["href"] }) {
  return (
    <nav aria-label="Cuentas y movimientos" className="mb-4 grid grid-cols-2 gap-2">
      {SECCIONES.map((s) => (
        <Link
          key={s.href}
          href={s.href}
          aria-current={s.href === activa ? "page" : undefined}
          className={cn(
            "flex min-h-11 min-w-0 items-center justify-center rounded-full border px-3 text-base font-semibold outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring",
            s.href === activa
              ? "border-primary bg-primary text-primary-foreground"
              : "border-input bg-field text-foreground",
          )}
        >
          {s.nombre}
        </Link>
      ))}
    </nav>
  );
}
