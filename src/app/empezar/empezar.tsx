"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { intentar, textoDeProblema } from "../_cliente/api";
import { Aviso, Boton, Campo } from "../_cliente/campos";
import { MarcoAcceso } from "../_marco/marco-acceso";
import { decidirAcceso } from "../_sesion/acceso";
import { BloqueSalir } from "../_sesion/salir";
import { useMe } from "../_sesion/use-me";
import { Button } from "../_ui/button";
import { Correo } from "../_ui/correo";
import { Checkbox } from "../_ui/checkbox";
import { CLAVES_DE_LA_SEMILLA, clavesAEnviar, gruposDeLaSemilla, validarNombre } from "./datos";
import { decidirCreacion, type DecisionCreacion, type RespuestaCrear } from "./decision";

const GRUPOS = gruposDeLaSemilla();

/** Quien tiene sesión y todavía no tiene espacio: crea el suyo (E-11). Quien ya lo tiene va a /plan (decidirAcceso). */
export function Empezar() {
  const router = useRouter();
  const { datos, error, reintentar, recargar } = useMe();
  const decision = decidirAcceso({ datos, error, zona: "empezar" });
  const destino = decision.accion === "ir" ? decision.destino : null;

  const [nombre, setNombre] = useState("");
  const [errorNombre, setErrorNombre] = useState<string | null>(null);
  const [marcadas, setMarcadas] = useState<ReadonlySet<string>>(
    () => new Set(CLAVES_DE_LA_SEMILLA),
  );
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [creado, setCreado] = useState(false);
  const [recargando, setRecargando] = useState(false);
  const enCurso = useRef(false);

  useEffect(() => {
    if (destino) router.replace(destino);
  }, [destino, router]);

  function aplicar(d: DecisionCreacion) {
    if (d.accion === "ir") return router.replace(d.destino);
    if (d.accion === "creado_sin_recarga") {
      setCreado(true);
      return;
    }
    if (d.accion === "formulario") setMensaje(d.mensaje);
    setGuardando(false);
    enCurso.current = false;
  }

  async function resolver(respuesta: RespuestaCrear) {
    let d = decidirCreacion({ respuesta, recarga: "pendiente" });
    if (d.accion === "recargar") {
      d = decidirCreacion({ respuesta, recarga: await recargar() });
    }
    aplicar(d);
  }

  async function crear(e: React.FormEvent) {
    e.preventDefault();
    if (enCurso.current) return;
    const v = validarNombre(nombre);
    if (!v.ok) return setErrorNombre(v.error);
    enCurso.current = true;
    setErrorNombre(null);
    setMensaje(null);
    setGuardando(true);
    const r = await intentar("E-11", {
      body: { name: v.nombre, seedCategories: clavesAEnviar(marcadas) },
    });
    await resolver(r.ok ? { ok: true } : { ok: false, problema: r.problema });
  }

  async function reintentarRecarga() {
    setRecargando(true);
    const r = await recargar();
    setRecargando(false);
    if (r === "con_espacio") router.replace("/plan");
    else setMensaje("Todavía no pudimos cargar tu espacio. Intenta de nuevo.");
  }

  function alternar(clave: string, marcada: boolean) {
    setMarcadas((previas) => {
      const nuevas = new Set(previas);
      if (marcada) nuevas.add(clave);
      else nuevas.delete(clave);
      return nuevas;
    });
  }

  return (
    <MarcoAcceso>
      <section>
        <h1 className="font-display text-2xl tracking-[-0.02em] text-foreground">Empezar</h1>
        {decision.accion === "error" && error ? (
          <>
            <Aviso tipo="error">{textoDeProblema(error)}</Aviso>
            <Button variant="outline" className="mt-4 w-full" onClick={reintentar}>
              Reintentar
            </Button>
          </>
        ) : null}
        {decision.accion === "esperar" || decision.accion === "ir" ? (
          <Aviso tipo="info">Cargando…</Aviso>
        ) : null}
        {decision.accion === "mostrar" && datos ? (
          <>
            {creado ? (
              <>
                <Aviso tipo="info">Tu espacio se creó. Falta cargarlo.</Aviso>
                {mensaje ? <Aviso tipo="error">{mensaje}</Aviso> : null}
                <Button
                  className="mt-4 w-full"
                  disabled={recargando}
                  onClick={() => void reintentarRecarga()}
                >
                  {recargando ? "Un momento…" : "Reintentar"}
                </Button>
              </>
            ) : (
              <>
                <Aviso tipo="info">
                  Si tu pareja ya creó el espacio, abre el enlace que te envió. No crees otro: en
                  esta versión no se puede borrar.
                </Aviso>
                <form onSubmit={(e) => void crear(e)} noValidate>
                  <Campo
                    etiqueta="Nombre del espacio"
                    autoComplete="off"
                    value={nombre}
                    onChange={(e) => setNombre(e.target.value)}
                    aria-invalid={errorNombre !== null}
                  />
                  {errorNombre ? <Aviso tipo="error">{errorNombre}</Aviso> : null}
                  <p className="mt-6 text-base font-medium text-foreground">
                    Categorías para empezar
                  </p>
                  {GRUPOS.map((g) => (
                    <fieldset key={g.grupo} className="mt-3">
                      <legend className="text-sm font-semibold text-muted-foreground">
                        {g.titulo}
                      </legend>
                      {g.categorias.map((c) => (
                        <label key={c.clave} className="flex min-h-11 items-center gap-3 text-base">
                          <Checkbox
                            checked={marcadas.has(c.clave)}
                            onCheckedChange={(v) => alternar(c.clave, v)}
                          />
                          {c.nombre}
                        </label>
                      ))}
                    </fieldset>
                  ))}
                  {mensaje ? <Aviso tipo="error">{mensaje}</Aviso> : null}
                  <Boton type="submit" cargando={guardando}>
                    Crear espacio
                  </Boton>
                </form>
              </>
            )}
            <p className="mt-6 break-words text-sm" data-testid="identidad">
              Hola, <Correo valor={datos.profile.displayName} /> (
              <Correo valor={datos.profile.email} />)
            </p>
            <BloqueSalir />
          </>
        ) : null}
      </section>
    </MarcoAcceso>
  );
}
