"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { Alert } from "../_ui/alert";
import { APARIENCIA } from "./apariencia";
import { avisosVisibles, type Aviso } from "./estado";
import { useAvisos } from "./proveedor";

/** c35 pide al menos 5 s. */
const DURACION_MS = 10_000;

/** Los avisos de la persona con sesión, dentro del flujo de la página: no tapan la cabecera ni el contenido. */
export function Avisos({ perfilId }: { perfilId: string | undefined }) {
  const { estado, avisar } = useAvisos();
  return avisosVisibles(estado, perfilId).map((a) => (
    // El texto en la clave: cuando la duda pasa a «Guardado», el tiempo empieza de nuevo.
    <Tarjeta
      key={`${a.clave} ${a.texto}`}
      aviso={a}
      alCerrar={() => avisar({ tipo: "cerrar", clave: a.clave })}
    />
  ));
}

function Tarjeta({ aviso, alCerrar }: { aviso: Aviso; alCerrar: () => void }) {
  const { Icono, variante } = APARIENCIA[aviso.estado];
  const caja = useRef<HTMLDivElement>(null);
  const cerrar = useRef(alCerrar);
  useEffect(() => {
    cerrar.current = alCerrar;
  });
  useEffect(() => {
    if (aviso.fijo) return;
    const t = setTimeout(() => cerrar.current(), DURACION_MS);
    return () => clearTimeout(t);
  }, [aviso.fijo]);
  // Al volver con el atrás, el navegador restaura el desplazamiento y el aviso podría quedar fuera de la vista.
  useEffect(() => {
    let cuadro = requestAnimationFrame(() => {
      cuadro = requestAnimationFrame(() => caja.current?.scrollIntoView({ block: "nearest" }));
    });
    return () => cancelAnimationFrame(cuadro);
  }, []);
  return (
    <Alert
      ref={caja}
      role="status"
      variant={variante}
      className="mb-4 flex scroll-my-4 items-center gap-3"
    >
      <Icono aria-hidden="true" className="size-6 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="break-words">{aviso.texto}</p>
        {aviso.enlace ? (
          <Link
            href={aviso.enlace.href}
            className="inline-flex min-h-11 items-center font-semibold underline"
          >
            {aviso.enlace.texto}
          </Link>
        ) : null}
      </div>
      <button
        type="button"
        aria-label="Cerrar aviso"
        onClick={alCerrar}
        className="-mr-1 grid size-11 shrink-0 place-items-center rounded-full hover:bg-black/5"
      >
        <X aria-hidden="true" className="size-5" />
      </button>
    </Alert>
  );
}
