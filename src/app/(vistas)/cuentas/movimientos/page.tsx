import type { Metadata } from "next";
import { Suspense } from "react";
import { Movimientos } from "./movimientos";

export const metadata: Metadata = { title: "Movimientos" };

export default function Pagina() {
  // `useSearchParams` (los filtros y su hoja) pide un límite de Suspense para poder prerenderizar la página.
  return (
    <Suspense fallback={null}>
      <Movimientos />
    </Suspense>
  );
}
