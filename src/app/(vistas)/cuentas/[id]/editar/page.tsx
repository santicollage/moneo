import type { Metadata } from "next";
import { Editar } from "./editar";

export const metadata: Metadata = { title: "Editar cuenta" };

export default function Pagina() {
  return <Editar />;
}
