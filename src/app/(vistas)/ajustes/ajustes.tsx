"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Correo } from "../../_ui/correo";
import { BloqueSalir } from "../../_sesion/salir";
import { useMe } from "../../_sesion/use-me";

/** Ajustes: el correo y la salida. La guardia del grupo ya comprobó sesión y espacio. */
export function Ajustes() {
  const { datos } = useMe();
  return (
    <section>
      <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">Ajustes</h1>
      <div className="mt-4 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
        <h2>Tu cuenta</h2>
        <p className="mt-2 text-sm text-muted-foreground">Correo</p>
        <p className="break-words text-base">
          <Correo valor={datos?.profile.email ?? ""} />
        </p>
        <Link
          href="/ajustes/espacio"
          className="mt-4 flex min-h-12 items-center justify-between gap-3 rounded-[var(--radius-control)] border border-input bg-field px-4 text-base font-medium text-foreground outline-none hover:bg-muted focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span>Espacio e invitación</span>
          <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        </Link>
        <Link
          href="/plan/categorias"
          className="mt-3 flex min-h-12 items-center justify-between gap-3 rounded-[var(--radius-control)] border border-input bg-field px-4 text-base font-medium text-foreground outline-none hover:bg-muted focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span>Categorías</span>
          <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        </Link>
        <BloqueSalir />
      </div>
    </section>
  );
}
