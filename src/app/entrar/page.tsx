import type { Metadata } from "next";
import { MarcoAcceso } from "../_marco/marco-acceso";
import { FormularioEntrar } from "./formulario";

export const metadata: Metadata = { title: "Entrar" };

export default function Pagina() {
  return (
    <MarcoAcceso>
      <FormularioEntrar />
    </MarcoAcceso>
  );
}
