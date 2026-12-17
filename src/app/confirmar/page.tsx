import type { Metadata } from "next";
import { MarcoAcceso } from "../_marco/marco-acceso";
import { Confirmar } from "./confirmar";

export const metadata: Metadata = { title: "Confirmar correo" };

export default function Pagina() {
  return (
    <MarcoAcceso>
      <Confirmar />
    </MarcoAcceso>
  );
}
