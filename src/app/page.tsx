import { redirect } from "next/navigation";

// `/` lleva directo a /plan, que decide (sesión y espacio): quien abre la app con espacio no pasa por /empezar.
export default function Inicio() {
  redirect("/plan");
}
