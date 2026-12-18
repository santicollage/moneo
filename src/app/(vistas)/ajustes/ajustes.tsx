"use client";

import Link from "next/link";
import { BloqueSalir } from "../../_sesion/salir";
import { useMe } from "../../_sesion/use-me";

/** Ajustes: el correo y la salida. La guardia del grupo ya comprobó sesión y espacio. */
export function Ajustes() {
  const { datos } = useMe();
  return (
    <section>
      <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">Ajustes</h1>
      <div className="mt-4 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
        <p className="text-sm text-muted-foreground">Tu correo</p>
        <p className="break-all text-base">{datos?.profile.email}</p>
        <Link href="/ajustes/espacio" className="mt-4 flex min-h-11 items-center underline">
          Espacio e invitación
        </Link>
        <BloqueSalir />
      </div>
    </section>
  );
}
