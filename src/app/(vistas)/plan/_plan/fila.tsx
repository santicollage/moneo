"use client";

import { mostrarMonto } from "../../../_cliente/dinero";
import { cn } from "../../../_ui/utils";
import { barraDe, textoDeFila, type Barra, type CategoriaDelPlan } from "./plan";

/** La tabla de escritorio (F6-04-D3): una sola rejilla; encabezado y filas heredan sus columnas. */
export const TABLA = "lg:grid lg:grid-cols-[minmax(0,1fr)_repeat(3,auto)] lg:gap-x-3";
export const COLUMNAS = "lg:col-span-4 lg:grid lg:grid-cols-subgrid";

const TONO: Record<Barra["tono"], string> = {
  normal: "bg-primary",
  umbral: "bg-warning",
  completa: "bg-muted-foreground",
  sobregiro: "bg-destructive",
};

export function BarraDeGasto({ barra }: { barra: Barra }) {
  return (
    <span
      data-testid="barra"
      data-tono={barra.tono}
      aria-hidden="true"
      className="mt-1 block h-2 overflow-hidden rounded-full bg-bar-track"
    >
      <span
        className={cn("block h-full", TONO[barra.tono])}
        style={{ width: `${barra.porcentaje}%` }}
      />
    </span>
  );
}

const CHIP: Partial<Record<CategoriaDelPlan["status"], string>> = {
  threshold: "bg-warning-surface text-warning-foreground",
  overspent: "bg-danger-surface text-danger-foreground",
};

/** c17: el estado en palabras; en umbral y en sobregiro, además, como chip de alerta. */
export function EstadoDeCategoria({ categoria }: { categoria: CategoriaDelPlan }) {
  const chip = CHIP[categoria.status];
  return (
    <span
      data-testid="estado"
      className={cn("inline-block max-w-full break-words", chip && "rounded-md px-2 py-0.5", chip)}
    >
      {textoDeFila(categoria)}
    </span>
  );
}

/** Toda la fila abre la hoja. En móvil, nombre y estado; en escritorio, además las tres cifras. */
export function FilaCategoria({
  categoria,
  alAbrir,
}: {
  categoria: CategoriaDelPlan;
  alAbrir: () => void;
}) {
  const barra = barraDe(categoria);
  const cifras = [
    ["Asignado", categoria.allocated],
    ["Gastado", categoria.spent],
    ["Disponible", categoria.available],
  ] as const;
  return (
    <button
      type="button"
      data-testid="fila"
      onClick={alAbrir}
      className={cn("block min-h-11 w-full py-2 text-left lg:items-center", COLUMNAS)}
    >
      <span className="block min-w-0">
        <span className="block font-semibold break-words">{categoria.name}</span>
        <span className="block text-sm">
          <EstadoDeCategoria categoria={categoria} />
        </span>
        {barra ? <BarraDeGasto barra={barra} /> : null}
      </span>
      {cifras.map(([nombre, monto]) => (
        <span key={nombre} data-testid="cifra" className="amount hidden text-right lg:block">
          <span className="sr-only">{nombre} </span>
          {mostrarMonto(monto)}
        </span>
      ))}
    </button>
  );
}
