import Link from "next/link";
import { variantesBoton } from "../../../../_ui/button";
import { cn } from "../../../../_ui/utils";
import { TEXTO_NO_EXISTE } from "./textos";

/** La categoría no existe, es de otro espacio o el id está mal formado: el 404 canónico se ve igual en los tres casos (c18). */
export function NoExiste() {
  return (
    <section>
      <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">Categoría</h1>
      <div className="mt-4 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
        <p className="text-base">{TEXTO_NO_EXISTE}</p>
        <Link
          href="/plan/categorias"
          className={cn(variantesBoton({ variant: "outline" }), "mt-4 w-full")}
        >
          Volver a Categorías
        </Link>
      </div>
    </section>
  );
}
