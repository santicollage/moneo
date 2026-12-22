import type { Metadata } from "next";
import { Suspense } from "react";
import { Nuevo } from "./nuevo";

export const metadata: Metadata = { title: "Nuevo movimiento" };

export default function Pagina() {
  // `useSearchParams` (`?tipo=` y `?cuenta=`) pide un límite de Suspense para poder prerenderizar la página.
  return (
    <Suspense fallback={null}>
      <Nuevo />
    </Suspense>
  );
}
