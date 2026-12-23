"use client";

// Anular un movimiento (F6-03c, PR 1). Lo que pasa si la persona sale con la petición en vuelo está en `cambio-en-vuelo.ts`.
import { useState } from "react";
import type { SalidaMovimiento, SalidaMovimientoCreado } from "@/contracts/movements";
import { Aviso } from "../../../../_cliente/campos";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "../../../../_ui/alert-dialog";
import { Alert } from "../../../../_ui/alert";
import { Button } from "../../../../_ui/button";
import { Correo } from "../../../../_ui/correo";
import {
  decidirAnular,
  decidirTrasReleer,
  efectoAnular,
  tituloAnular,
  type Lectura,
} from "../../../movimiento/_movimiento/anular";
import {
  avisoAnulado,
  avisoAnuladoSinDetalle,
  avisoAnuladoSinSaber,
  avisoNoSeAnulo,
} from "../../../movimiento/_movimiento/aviso";
import { useCambioEnVuelo } from "../../../movimiento/_movimiento/cambio-en-vuelo";
import { useInvalidarEspacio } from "../../../movimiento/_movimiento/consultas";
import { TEXTO_NO_SABEMOS_ANULO } from "../../../movimiento/_movimiento/textos";
import { useEscribir } from "../../_cuentas/consultas";

type Fase = "ver" | "confirmar" | "enviando" | "comprobando";
type Envio = { id: string; version: number; monto: string };

export function AnularMovimiento({
  movimiento: m,
  spaceId,
  perfilId,
}: {
  movimiento: SalidaMovimiento;
  spaceId: string;
  perfilId: string;
}) {
  const escribir = useEscribir();
  const invalidarEspacio = useInvalidarEspacio(spaceId);
  const [fase, setFase] = useState<Fase>("ver");
  const [incierto, setIncierto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nota, setNota] = useState<string | null>(null);
  const cambio = useCambioEnVuelo<Envio>({
    spaceId,
    perfilId,
    enVuelo: fase === "enviando" || fase === "comprobando",
    avisoSinSaber: avisoAnuladoSinSaber,
  });

  const anulado = (datos: SalidaMovimientoCreado) => {
    cambio.terminar(avisoAnulado(datos));
    // La caché y el espacio entero (saldos, plan, listas): lo que está a la vista se vuelve a pedir ya.
    cambio.memoria.guardar(datos.movement.id, datos.movement);
    void invalidarEspacio();
    setIncierto(false);
    setFase("ver");
  };

  /** No se anuló, y se sabe: la pantalla lo dice; fuera de ella, un aviso. */
  const noSeAnulo = (envio: Envio, nuevo?: SalidaMovimiento, texto?: string) => {
    cambio.terminar(cambio.estaMontado() ? null : avisoNoSeAnulo(envio.monto));
    if (nuevo) cambio.memoria.guardar(envio.id, nuevo);
    void invalidarEspacio();
    setIncierto(false);
    setNota(texto ?? null);
    setFase("ver");
  };

  async function comprobar(envio: Envio) {
    setFase("comprobando");
    // Con `useEscribir`: un 401 aquí también lleva a /entrar. No es una consulta: no pasa por la caché.
    const r = await escribir("E-27", { params: { spaceId, movementId: envio.id } });
    const lectura: Lectura = r.ok
      ? { ok: true, movimiento: r.datos }
      : { ok: false, problema: r.problema };
    const d = decidirTrasReleer(lectura, envio.version);
    switch (d.tipo) {
      case "sesion":
        cambio.sesionTerminada();
        return;
      case "no_existe":
        // El 404 tiene que llegar a la consulta del detalle: escribir en la caché no produce un error.
        cambio.terminar(null);
        void cambio.memoria.pedirDeNuevo(envio.id);
        void invalidarEspacio();
        return;
      case "no_se_sabe":
        cambio.noSeSabe(envio);
        if (cambio.estaMontado()) {
          setIncierto(true);
          setFase("ver");
        }
        return;
      case "anulado":
        if (lectura.ok) anulado({ movement: lectura.movimiento });
        return;
      case "solo_lectura":
        if (lectura.ok) noSeAnulo(envio, lectura.movimiento);
        return;
      case "igual":
      case "cambio":
        if (lectura.ok) noSeAnulo(envio, lectura.movimiento, d.texto);
        return;
    }
  }

  async function anular() {
    const envio: Envio = { id: m.id, version: m.version, monto: m.amount };
    if (!cambio.empezar(envio)) return;
    setError(null);
    setNota(null);
    setFase("enviando");
    const r = await escribir("E-31", {
      params: { spaceId, movementId: envio.id },
      body: { version: envio.version },
    });
    const d = decidirAnular(r);
    switch (d.tipo) {
      case "anulado":
        if (r.ok) anulado(r.datos);
        return;
      case "anulado_sin_detalle":
        cambio.terminar(avisoAnuladoSinDetalle());
        void invalidarEspacio();
        setFase("ver");
        return;
      case "sesion":
        cambio.sesionTerminada();
        return;
      case "error":
        cambio.terminar(cambio.estaMontado() ? null : avisoNoSeAnulo(envio.monto));
        setError(d.texto);
        setFase("confirmar");
        return;
      case "comprobar":
        await comprobar(envio);
        return;
    }
  }

  function alComprobar() {
    const envio = cambio.retomar();
    if (envio) void comprobar(envio);
  }

  const enviando = fase === "enviando";
  const [efecto, definitivo] = efectoAnular(m);
  return (
    <>
      {nota ? <Aviso tipo="info">{nota}</Aviso> : null}
      {incierto ? (
        <>
          <Alert role="status" variant="warning" className="mt-4">
            {TEXTO_NO_SABEMOS_ANULO}
          </Alert>
          <Button
            variant="outline"
            className="mt-4 w-full"
            disabled={fase === "comprobando"}
            onClick={alComprobar}
          >
            {fase === "comprobando" ? "Comprobando…" : "Comprobar"}
          </Button>
        </>
      ) : fase === "comprobando" ? (
        <p role="status" className="mt-4 text-base text-foreground">
          Comprobando…
        </p>
      ) : (
        <AlertDialog
          open={fase === "confirmar" || enviando}
          onOpenChange={(abierto) => {
            if (abierto && fase === "ver") setFase("confirmar");
            else if (!abierto && fase === "confirmar") setFase("ver");
          }}
        >
          <AlertDialogTrigger render={<Button variant="ghost" className="mt-4 w-full" />}>
            Anular movimiento
          </AlertDialogTrigger>
          {/* EN-38: una palabra larga no ensancha el diálogo; las columnas pueden encogerse. */}
          <AlertDialogContent className="grid-cols-1 break-words [&>*]:min-w-0">
            <AlertDialogHeader className="grid-cols-1 place-items-stretch text-left [&>*]:min-w-0">
              <AlertDialogTitle className="break-words">{tituloAnular(m)}</AlertDialogTitle>
              <AlertDialogDescription className="break-words">
                <Correo valor={efecto} />
              </AlertDialogDescription>
            </AlertDialogHeader>
            <p className="text-base text-foreground">{definitivo}</p>
            {error ? <Aviso tipo="error">{error}</Aviso> : null}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={enviando}>Cancelar</AlertDialogCancel>
              <AlertDialogAction disabled={enviando} onClick={() => void anular()}>
                {enviando ? "Anulando…" : "Anular"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
