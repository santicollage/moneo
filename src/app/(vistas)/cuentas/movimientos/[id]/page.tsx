import type { Metadata } from "next";
import { DetalleMovimiento } from "./detalle";

export const metadata: Metadata = { title: "Movimiento" };

export default function Pagina() {
  return <DetalleMovimiento />;
}
