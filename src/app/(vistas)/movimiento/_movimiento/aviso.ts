import type { SalidaMovimientoCreado } from "@/contracts/movements";
import type { EstadoAviso } from "../../../_avisos/estado";

export type Contenido = { texto: string; estado: EstadoAviso; fijo: boolean };
export const avisoGuardado: (arg: SalidaMovimientoCreado) => Contenido = () => ({
  texto: "",
  estado: "normal",
  fijo: false,
});
export const avisoDuda: (arg: string) => Contenido = () => ({
  texto: "",
  estado: "duda",
  fijo: true,
});
