import type { Metadata } from "next";
import { Suspense } from "react";
import { Detalle } from "./detalle";

export const metadata: Metadata = { title: "Categoría" };

export default function Pagina() {
  // `useSearchParams` (la hoja de subcategoría) pide un límite de Suspense para poder prerenderizar la página.
  return (
    <Suspense fallback={null}>
      <Detalle />
    </Suspense>
  );
}
