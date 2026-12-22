"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAvisos } from "../_avisos/proveedor";
import { intentar } from "../_cliente/api";
import { Aviso } from "../_cliente/campos";
import { useTokenPendiente } from "../_invitacion/token";
import { Button } from "../_ui/button";
import { AVISO_HORA, decidirSalida } from "../empezar/salida";

/**
 * «Salir» y «Salir de todos los dispositivos» (E-06 y E-07), con su aviso. Lo comparten /empezar (quien no tiene
 * espacio no puede entrar a /ajustes) y /ajustes. La decisión por respuesta es `decidirSalida` (casos 32 y 33).
 */
export function BloqueSalir() {
  const router = useRouter();
  const cliente = useQueryClient();
  const { limpiar } = useTokenPendiente();
  const { avisar } = useAvisos();
  const [error, setError] = useState<string | null>(null);

  const salir = useMutation({
    mutationFn: async (todas: boolean) => {
      const r = await intentar(todas ? "E-07" : "E-06", {});
      return decidirSalida(todas ? "todas" : "una", r);
    },
    onMutate: () => setError(null),
    onSuccess: (decision) => {
      if (decision.accion === "quedarse") return setError(decision.mensaje);
      cliente.removeQueries();
      limpiar();
      avisar({ tipo: "salio" });
      router.replace(decision.destino);
    },
  });

  return (
    <>
      {error ? <Aviso tipo="error">{error}</Aviso> : null}
      <div className="mt-6 flex flex-col gap-3">
        <Button variant="outline" disabled={salir.isPending} onClick={() => salir.mutate(false)}>
          Salir
        </Button>
        <Button variant="outline" disabled={salir.isPending} onClick={() => salir.mutate(true)}>
          Salir de todos los dispositivos
        </Button>
        <p className="text-sm text-muted-foreground">{AVISO_HORA}</p>
      </div>
    </>
  );
}
