"use client";

import { useId, useState } from "react";
import { Correo } from "../../../_ui/correo";
import { Input } from "../../../_ui/input";
import { Label } from "../../../_ui/label";
import { etiquetaTitular } from "../../cuentas/_cuentas/etiquetas";
import { ErrorCampo, Grupo, OpcionRadio } from "./controles";
import {
  errorFecha,
  FECHA_MINIMA,
  fechaDeOpcion,
  opcionFecha,
  textoOtroMes,
  type Contexto,
} from "./formulario";

/** Las cuentas con su titular siempre a la vista, también las propias (c17): dos «Nequi» se distinguen sin tocarlas. */
export function ElegirCuenta({
  titulo,
  nombre,
  cuentas,
  valor,
  alElegir,
  error,
  children,
}: {
  titulo: string;
  nombre: string;
  cuentas: Contexto["accounts"];
  valor: string | null;
  alElegir: (id: string) => void;
  error?: string | null;
  children?: React.ReactNode;
}) {
  return (
    <Grupo titulo={titulo} error={error}>
      {children}
      <div className="mt-1 flex flex-wrap gap-2">
        {cuentas.map((c) => (
          <OpcionRadio
            key={c.id}
            nombre={nombre}
            valor={c.id}
            elegido={valor === c.id}
            alElegir={() => alElegir(c.id)}
            testid="cuenta"
            className="max-w-full flex-col items-start px-4 py-2 text-left"
          >
            <span className="block max-w-full min-w-0 break-words">{c.name}</span>
            <span className="block max-w-full min-w-0 break-words text-sm font-normal">
              <Correo valor={etiquetaTitular(c.holder)} />
            </span>
          </OpcionRadio>
        ))}
      </div>
    </Grupo>
  );
}

const OPCIONES = [
  ["hoy", "Hoy"],
  ["ayer", "Ayer"],
  ["otra", "Otra fecha"],
] as const;

/** «Hoy» y «Ayer» salen del `today` de E-28 (c20). El chip se deduce de la fecha: si cambia el día, la fecha no se mueve. */
export function ElegirFecha({
  fecha,
  today,
  alCambiar,
  errorServidor,
}: {
  fecha: string;
  today: string;
  alCambiar: (fecha: string) => void;
  errorServidor?: string | null;
}) {
  const id = useId();
  const [otra, setOtra] = useState(false);
  const opcion = otra ? "otra" : opcionFecha(fecha, today);
  const errorPropio = errorFecha(fecha, today);
  const otroMes = textoOtroMes(fecha, today);

  function elegir(o: (typeof OPCIONES)[number][0]) {
    setOtra(o === "otra");
    if (o !== "otra") alCambiar(fechaDeOpcion(o, today));
  }
  return (
    <Grupo titulo="Fecha" error={errorPropio === null ? errorServidor : null}>
      <div className="mt-1 flex flex-wrap gap-2">
        {OPCIONES.map(([o, texto]) => (
          <OpcionRadio
            key={o}
            nombre="fecha"
            valor={o}
            elegido={opcion === o}
            alElegir={() => elegir(o)}
            className="flex-auto"
          >
            {texto}
          </OpcionRadio>
        ))}
      </div>
      {opcion === "otra" ? (
        <div className="mt-3">
          <Label htmlFor={id}>Fecha</Label>
          <Input
            id={id}
            type="date"
            className="mt-1"
            min={FECHA_MINIMA}
            max={today}
            value={fecha}
            aria-invalid={errorPropio ? true : undefined}
            aria-describedby={errorPropio ? `${id}-error` : undefined}
            onChange={(e) => alCambiar(e.target.value)}
          />
          {errorPropio ? <ErrorCampo id={`${id}-error`}>{errorPropio}</ErrorCampo> : null}
        </div>
      ) : null}
      {otroMes ? <p className="mt-2 text-base text-foreground">{otroMes}</p> : null}
    </Grupo>
  );
}
