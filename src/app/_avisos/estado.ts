export type EstadoAviso =
  | "normal"
  | "threshold"
  | "fully_spent"
  | "overspent"
  | "no_funds"
  | "ingreso"
  | "transferencia"
  | "gasto"
  | "informacion"
  | "duda";
export type Aviso = {
  clave: string;
  perfilId: string;
  texto: string;
  estado: EstadoAviso;
  fijo: boolean;
};
export type EstadoAvisos = {
  avisos: Aviso[];
  entrar: "no_guardado" | "duda" | null;
  pendientes: Record<string, "sin_enviar" | "duda">;
  perdidas: string[];
};
export type AccionAvisos =
  | { tipo: "declarar"; clave: string; pendiente: "nada" | "sin_enviar" | "duda" }
  | { tipo: "abandonar"; clave: string; aviso: Aviso; enVuelo: boolean }
  | { tipo: "resuelto"; clave: string; aviso: Aviso | null }
  | { tipo: "quedo_en_duda"; clave: string; aviso: Aviso }
  | { tipo: "sesion_perdida" }
  | { tipo: "sesion_propia"; clave: string; duda: boolean }
  | { tipo: "entro" }
  | { tipo: "salio" }
  | { tipo: "cerrar"; clave: string };
export const ESTADO_INICIAL: EstadoAvisos = {
  avisos: [],
  entrar: null,
  pendientes: {},
  perdidas: [],
};
export const reducirAvisos: (e: EstadoAvisos, arg: AccionAvisos) => EstadoAvisos = (e) => ({
  ...e,
});
export const avisosVisibles: (e: EstadoAvisos, arg: string | undefined) => Aviso[] = (e) =>
  e.avisos;
