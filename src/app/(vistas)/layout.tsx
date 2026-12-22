"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { textoDeProblema } from "../_cliente/api";
import { Aviso } from "../_cliente/campos";
import { MarcoVistas } from "../_marco/marco-vistas";
import { ProveedorVolver } from "../_marco/volver";
import { decidirAcceso } from "../_sesion/acceso";
import { useMe } from "../_sesion/use-me";
import { Button } from "../_ui/button";

/**
 * Guardia de las vistas (casos 35, 43 y 44): decide por `decidirAcceso`. Solo experiencia de uso: la autorización
 * sigue en `withPolicy` y el HTML no lleva datos de nadie. Un 401 lo resuelve `consultas.ts` (vacía y va a /entrar):
 * aquí no se redirige por esa causa, habría dos navegaciones. Se navega en un efecto y con `replace`.
 */
export default function LayoutVistas({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { datos, error, reintentar } = useMe();
  const decision = decidirAcceso({ datos, error, zona: "vista" });
  const destino = decision.accion === "ir" ? decision.destino : null;

  useEffect(() => {
    if (destino) router.replace(destino);
  }, [destino, router]);

  const espacio = datos?.memberships[0]?.spaceName;
  if (decision.accion === "mostrar" && espacio !== undefined) {
    return (
      <ProveedorVolver>
        <MarcoVistas espacio={espacio} perfilId={datos?.profile.id}>
          {children}
        </MarcoVistas>
      </ProveedorVolver>
    );
  }

  return (
    <div className="relative isolate min-h-dvh">
      <div className="cielo" aria-hidden="true" />
      <main className="mx-auto w-full max-w-[560px] px-4 py-10">
        {decision.accion === "error" && error ? (
          <div className="rounded-[var(--radius)] border border-border bg-card p-6">
            <h1 className="font-display text-2xl tracking-[-0.02em] text-foreground">
              No pudimos cargar tu espacio
            </h1>
            <Aviso tipo="error">{textoDeProblema(error)}</Aviso>
            <Button variant="outline" className="mt-4 w-full" onClick={reintentar}>
              Reintentar
            </Button>
          </div>
        ) : (
          <p role="status" className="text-foreground">
            Cargando…
          </p>
        )}
      </main>
    </div>
  );
}
