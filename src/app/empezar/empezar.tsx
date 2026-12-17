"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { textoDeProblema } from "../_cliente/api";
import { Aviso } from "../_cliente/campos";
import { MarcoAcceso } from "../_marco/marco-acceso";
import { decidirAcceso } from "../_sesion/acceso";
import { BloqueSalir } from "../_sesion/salir";
import { useMe } from "../_sesion/use-me";
import { Button } from "../_ui/button";

// Quien tiene sesión y todavía no tiene espacio. La experiencia real de "empezar" (crear espacio, invitar) llega en F5.
// Quien ya tiene espacio no se queda aquí: decidirAcceso lo lleva a /plan.
export function Empezar() {
  const router = useRouter();
  const { datos, error, reintentar } = useMe();
  const decision = decidirAcceso({ datos, error, zona: "empezar" });
  const destino = decision.accion === "ir" ? decision.destino : null;

  useEffect(() => {
    if (destino) router.replace(destino);
  }, [destino, router]);

  return (
    <MarcoAcceso>
      <section>
        <h1 className="font-display text-2xl tracking-[-0.02em] text-foreground">Empezar</h1>
        {decision.accion === "error" && error ? (
          <>
            <Aviso tipo="error">{textoDeProblema(error)}</Aviso>
            <Button variant="outline" className="mt-4 w-full" onClick={reintentar}>
              Reintentar
            </Button>
          </>
        ) : null}
        {decision.accion === "esperar" || decision.accion === "ir" ? (
          <Aviso tipo="info">Cargando…</Aviso>
        ) : null}
        {decision.accion === "mostrar" && datos ? (
          <>
            <p className="mt-4" data-testid="identidad">
              Hola, {datos.profile.displayName} ({datos.profile.email})
            </p>
            <p className="mt-2 text-sm">Todavía no perteneces a ningún espacio.</p>
            <BloqueSalir />
          </>
        ) : null}
      </section>
    </MarcoAcceso>
  );
}
