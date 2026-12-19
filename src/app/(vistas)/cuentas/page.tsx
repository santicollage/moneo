import type { Metadata } from "next";
import { Cuentas } from "./cuentas";

export const metadata: Metadata = { title: "Cuentas" };

export default function Pagina() {
  return <Cuentas />;
}
