"use client";

// Controles de los formularios de Cuentas (F6-02b): campo con error, lista desplegable nativa y el selector «Tengo / Debo».
import { useId } from "react";
import { Input } from "../../../_ui/input";
import { Label } from "../../../_ui/label";
import { cn } from "../../../_ui/utils";
import type { Modo } from "./saldo";

export function ErrorCampo({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-1 text-sm text-danger-foreground">
      {children}
    </p>
  );
}

/** Etiqueta + campo + ayuda + error ligados por `id`. Sirve con el `ref` de react-hook-form. */
export function CampoCuenta({
  etiqueta,
  ayuda,
  error,
  ...props
}: { etiqueta: string; ayuda?: string; error?: string } & React.ComponentProps<typeof Input>) {
  const id = useId();
  const describe = [ayuda ? `${id}-ayuda` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="mt-4">
      <Label htmlFor={id}>{etiqueta}</Label>
      <Input
        id={id}
        className="mt-1"
        aria-invalid={error ? true : undefined}
        aria-describedby={describe || undefined}
        {...props}
      />
      {ayuda ? (
        <p id={`${id}-ayuda`} className="mt-1 text-sm text-muted-foreground">
          {ayuda}
        </p>
      ) : null}
      {error ? <ErrorCampo id={`${id}-error`}>{error}</ErrorCampo> : null}
    </div>
  );
}

/** Lista desplegable nativa: en el teléfono abre el selector del sistema (mejor que una propia con tres opciones). */
export function ListaCuenta({
  etiqueta,
  ayuda,
  error,
  children,
  className,
  ...props
}: {
  etiqueta: string;
  ayuda?: string;
  error?: string;
} & React.ComponentProps<"select">) {
  const id = useId();
  const describe = [ayuda ? `${id}-ayuda` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="mt-4">
      <Label htmlFor={id}>{etiqueta}</Label>
      <select
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describe || undefined}
        className={cn(
          "mt-1 h-12 w-full min-w-0 rounded-[var(--radius-control)] border border-input bg-field px-3 text-base text-foreground outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      {ayuda ? (
        <p id={`${id}-ayuda`} className="mt-1 text-sm text-muted-foreground">
          {ayuda}
        </p>
      ) : null}
      {error ? <ErrorCampo id={`${id}-error`}>{error}</ErrorCampo> : null}
    </div>
  );
}

/**
 * «Tengo» / «Debo» (D5): pone el signo del saldo. Son radios de verdad (el atrás, el teclado y el lector de pantalla
 * funcionan); el radio cubre toda la etiqueta, así que todo el recuadro es zona táctil.
 */
export function SelectorModo({
  valor,
  alCambiar,
  nombre,
}: {
  valor: Modo;
  alCambiar: (modo: Modo) => void;
  nombre: string;
}) {
  return (
    <fieldset className="mt-4">
      <legend className="text-base font-medium text-foreground">El saldo es de lo que…</legend>
      <div className="mt-1 grid grid-cols-2 gap-2">
        {(["tengo", "debo"] as const).map((modo) => (
          <label
            key={modo}
            className={cn(
              "relative flex h-12 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border text-base font-semibold has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
              valor === modo
                ? "border-primary bg-primary text-primary-foreground"
                : "border-input bg-field text-foreground",
            )}
          >
            <input
              type="radio"
              name={nombre}
              value={modo}
              checked={valor === modo}
              onChange={() => alCambiar(modo)}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
            {modo === "tengo" ? "Tengo" : "Debo"}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
