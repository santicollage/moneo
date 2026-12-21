import type { Problema } from "../../../_cliente/api";
import type { CampoRechazado } from "./formulario";

export type ResultadoGuardar =
  | { ok: true; status: number; datos: { movement: { voided: boolean } } }
  | { ok: false; problema: Problema };
export type Decision =
  | { tipo: "guardado" }
  | { tipo: "anulado" }
  | { tipo: "guardado_sin_detalle" }
  | { tipo: "reusada"; movementId: string | undefined }
  | { tipo: "duda"; texto: string | null }
  | { tipo: "campo"; campo: CampoRechazado; texto: string }
  | { tipo: "sesion"; duda: boolean }
  | { tipo: "error"; texto: string };
export const esDuda: (arg: Problema) => boolean = () => false;
export const decidirGuardar: (arg: ResultadoGuardar, brg: boolean) => Decision = () => ({
  tipo: "error",
  texto: "",
});
