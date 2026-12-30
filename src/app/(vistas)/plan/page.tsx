import type { Metadata } from "next";
import { Suspense } from "react";
import { PlanPantalla } from "./_plan/plan-pantalla";

export const metadata: Metadata = { title: "Plan" };

export default function Pagina() {
  // `useSearchParams` (el mes y la hoja) pide un límite de Suspense para poder prerenderizar la página.
  return (
    <Suspense fallback={null}>
      <PlanPantalla />
    </Suspense>
  );
}
