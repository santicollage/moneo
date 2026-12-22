"use client";

// Controles del formulario de registro (F6-03a). Las opciones llevan `data-opcion`: al primer contacto sueltan el foco del
// campo de texto (c24), así el teclado del teléfono se cierra sin perder el toque.
import { useEffect, useId, useRef } from "react";
import { cn } from "../../../_ui/utils";
import { ErrorCampo } from "../../cuentas/_cuentas/controles";

export { ErrorCampo };

const CHIP =
  "relative flex min-h-12 min-w-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border text-base font-semibold has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:disabled]:cursor-default";
const colores = (activo: boolean) =>
  activo
    ? "border-primary bg-primary text-primary-foreground"
    : "border-input bg-field text-foreground";

/** Un grupo con título. `min-w-0`: sin él, un <fieldset> crece con su contenido y desborda en 360 px. */
export function Grupo({
  titulo,
  error,
  children,
  className,
}: {
  titulo: string;
  error?: string | null;
  children: React.ReactNode;
  className?: string;
}) {
  const id = useId();
  const caja = useRef<HTMLFieldSetElement>(null);
  // Un rechazo del servidor bloqueó el formulario y el foco se perdió: va al grupo que hay que corregir, no a un campo de
  // texto, que abriría el teclado.
  useEffect(() => {
    if (error) caja.current?.focus();
  }, [error]);
  return (
    <fieldset
      ref={caja}
      tabIndex={-1}
      aria-describedby={error ? id : undefined}
      className={cn("mt-5 min-w-0 scroll-my-4 outline-none", className)}
    >
      <legend className="text-base font-medium text-foreground">{titulo}</legend>
      {children}
      {error ? <ErrorCampo id={id}>{error}</ErrorCampo> : null}
    </fieldset>
  );
}

/** Un radio nativo que cubre toda la etiqueta: flechas, Espacio y lector de pantalla funcionan solos. */
export function OpcionRadio({
  nombre,
  valor,
  elegido,
  alElegir,
  testid,
  className,
  children,
}: {
  nombre: string;
  valor: string;
  elegido: boolean;
  alElegir: () => void;
  testid?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label
      data-opcion=""
      data-testid={testid}
      className={cn(CHIP, "px-3 text-center", colores(elegido), className)}
    >
      <input
        type="radio"
        name={nombre}
        value={valor}
        checked={elegido}
        onChange={alElegir}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      />
      {children}
    </label>
  );
}

/** Un botón con forma de chip: recientes, categorías y subcategorías (estas con `aria-pressed`). */
export function OpcionBoton({
  activo = false,
  className,
  ...props
}: { activo?: boolean } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      data-opcion=""
      className={cn(CHIP, "max-w-full px-4 py-2 text-left", colores(activo), className)}
      {...props}
    />
  );
}
