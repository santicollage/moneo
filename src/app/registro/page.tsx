import type { Metadata } from "next";
import { MarcoAcceso } from "../_marco/marco-acceso";
import { FormularioRegistro } from "./formulario";

export const metadata: Metadata = { title: "Crear cuenta" };

export default function Pagina() {
  return (
    <MarcoAcceso>
      <FormularioRegistro />
    </MarcoAcceso>
  );
}
