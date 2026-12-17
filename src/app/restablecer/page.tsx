import type { Metadata } from "next";
import { MarcoAcceso } from "../_marco/marco-acceso";
import { FormularioRestablecer } from "./formulario";

export const metadata: Metadata = { title: "Nueva contraseña" };

export default function Pagina() {
  return (
    <MarcoAcceso>
      <FormularioRestablecer />
    </MarcoAcceso>
  );
}
