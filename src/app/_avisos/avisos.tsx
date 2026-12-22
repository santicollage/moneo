"use client";

import {
  ArrowDownToLine,
  ArrowLeftRight,
  Ban,
  Check,
  CircleCheck,
  CircleHelp,
  Hourglass,
  Info,
  TrendingDown,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { Alert } from "../_ui/alert";
import { avisosVisibles, type Aviso, type EstadoAviso } from "./estado";
import { useAvisos } from "./proveedor";

/** c35 pide al menos 5 s. */
const DURACION_MS = 8_000;

/** Un icono distinto por estado: el color nunca es la única señal. */
const APARIENCIA: Record<
  EstadoAviso,
  { Icono: LucideIcon; variante: "default" | "destructive" | "warning" | "success" }
> = {
  normal: { Icono: CircleCheck, variante: "success" },
  threshold: { Icono: Hourglass, variante: "warning" },
  fully_spent: { Icono: TriangleAlert, variante: "warning" },
  overspent: { Icono: TrendingDown, variante: "destructive" },
  no_funds: { Icono: Ban, variante: "warning" },
  ingreso: { Icono: ArrowDownToLine, variante: "success" },
  transferencia: { Icono: ArrowLeftRight, variante: "success" },
  gasto: { Icono: Check, variante: "success" },
  informacion: { Icono: Info, variante: "default" },
  duda: { Icono: CircleHelp, variante: "warning" },
};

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
      <p className="min-w-0 flex-1 break-words">{aviso.texto}</p>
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
