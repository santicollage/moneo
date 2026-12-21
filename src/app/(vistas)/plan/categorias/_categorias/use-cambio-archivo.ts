"use client";

import { useRef, useState } from "react";
import type { SalidaCategoria } from "@/contracts/categories";
import { useEscribir, useRecargas } from "./consultas";
import { decidirArchivo, type DecisionArchivo } from "./decision-archivo";
import { TEXTO_CATEGORIA_DESARCHIVADA } from "./textos";

/**
 * Archivar (E-35) y desarchivar (E-36) una categoría, en la lista y en el detalle. Una sola petición a la vez y nunca se
 * reenvía: ante una duda se recarga E-32 y se dice. Devuelve la decisión para que la pantalla navegue o muestre el aviso.
 */
export function useCambioArchivo(spaceId: string | undefined) {
  const escribir = useEscribir();
  const recargar = useRecargas(spaceId);
  const enCurso = useRef(false);
  const [ocupado, setOcupado] = useState(false);

  async function ejecutar(
    categoria: Pick<SalidaCategoria, "id" | "version">,
    accion: "archivar" | "desarchivar",
  ): Promise<DecisionArchivo | null> {
    if (enCurso.current || spaceId === undefined) return null;
    enCurso.current = true;
    setOcupado(true);
    try {
      const opciones = {
        params: { spaceId, categoryId: categoria.id },
        body: { version: categoria.version },
      };
      const d =
        accion === "archivar"
          ? await escribir("E-35", opciones).then((r) =>
              decidirArchivo(
                "archivar",
                r.ok ? { ok: true, returnedToUnassigned: r.datos.returnedToUnassigned } : r,
              ),
            )
          : await escribir("E-36", opciones).then((r) =>
              decidirArchivo("desarchivar", r.ok ? { ok: true } : r),
            );
      if (d.tipo === "archivada") {
        recargar.dejarAviso(d.texto);
        void recargar.invalidar();
      } else if (d.tipo === "desarchivada") {
        await recargar.recargarYa();
      } else if (d.tipo === "recargar" || d.tipo === "no_existe") {
        await recargar.recargarYa();
      }
      return d;
    } finally {
      enCurso.current = false;
      setOcupado(false);
    }
  }

  return { ejecutar, ocupado };
}

/** El aviso que corresponde a cada decisión (lo bueno, en `info`; lo demás, en `error`). */
export function avisoDe(d: DecisionArchivo): { tipo: "info" | "error"; texto: string } {
  if (d.tipo === "desarchivada") return { tipo: "info", texto: TEXTO_CATEGORIA_DESARCHIVADA };
  if (d.tipo === "archivada") return { tipo: "info", texto: d.texto };
  return { tipo: "error", texto: d.texto };
}
