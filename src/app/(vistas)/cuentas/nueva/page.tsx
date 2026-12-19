import type { Metadata } from "next";
import { Nueva } from "./nueva";

export const metadata: Metadata = { title: "Nueva cuenta" };

export default function Pagina() {
  return <Nueva />;
}
