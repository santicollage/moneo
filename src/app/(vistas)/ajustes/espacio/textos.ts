// Textos de /ajustes/espacio que se prueban sin navegador (F6-02b, correcciones 1 y 2).
import { mostrarFechaHora } from "../../../_cliente/fechas";

/** Glosario: el rol `owner` se muestra «Propietario». */
export const ETIQUETA_ROL = { owner: "Propietario", collaborator: "Colaborador" } as const;

/** `mostrarFechaHora` ya termina en «p. m.»/«a. m.»: ese punto cierra la frase, no se agrega otro. */
export function textoEnlaceActivo(expiraEn: string): string {
  return `Hay un enlace activo hasta ${mostrarFechaHora(expiraEn)}`;
}

export const AVISO_ENLACE_NO_GUARDADO =
  "Por seguridad no guardamos el enlace. Si no lo enviaste, crea uno nuevo.";
