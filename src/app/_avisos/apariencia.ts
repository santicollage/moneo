import {
  ArrowDownToLine,
  ArrowLeftRight,
  Ban,
  Check,
  CircleCheck,
  CircleHelp,
  Hourglass,
  Info,
  TrendingDown,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { EstadoAviso } from "./estado";

/** Un icono distinto por estado: el color nunca es la única señal. */
export const APARIENCIA: Record<
  EstadoAviso,
  { Icono: LucideIcon; variante: "default" | "destructive" | "warning" | "success" }
> = {
  normal: { Icono: CircleCheck, variante: "success" },
  threshold: { Icono: Hourglass, variante: "warning" },
  fully_spent: { Icono: TriangleAlert, variante: "warning" },
  overspent: { Icono: TrendingDown, variante: "destructive" },
  no_funds: { Icono: Ban, variante: "warning" },
  ingreso: { Icono: ArrowDownToLine, variante: "success" },
  transferencia: { Icono: ArrowLeftRight, variante: "success" },
  gasto: { Icono: Check, variante: "success" },
  informacion: { Icono: Info, variante: "default" },
  duda: { Icono: CircleHelp, variante: "warning" },
};
