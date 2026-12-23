"use client";

// Anular un movimiento (F6-03c, PR 1). El proceso NO depende de que la pantalla siga montada: si la persona sale con el
// atrás mientras se envía, termina igual, también el comprobar, y lo dice con un aviso (c16).
import { useEffect, useRef, useState } from "react";
import type { SalidaMovimiento, SalidaMovimientoCreado } from "@/contracts/movements";
import { useAvisos } from "../../../../_avisos/proveedor";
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
  type Contenido,
} from "../../../movimiento/_movimiento/aviso";
import {
  useDetalleEnMemoria,
  useInvalidarEspacio,
  useOlvidarListas,
} from "../../../movimiento/_movimiento/consultas";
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
  const { avisar } = useAvisos();
  const escribir = useEscribir();
  const memoria = useDetalleEnMemoria(spaceId);
  const invalidarEspacio = useInvalidarEspacio(spaceId);
  const olvidarListas = useOlvidarListas(spaceId);
  const [clave] = useState(() => crypto.randomUUID());
  const [fase, setFase] = useState<Fase>("ver");
  const [incierto, setIncierto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nota, setNota] = useState<string | null>(null);
  const montado = useRef(true);
  /** Freno del doble toque: `disabled` llega después de que React repinta, esto es inmediato. */
  const enCurso = useRef(false);
  const enviado = useRef<Envio | null>(null);
  /** No se sabe si se anuló: al salir se olvida el detalle guardado (si no, volver mostraría los datos de antes). */
  const sinSaber = useRef(false);

  // Lo que está en vuelo cuenta para /entrar y para el aviso al salir.
  const pendiente = fase === "enviando" || fase === "comprobando" ? "cambio" : "nada";
  useEffect(() => {
    avisar({ tipo: "declarar", clave, pendiente });
  }, [avisar, clave, pendiente]);

  const ultimo = useRef({ memoria, avisar, clave, perfilId });
  useEffect(() => {
    ultimo.current = { memoria, avisar, clave, perfilId };
  });
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      const u = ultimo.current;
      if (sinSaber.current && enviado.current) u.memoria.olvidar(enviado.current.id);
      if (enCurso.current && enviado.current) {
        u.avisar({
          tipo: "abandonar",
          clave: u.clave,
          aviso: {
            ...avisoAnuladoSinSaber(enviado.current.monto, enviado.current.id),
            clave: u.clave,
            perfilId: u.perfilId,
          },
          enVuelo: true,
        });
      } else {
        u.avisar({ tipo: "declarar", clave: u.clave, pendiente: "nada" });
      }
    };
  }, []);

  const firmar = (c: Contenido) => ({ ...c, clave, perfilId });
  /** El proceso terminó: se quita lo pendiente y, si hay, queda el aviso. */
  const terminar = (c: Contenido | null) =>
    avisar({ tipo: "resuelto", clave, aviso: c ? firmar(c) : null });

  const anulado = (datos: SalidaMovimientoCreado) => {
    terminar(avisoAnulado(datos));
    sinSaber.current = false;
    enCurso.current = false;
    // La caché y el espacio entero (saldos, plan, listas): lo que está a la vista se vuelve a pedir ya.
    memoria.guardar(datos.movement.id, datos.movement);
    void invalidarEspacio();
    setIncierto(false);
    setFase("ver");
  };

  /** No se anuló, y se sabe: la pantalla lo dice; fuera de ella, un aviso. */
  const noSeAnulo = (envio: Envio, nuevo?: SalidaMovimiento, texto?: string) => {
    terminar(montado.current ? null : avisoNoSeAnulo(envio.monto));
    sinSaber.current = false;
    enCurso.current = false;
    if (nuevo) memoria.guardar(envio.id, nuevo);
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
        avisar({ tipo: "sesion_propia", clave, duda: false, cambio: true });
        enCurso.current = false;
        return;
      case "no_existe":
        // El 404 tiene que llegar a la consulta del detalle: escribir en la caché no produce un error.
        terminar(null);
        sinSaber.current = false;
        enCurso.current = false;
        void memoria.pedirDeNuevo(envio.id);
        void invalidarEspacio();
        return;
      case "no_se_sabe":
        olvidarListas();
        sinSaber.current = true;
        enCurso.current = false;
        if (montado.current) {
          setIncierto(true);
          setFase("ver");
        } else {
          memoria.olvidar(envio.id);
          avisar({
            tipo: "quedo_en_duda",
            clave,
            aviso: firmar(avisoAnuladoSinSaber(envio.monto, envio.id)),
          });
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
    if (enCurso.current) return;
    enCurso.current = true;
    const envio: Envio = { id: m.id, version: m.version, monto: m.amount };
    enviado.current = envio;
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
        terminar(avisoAnuladoSinDetalle());
        enCurso.current = false;
        void invalidarEspacio();
        setFase("ver");
        return;
      case "sesion":
        avisar({ tipo: "sesion_propia", clave, duda: false, cambio: true });
        enCurso.current = false;
        return;
      case "error":
        enCurso.current = false;
        if (montado.current) {
          terminar(null);
          setError(d.texto);
          setFase("confirmar");
        } else {
          terminar(avisoNoSeAnulo(envio.monto));
        }
        return;
      case "comprobar":
        await comprobar(envio);
        return;
    }
  }

  function alComprobar() {
    const envio = enviado.current;
    if (!envio || enCurso.current) return;
    enCurso.current = true;
    void comprobar(envio);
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
