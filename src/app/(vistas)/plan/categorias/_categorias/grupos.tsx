"use client";

import { cn } from "../../../../_ui/utils";
import { ETIQUETA_GRUPO, GRUPOS_EN_ORDEN, type GrupoDeCategoria } from "./etiquetas";

/** Los grupos como radios nativos, como «Tengo / Debo»: el radio cubre toda la etiqueta, así que todo el recuadro es zona táctil. */
export function SelectorGrupo({
  valor,
  alCambiar,
  nombre,
}: {
  valor: GrupoDeCategoria;
  alCambiar: (grupo: GrupoDeCategoria) => void;
  nombre: string;
}) {
  return (
    <fieldset className="mt-4">
      <legend className="text-base font-medium text-foreground">Grupo</legend>
      <div className="mt-1 grid grid-cols-2 gap-2">
        {GRUPOS_EN_ORDEN.map((g) => (
          <label
            key={g}
            className={cn(
              "relative flex min-h-12 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border px-2 text-center text-base font-semibold has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
              valor === g
                ? "border-primary bg-primary text-primary-foreground"
                : "border-input bg-field text-foreground",
            )}
          >
            <input
              type="radio"
              name={nombre}
              value={g}
              checked={valor === g}
              onChange={() => alCambiar(g)}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
            {ETIQUETA_GRUPO[g]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
