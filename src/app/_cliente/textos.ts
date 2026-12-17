import type { Problema } from "./api";

export const TEXTOS: Record<string, string> = {};

export const textoDeProblema: (p: Problema) => string = () => {
  throw new Error("no implementado");
};
