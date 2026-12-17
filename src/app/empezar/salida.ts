export const AVISO_HORA = "";
export type RespuestaSalida =
  { ok: true } | { ok: false; problema: { code: string; status: number } };
export type DecisionSalida =
  { accion: "ir"; destino: "/entrar" } | { accion: "quedarse"; mensaje: string };
export const decidirSalida: (cual: "una" | "todas", r: RespuestaSalida) => DecisionSalida = () => {
  throw new Error("no implementado");
};
