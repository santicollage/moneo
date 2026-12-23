import type { Metadata } from "next";
import { EditarMovimiento } from "./editar";

export const metadata: Metadata = { title: "Editar movimiento" };

export default function Pagina() {
  return <EditarMovimiento />;
}
