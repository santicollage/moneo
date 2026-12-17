"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorCliente, intentar, pedir, textoDeProblema } from "../_cliente/api";
import { Aviso } from "../_cliente/campos";
import { AVISO_HORA, decidirSalida } from "./salida";

// Pantalla provisional de F4-05c: demuestra sesión de punta a punta (E-10). La experiencia real
// de "empezar" (crear espacio, invitar) llega en F5.
export function Empezar() {
  const router = useRouter();
  const cliente = useQueryClient();
  const [errorSalida, setErrorSalida] = useState<string | null>(null);

  const consulta = useQuery({
    queryKey: ["me"],
    queryFn: async () => (await pedir("E-10", {})).datos,
  });
  // Un 401 `unauthenticated` ya vacía la caché y lleva a /entrar (consultas.ts).
  const me = consulta.data;
  const error =
    consulta.error instanceof ErrorCliente ? textoDeProblema(consulta.error.problema) : null;

  const salir = useMutation({
    mutationFn: async (todas: boolean) => {
      const r = await intentar(todas ? "E-07" : "E-06", {});
      return decidirSalida(todas ? "todas" : "una", r);
    },
    onMutate: () => setErrorSalida(null),
    onSuccess: (decision) => {
      if (decision.accion === "quedarse") return setErrorSalida(decision.mensaje);
      cliente.removeQueries();
      router.replace(decision.destino);
    },
  });

  return (
    <section>
      <h1 className="text-2xl font-semibold">Empezar</h1>
      {error ? <Aviso tipo="error">{error}</Aviso> : null}
      {!me && !error ? <Aviso tipo="info">Cargando…</Aviso> : null}
      {me ? (
        <>
          <p className="mt-4" data-testid="identidad">
            Hola, {me.profile.displayName} ({me.profile.email})
          </p>
          <p className="mt-2 text-sm">
            {me.memberships.length === 0
              ? "Todavía no perteneces a ningún espacio."
              : `Espacios: ${me.memberships.map((m) => m.spaceName).join(", ")}`}
          </p>
          {errorSalida ? <Aviso tipo="error">{errorSalida}</Aviso> : null}
          <div className="mt-6 flex flex-col gap-2">
            <button
              type="button"
              className="border px-3 py-2"
              disabled={salir.isPending}
              onClick={() => salir.mutate(false)}
            >
              Salir
            </button>
            <button
              type="button"
              className="border px-3 py-2"
              disabled={salir.isPending}
              onClick={() => salir.mutate(true)}
            >
              Salir de todos los dispositivos
            </button>
            <p className="text-sm">{AVISO_HORA}</p>
          </div>
        </>
      ) : null}
    </section>
  );
}
