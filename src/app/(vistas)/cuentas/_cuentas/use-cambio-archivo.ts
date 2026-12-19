"use client";

import { useRef, useState } from "react";
import type { SalidaCuenta } from "@/contracts/accounts";
import { decidirCambioArchivo } from "./decision-archivo";
import { useEscribir, useRecargas } from "./consultas";

/**
 * Archivar (E-22) y desarchivar (E-23), en la lista y en el detalle (tabla de comportamiento de «Detalle»).
 * Una sola petición a la vez y nunca se reenvía: ante una duda se recarga y se dice.
 */
export function useCambioArchivo(spaceId: string | undefined) {
  const escribir = useEscribir();
  const recargar = useRecargas(spaceId);
  const enCurso = useRef(false);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [noExiste, setNoExiste] = useState(false);

  async function ejecutar(cuenta: SalidaCuenta, accion: "archivar" | "desarchivar") {
    if (enCurso.current || spaceId === undefined) return;
    enCurso.current = true;
    setOcupado(true);
    setAviso(null);
    const opciones = {
      params: { spaceId, accountId: cuenta.id },
      body: { version: cuenta.version },
    };
    const r =
      accion === "archivar" ? await escribir("E-22", opciones) : await escribir("E-23", opciones);
    const d = decidirCambioArchivo(r.ok ? { ok: true } : r);
    if (d.tipo === "actualizar" && r.ok) {
      recargar.guardarCuenta(cuenta.id, r.datos);
      void recargar.lista();
    } else if (d.tipo === "recargar") {
      setAviso(d.texto);
      void recargar.cuenta(cuenta.id);
      void recargar.lista();
    } else if (d.tipo === "no_existe") {
      setNoExiste(true);
      void recargar.lista();
    } else if (d.tipo === "error") {
      setAviso(d.texto);
    }
    enCurso.current = false;
    setOcupado(false);
  }

  return { ejecutar, ocupado, aviso, noExiste, limpiar: () => setAviso(null) };
}
