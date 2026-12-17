"use client";

import { useId } from "react";
import { Alert } from "../_ui/alert";
import { Button } from "../_ui/button";
import { Input } from "../_ui/input";
import { Label } from "../_ui/label";

export function Campo({
  etiqueta,
  ayuda,
  ...props
}: { etiqueta: string; ayuda?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="mt-4">
      <Label htmlFor={id}>{etiqueta}</Label>
      <Input
        id={id}
        aria-describedby={ayuda ? `${id}-ayuda` : undefined}
        className="mt-1"
        {...props}
      />
      {ayuda ? (
        <p id={`${id}-ayuda`} className="mt-1 text-sm text-muted-foreground">
          {ayuda}
        </p>
      ) : null}
    </div>
  );
}

export function Aviso({ tipo, children }: { tipo: "error" | "info"; children: React.ReactNode }) {
  return (
    <Alert
      role={tipo === "error" ? "alert" : "status"}
      variant={tipo === "error" ? "destructive" : "default"}
      className="mt-4"
    >
      {children}
    </Alert>
  );
}

export function Boton({
  cargando,
  children,
  ...props
}: { cargando?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Button className="mt-6 w-full" disabled={cargando || props.disabled} {...props}>
      {cargando ? "Un momento…" : children}
    </Button>
  );
}
