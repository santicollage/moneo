import type { Metadata } from "next";
import { MarcoAcceso } from "../_marco/marco-acceso";
import { FormularioRecuperar } from "./formulario";

export const metadata: Metadata = { title: "Recuperar contraseña" };

export default function Pagina() {
  return (
    <MarcoAcceso>
      <FormularioRecuperar />
    </MarcoAcceso>
  );
}
