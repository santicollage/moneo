import type { Metadata } from "next";
import { Invitacion } from "./invitacion";

export const metadata: Metadata = { title: "Invitación", referrer: "no-referrer" };

export default function Pagina() {
  return <Invitacion />;
}
