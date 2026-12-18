import type { Metadata } from "next";
import { Espacio } from "./espacio";

export const metadata: Metadata = { title: "Espacio e invitación" };

export default function Pagina() {
  return <Espacio />;
}
