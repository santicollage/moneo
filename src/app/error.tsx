"use client";

import { Button } from "./_ui/button";

// Pantalla de error de la interfaz (F4-05c). `digest` es el identificador que Next deja en los
// logs del servidor; se muestra para poder buscar el fallo sin exponer detalles.
export default function PantallaError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="relative isolate min-h-dvh">
      <div className="cielo" aria-hidden="true" />
      <main className="mx-auto w-full max-w-md px-4 py-10">
        <section
          role="alert"
          className="rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground"
        >
          <h1 className="font-display text-xl tracking-[-0.02em] text-foreground">
            Algo salió mal
          </h1>
          <p className="mt-2">No pudimos mostrar esta pantalla. Puedes intentarlo de nuevo.</p>
          {error.digest ? <p className="mt-2 text-sm">Código: {error.digest}</p> : null}
          <Button variant="outline" className="mt-4 w-full" onClick={() => reset()}>
            Reintentar
          </Button>
        </section>
      </main>
    </div>
  );
}
