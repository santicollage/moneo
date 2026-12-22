"use client";

// Lo que reemplaza al formulario cuando no se puede seguir editando (F6-03a, c39, c44 y c45).
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { Aviso } from "../../../_cliente/campos";
import { mostrarMonto } from "../../../_cliente/dinero";
import { Alert } from "../../../_ui/alert";
import { Button } from "../../../_ui/button";
import { Correo } from "../../../_ui/correo";
import { RUTA_LISTA } from "../../cuentas/movimientos/_movimientos/filtros";
import { useMovimiento } from "./consultas";
import type { Sobre } from "./envio";
import { TEXTO_ANULADO, TEXTO_DUDA, TEXTO_REUSADA, textoReusadaCon } from "./textos";

/** No se sabe si se guardó: lo enviado, en solo lectura, y dos salidas. Pinta el sobre, no lo que E-28 diga ahora. */
export function PantallaDuda({
  sobre,
  texto,
  enviando,
  alReintentar,
  alDescartar,
}: {
  sobre: Sobre;
  texto: string | null;
  enviando: boolean;
  alReintentar: () => void;
  alDescartar: () => void;
}) {
  const mensaje = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!enviando) mensaje.current?.focus();
  }, [enviando]);
  return (
    <>
      <Alert
        ref={mensaje}
        tabIndex={-1}
        role="alert"
        variant="warning"
        className="mt-4 outline-none"
      >
        <p>{TEXTO_DUDA}</p>
        {texto ? <p className="mt-2">{texto}</p> : null}
      </Alert>
      <div className="mt-4 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
        <p className="text-base">{sobre.titulo}</p>
        <p className="mt-1 font-display text-2xl whitespace-nowrap">{mostrarMonto(sobre.monto)}</p>
        <p className="mt-2 break-words text-base">
          <Correo valor={sobre.resumen} />
        </p>
        {sobre.nota ? <p className="mt-2 break-words text-base">{sobre.nota}</p> : null}
      </div>
      <Button className="mt-6 w-full" disabled={enviando} onClick={alReintentar}>
        {enviando ? "Guardando…" : "Reintentar"}
      </Button>
      <Button variant="outline" className="mt-3 w-full" disabled={enviando} onClick={alDescartar}>
        Descartar
      </Button>
    </>
  );
}

export function PantallaAnulado({
  alRegistrar,
  alVolver,
}: {
  alRegistrar: () => void;
  alVolver: () => void;
}) {
  return (
    <>
      <Aviso tipo="info">{TEXTO_ANULADO}</Aviso>
      <Button className="mt-6 w-full" onClick={alRegistrar}>
        Registrar de nuevo
      </Button>
      <Button variant="outline" className="mt-3 w-full" onClick={alVolver}>
        Volver
      </Button>
    </>
  );
}

/** Ya se guardó con otros datos: dice cuánto (E-27) o, si eso falla, solo que se guardó. Nunca ofrece guardar otra vez. */
export function PantallaReusada({
  spaceId,
  movementId,
  alVolver,
}: {
  spaceId: string;
  movementId: string | undefined;
  alVolver: () => void;
}) {
  const router = useRouter();
  const movimiento = useMovimiento(spaceId, movementId);
  return (
    <>
      <Aviso tipo="info">
        {movimiento.data ? textoReusadaCon(mostrarMonto(movimiento.data.amount)) : TEXTO_REUSADA}
      </Aviso>
      {movementId !== undefined ? (
        // Reemplaza al formulario, que ya no sirve: «Volver» desde el detalle no cae en uno vacío (F6-03b, c13).
        <Button
          className="mt-6 w-full"
          onClick={() => router.replace(`${RUTA_LISTA}/${encodeURIComponent(movementId)}`)}
        >
          Ver el movimiento
        </Button>
      ) : null}
      <Button variant="outline" className="mt-3 w-full" onClick={alVolver}>
        Volver
      </Button>
    </>
  );
}
