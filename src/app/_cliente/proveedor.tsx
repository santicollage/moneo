"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAvisos } from "../_avisos/proveedor";
import { crearQueryClient } from "./consultas";

/**
 * Monta TanStack Query para toda la interfaz. El cliente se crea en un `useState`, nunca en una constante de
 * módulo: en el servidor esa constante se compartiría entre personas. Al perder la sesión se vacía la caché y
 * se va a /entrar (consultas.ts); antes se anota si había un movimiento a medias, para decirlo allí (F6-03a). El `router` de Next es el mismo objeto en todos los renders.
 */
export function Proveedor({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { avisar } = useAvisos();
  const [cliente] = useState(() =>
    crearQueryClient({
      irA: (ruta) => {
        avisar({ tipo: "sesion_perdida" });
        router.replace(ruta);
      },
    }),
  );
  return <QueryClientProvider client={cliente}>{children}</QueryClientProvider>;
}
