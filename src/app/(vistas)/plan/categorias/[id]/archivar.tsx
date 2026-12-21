"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../../../../_ui/alert-dialog";
import { TEXTO_ARCHIVAR_DIALOGO, textoTituloArchivar } from "../_categorias/textos";

/** El diálogo de archivar una categoría (c25, D8): un texto general; lo que volvió a Por asignar se informa después (c26). */
export function DialogoArchivar({
  abierto,
  nombre,
  ocupado,
  alCambiar,
  alConfirmar,
}: {
  abierto: boolean;
  nombre: string;
  ocupado: boolean;
  alCambiar: (abierto: boolean) => void;
  alConfirmar: () => void;
}) {
  return (
    <AlertDialog open={abierto} onOpenChange={(a) => !ocupado && alCambiar(a)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">{textoTituloArchivar(nombre)}</AlertDialogTitle>
          <AlertDialogDescription>{TEXTO_ARCHIVAR_DIALOGO}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={ocupado}>Cancelar</AlertDialogCancel>
          <AlertDialogAction disabled={ocupado} onClick={alConfirmar}>
            Archivar
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
