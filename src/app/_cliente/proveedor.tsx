"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { crearQueryClient } from "./consultas";

/**
 * Monta TanStack Query para toda la interfaz. El cliente se crea en un `useState`, nunca en una constante de
 * módulo: en el servidor esa constante se compartiría entre personas. Al perder la sesión se vacía la caché y
 * se va a /entrar (consultas.ts). El `router` de Next es el mismo objeto en todos los renders.
 */
export function Proveedor({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [cliente] = useState(() => crearQueryClient({ irA: (ruta) => router.replace(ruta) }));
  return <QueryClientProvider client={cliente}>{children}</QueryClientProvider>;
}
