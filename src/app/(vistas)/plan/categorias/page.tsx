import type { Metadata } from "next";
import { Suspense } from "react";
import { Categorias } from "./categorias";

export const metadata: Metadata = { title: "Categorías" };

export default function Pagina() {
  // `useSearchParams` (la hoja de crear) pide un límite de Suspense para poder prerenderizar la página.
  return (
    <Suspense fallback={null}>
      <Categorias />
    </Suspense>
  );
}
