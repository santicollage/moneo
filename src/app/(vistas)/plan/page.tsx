import type { Metadata } from "next";
import { EnlaceCategorias } from "./enlace-categorias";

export const metadata: Metadata = { title: "Plan" };

export default function Pagina() {
  return (
    <section>
      <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">Plan</h1>
      <p className="mt-4 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
        Próximamente
      </p>
      <EnlaceCategorias />
    </section>
  );
}
