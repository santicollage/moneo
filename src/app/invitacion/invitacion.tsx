"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { intentar, textoDeProblema, type Problema } from "../_cliente/api";
import { Aviso } from "../_cliente/campos";
import { leerTokenDelFragmento } from "../_invitacion/fragmento";
import { useTokenPendiente } from "../_invitacion/token";
import { MarcoAcceso } from "../_marco/marco-acceso";
import { useMe, type ResultadoRecarga } from "../_sesion/use-me";
import { Button, variantesBoton } from "../_ui/button";
import { Correo } from "../_ui/correo";
import { decidirInvitacion, type EntradaInvitacion } from "./decision";

type Aceptacion = NonNullable<EntradaInvitacion["aceptar"]>;

/**
 * Abrir un enlace de invitación (E-16 y E-17). El token entra por el fragmento `#t=…`, se guarda en la memoria de la
 * pestaña (provider) y se borra de la barra con `replaceState`: nunca viaja en una URL (S-6). Qué se muestra lo decide
 * `decidirInvitacion`.
 */
export function Invitacion() {
  const router = useRouter();
  const { token, guardar, limpiar } = useTokenPendiente();
  const [leido, setLeido] = useState(false);
  const [aceptar, setAceptar] = useState<Aceptacion | undefined>();
  const [recarga, setRecarga] = useState<ResultadoRecarga | undefined>();
  const [enviando, setEnviando] = useState(false);
  const trabajando = useRef(false);
  const aceptando = useRef(false);
  const hayToken = token !== null;

  // El fragmento se lee al abrir y cada vez que cambia (otro enlace en la misma pestaña, caso 28); siempre se borra.
  useEffect(() => {
    function leer() {
      const t = leerTokenDelFragmento(window.location.hash);
      if (window.location.hash !== "")
        window.history.replaceState(null, "", window.location.pathname);
      if (t !== null) {
        guardar(t);
        setAceptar(undefined);
        setRecarga(undefined);
        setEnviando(false);
      }
      setLeido(true);
    }
    leer();
    window.addEventListener("hashchange", leer);
    return () => window.removeEventListener("hashchange", leer);
  }, [guardar]);

  const me = useMe({ irAEntrarSi401: false, activa: hayToken });
  const conEspacio = (me.datos?.memberships.length ?? 0) > 0;
  const pedirVista = hayToken && me.datos !== undefined && !conEspacio;
  const vista = useQuery({
    queryKey: ["invitacion", "vista", token],
    enabled: pedirVista,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async () => {
      const r = await intentar("E-16", { body: { token: token ?? "" } });
      return r.ok
        ? ({ ok: true, datos: r.datos } as const)
        : ({ ok: false, problema: r.problema } as const);
    },
  });

  const decision = decidirInvitacion({
    hayToken,
    me: me.datos,
    meError: me.datos ? undefined : me.error,
    vista: vista.data,
    aceptar,
    recarga,
  });

  // Fila 7 y fila 8: primero se recarga E-10 (con un E-17 dudoso o recién aceptado) y luego se decide.
  useEffect(() => {
    if (trabajando.current) return;
    if (decision.vista === "recargar_me") {
      trabajando.current = true;
      void me.recargar().then((r) => {
        trabajando.current = false;
        setRecarga(r);
      });
    } else if (decision.vista === "ir_plan") {
      trabajando.current = true;
      void me.recargar().then((r) => {
        if (r === "con_espacio") {
          limpiar();
          router.replace("/plan");
          return;
        }
        // La recarga falló o no trae espacio: nunca se navega a ciegas (la guardia llevaría a /empezar).
        trabajando.current = false;
        setAceptar({ ok: false, problema: { code: "sin_respuesta", status: 0 } });
        setRecarga(r);
      });
    }
  }, [decision.vista, me, limpiar, router]);

  async function aceptarInvitacion() {
    if (aceptando.current || token === null) return;
    aceptando.current = true;
    setEnviando(true);
    const r = await intentar("E-17", { body: { token } });
    setAceptar(r.ok ? { ok: true } : { ok: false, problema: r.problema as Problema });
    if (!r.ok) {
      aceptando.current = false;
      setEnviando(false);
    }
  }

  if (!leido && !hayToken) return <Marco>Cargando…</Marco>;

  switch (decision.vista) {
    case "sin_token":
      return <Marco aviso="Abre otra vez el enlace que te enviaron." />;
    case "cargando":
    case "recargar_me":
    case "ir_plan":
      return <Marco>Cargando…</Marco>;
    case "sin_sesion":
      return (
        <Marco>
          <p className="mt-2 text-base">Para ver la invitación necesitas una cuenta de Moneo.</p>
          <div className="mt-6 flex flex-col gap-3">
            <Link href="/registro" className={variantesBoton({ variant: "default" })}>
              Crear cuenta
            </Link>
            <Link href="/entrar" className={variantesBoton({ variant: "outline" })}>
              Ya tengo cuenta
            </Link>
          </div>
        </Marco>
      );
    case "error_me":
      return (
        <Marco aviso={textoDeProblema(decision.problema)} error>
          <Button variant="outline" className="mt-4 w-full" onClick={me.reintentar}>
            Reintentar
          </Button>
        </Marco>
      );
    case "ya_en_espacio":
      return (
        <Marco>
          <p className="mt-2 text-base">Ya estás en «{decision.espacio}».</p>
          <Link href="/plan" className={`${variantesBoton({ variant: "default" })} mt-6 w-full`}>
            Ir al Plan
          </Link>
        </Marco>
      );
    case "invitacion":
      return (
        <Marco>
          <p className="mt-2 break-words text-base">
            <Correo valor={decision.invitadoPor} /> te invita a «{decision.espacio}»
          </p>
          <p className="mt-2 text-sm text-muted-foreground">Los dos verán y podrán cambiar todo.</p>
          <p className="mt-2 break-words text-sm text-muted-foreground">
            Entraste como <Correo valor={decision.correo} />
          </p>
          <Button
            className="mt-6 w-full"
            disabled={enviando}
            onClick={() => void aceptarInvitacion()}
          >
            {enviando ? "Un momento…" : "Aceptar"}
          </Button>
        </Marco>
      );
    case "no_sirve":
      return <Marco aviso="Este enlace ya no sirve. Pide uno nuevo a quien te invitó." error />;
    case "completo":
      return <Marco aviso="Este espacio ya está completo y el enlace dejó de servir." error />;
    case "espera":
      return (
        <Marco aviso={decision.mensaje} error>
          <Button className="mt-6 w-full" disabled>
            Aceptar
          </Button>
        </Marco>
      );
    case "texto":
      return <Marco aviso={decision.mensaje} error />;
  }
}

function Marco({
  aviso,
  error,
  children,
}: {
  aviso?: string;
  error?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <MarcoAcceso>
      <section>
        <h1 className="font-display text-2xl tracking-[-0.02em] text-foreground">Invitación</h1>
        {aviso ? <Aviso tipo={error ? "error" : "info"}>{aviso}</Aviso> : null}
        {children}
      </section>
    </MarcoAcceso>
  );
}
