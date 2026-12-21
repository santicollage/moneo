"use client";

import Link from "next/link";
import { variantesBoton } from "../../_ui/button";
import { cn } from "../../_ui/utils";

/** El enlace de /plan a las categorías (el botón es de cliente, la página no). */
export function EnlaceCategorias() {
  return (
    <Link
      href="/plan/categorias"
      className={cn(variantesBoton({ variant: "outline" }), "mt-4 w-full")}
    >
      Categorías
    </Link>
  );
}
