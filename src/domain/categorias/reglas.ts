/** STUB del commit de pruebas (rojo) de F5-03: lo implementa el commit siguiente. */
export type MotivoRechazo = "resource_archived";
export type Destino = "archivar" | "desarchivar";
export type DecisionArchivo =
  | { readonly tipo: "negativo" }
  | { readonly tipo: "sin_asignacion" }
  | { readonly tipo: "devolver"; readonly centavos: bigint };

const pendiente = (): never => {
  throw new Error("no implementado (F5-03)");
};
export const transicionArchivo: (
  archivadaAhora: boolean,
  destino: Destino,
) => "sin_cambio" | "cambiar" = pendiente;
export const puedeEditarCategoria: (archivada: boolean) => MotivoRechazo | null = pendiente;
export const puedeEscribirSubcategoria: (categoriaArchivada: boolean) => MotivoRechazo | null =
  pendiente;
export const puedeRenombrarSubcategoria: (
  categoriaArchivada: boolean,
  subArchivada: boolean,
) => MotivoRechazo | null = pendiente;
export const decidirArchivoCategoria: (disponibleCents: bigint) => DecisionArchivo = pendiente;
