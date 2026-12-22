"use client";

import { useMutation } from "@tanstack/react-query";
import { X } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useReducer, useRef, useState } from "react";
import type { SalidaMovimientoCreado } from "@/contracts/movements";
import { useAvisos } from "../../../_avisos/proveedor";
import { textoDeProblema } from "../../../_cliente/api";
import { Aviso } from "../../../_cliente/campos";
import { leerMonto } from "../../../_cliente/dinero";
import { useVolver } from "../../../_marco/volver";
import { Button, variantesBoton } from "../../../_ui/button";
import { Correo } from "../../../_ui/correo";
import { cn } from "../../../_ui/utils";
import { CampoCuenta } from "../../cuentas/_cuentas/controles";
import { avisoAlSalir, avisoDuda, type Contenido } from "../_movimiento/aviso";
import { ElegirCategoria } from "../_movimiento/categoria";
import {
  personaActual,
  problemaDe,
  useContextoEspacio,
  useContextoRegistro,
  useInvalidarEspacio,
  useOlvidarListas,
} from "../_movimiento/consultas";
import { Grupo, OpcionRadio } from "../_movimiento/controles";
import { ElegirCuenta, ElegirFecha } from "../_movimiento/cuenta-y-fecha";
import { decidirGuardar, type ResultadoGuardar } from "../_movimiento/decision-guardar";
import {
  opcionesGuardar,
  pantallaInicial,
  peticionDe,
  reducirPantalla,
  type AccionPantalla,
  type Sobre,
} from "../_movimiento/envio";
import {
  cambiarTipo,
  cuerpoDe,
  elegirDesde,
  errorMonto,
  errorNota,
  estadoInicial,
  ETIQUETA_TIPO,
  faltantes,
  hayAlgoEscrito,
  leerParametros,
  pideCategoria,
  quitarCampo,
  resumen,
  sePuedeGuardar,
  textoFalta,
  TIPOS_EN_ORDEN,
  type CampoRechazado,
  type Estado,
} from "../_movimiento/formulario";
import { useConfirmarAlRecargar, useSinRecargaAlDeslizar } from "../_movimiento/proteccion";
import { PantallaAnulado, PantallaDuda, PantallaReusada } from "../_movimiento/resultados";
import { TEXTO_SIN_CUENTAS, TEXTO_UNA_CUENTA } from "../_movimiento/textos";

/** `/movimiento/nuevo` (E-28 y E-29): registrar gasto, ingreso, transferencia o reembolso sin duplicar nunca. */
export function Nuevo() {
  const { spaceId, perfilId } = useContextoEspacio();
  const parametros = useSearchParams();
  useSinRecargaAlDeslizar();
  if (spaceId === undefined || perfilId === undefined) return null;
  return (
    // La clave: si en otra pestaña entra otra persona, este formulario (y su duda) no pasa a sus manos.
    <Registro
      key={`${spaceId} ${perfilId}`}
      spaceId={spaceId}
      perfilId={perfilId}
      inicial={leerParametros(new URLSearchParams(parametros))}
    />
  );
}

type Errores = Partial<Record<CampoRechazado, string>>;

const esCampoDeTexto = (e: Element | null): e is HTMLInputElement =>
  e instanceof HTMLInputElement && e.type === "text";

function Registro({
  spaceId,
  perfilId,
  inicial,
}: {
  spaceId: string;
  perfilId: string;
  inicial: ReturnType<typeof leerParametros>;
}) {
  const { avisar } = useAvisos();
  const volver = useVolver();
  const invalidar = useInvalidarEspacio(spaceId);
  const olvidarListas = useOlvidarListas(spaceId);
  const registro = useContextoRegistro(spaceId);
  const ctx = registro.data;

  const [estado, setEstado] = useState<Estado>(() => estadoInicial(inicial.tipo, null));
  const [errores, setErrores] = useState<Errores>({});
  const [enTexto, setEnTexto] = useState(false);
  // Mientras el dedo está abajo la barra de «Guardar» no se mueve: si pasara a fija, taparía lo que se está tocando y el
  // toque se perdería (c24, c26). Se acomoda cuando el toque termina.
  const tocando = useRef(false);
  const respaldo = useRef<ReturnType<typeof setTimeout>>(undefined);
  const alEnfocar = () => {
    if (!tocando.current) setEnTexto(esCampoDeTexto(document.activeElement));
  };
  const alSoltar = () => {
    clearTimeout(respaldo.current);
    tocando.current = false;
    alEnfocar();
  };
  // Lo que vino puesto al llegar E-28. Solo la primera vez: una recarga nunca cambia lo elegido.
  const [alAbrir, setAlAbrir] = useState<{ cuenta: string | null; fecha: string | null } | null>(
    null,
  );
  if (ctx && alAbrir === null) {
    const cuenta = ctx.accounts.find((c) => c.id === inicial.cuenta)?.id ?? null;
    setAlAbrir({ cuenta, fecha: ctx.today });
    setEstado((e) => ({ ...e, cuenta, fecha: ctx.today }));
  }

  // ───────── Enviar ─────────
  const [pantalla, despachar] = useReducer(reducirPantalla, null, () =>
    pantallaInicial(crypto.randomUUID()),
  );
  const [dudas] = useState(() => new Set<string>());
  const montado = useRef(true);
  /** El envío en vuelo. También impide un segundo toque antes de que la pantalla se repinte. */
  const enCurso = useRef<{ clave: string; sobre: Sobre } | null>(null);

  // En las OPCIONES de `useMutation`, no en `mutate()`: estos sí corren si la persona ya salió de la pantalla (c43).
  const guardar = useMutation({
    ...opcionesGuardar(dudas, async () => (await personaActual()) === perfilId),
    onSuccess: (r) => alResponder({ ok: true, status: r.status, datos: r.datos }, r.datos),
    onError: (error) =>
      alResponder(
        { ok: false, problema: problemaDe(error) ?? { code: "sin_respuesta", status: 0 } },
        null,
      ),
  });

  function alResponder(r: ResultadoGuardar, datos: SalidaMovimientoCreado | null) {
    const envio = enCurso.current;
    if (!envio) return;
    enCurso.current = null;
    const { clave, sobre } = envio;
    const d = decidirGuardar(r, dudas.has(clave));
    const firmar = (c: Contenido) => ({ ...c, clave, perfilId: sobre.perfilId });
    const contenido = avisoAlSalir(d, sobre.monto, datos);

    if (["guardado", "guardado_sin_detalle", "anulado", "reusada"].includes(d.tipo)) {
      void invalidar();
    }
    if (d.tipo === "duda") olvidarListas();
    if (d.tipo === "campo" || d.tipo === "error") dudas.delete(clave);

    if (d.tipo === "sesion" || contenido === null) {
      avisar({ tipo: "sesion_propia", clave, duda: d.tipo === "sesion" && d.duda });
    } else if (!montado.current) {
      avisar({
        tipo: d.tipo === "duda" ? "quedo_en_duda" : "resuelto",
        clave,
        aviso: firmar(contenido),
      });
      return;
    } else if (d.tipo === "guardado" || d.tipo === "guardado_sin_detalle") {
      avisar({ tipo: "resuelto", clave, aviso: firmar(contenido) });
      volver();
    } else if (d.tipo === "campo") {
      setEstado((e) => quitarCampo(e, d.campo));
      setErrores({ [d.campo]: d.texto });
      void registro.refetch();
    }
    setEnTexto(false);
    despachar({ tipo: "decidido", decision: d });
  }

  function lanzar(accion: AccionPantalla) {
    const siguiente = reducirPantalla(pantalla, accion);
    if (enCurso.current || siguiente.fase !== "enviando" || siguiente === pantalla) return;
    if (siguiente.sobre === null) return;
    enCurso.current = { clave: siguiente.clave, sobre: siguiente.sobre };
    setErrores({});
    despachar(accion);
    guardar.mutate(peticionDe(spaceId, siguiente));
  }

  function enviar() {
    const monto = leerMonto(estado.monto);
    if (!ctx || !monto.ok || !sePuedeGuardar(estado, ctx)) return;
    lanzar({
      tipo: "enviar",
      sobre: {
        perfilId,
        monto: monto.monto,
        titulo: ETIQUETA_TIPO[estado.tipo],
        resumen: resumen(estado, ctx),
        nota: estado.nota.trim(),
        cuerpo: cuerpoDe(estado),
      },
    });
  }

  // ───────── Lo que hay a medias, para /entrar y para el aviso al salir ─────────
  const { clave, fase, sobre } = pantalla;
  const pendiente =
    fase === "enviando" || fase === "duda"
      ? "duda"
      : fase === "editar" && hayAlgoEscrito(estado, alAbrir ?? { cuenta: null, fecha: null })
        ? "sin_enviar"
        : "nada";
  useEffect(() => {
    avisar({ tipo: "declarar", clave, pendiente });
  }, [avisar, clave, pendiente]);
  useConfirmarAlRecargar(pendiente === "duda");

  const ultimo = useRef({ clave, sobre });
  useEffect(() => {
    ultimo.current = { clave, sobre };
  }, [clave, sobre]);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      const u = ultimo.current;
      if (u.sobre === null) {
        avisar({ tipo: "declarar", clave: u.clave, pendiente: "nada" });
        return;
      }
      avisar({
        tipo: "abandonar",
        clave: u.clave,
        aviso: { ...avisoDuda(u.sobre.monto), clave: u.clave, perfilId: u.sobre.perfilId },
        enVuelo: enCurso.current !== null,
      });
    };
  }, [avisar]);

  // ───────── Pintar ─────────
  if (pantalla.duda && sobre) {
    return (
      <Marco>
        <PantallaDuda
          sobre={sobre}
          texto={pantalla.texto}
          enviando={fase === "enviando"}
          alReintentar={() => lanzar({ tipo: "reintentar" })}
          alDescartar={volver}
        />
      </Marco>
    );
  }
  if (fase === "anulado") {
    return (
      <Marco>
        <PantallaAnulado
          alRegistrar={() => despachar({ tipo: "de_nuevo", clave: crypto.randomUUID() })}
          alVolver={volver}
        />
      </Marco>
    );
  }
  if (fase === "reusada") {
    return (
      <Marco>
        <PantallaReusada spaceId={spaceId} movementId={pantalla.movementId} alVolver={volver} />
      </Marco>
    );
  }

  const bloqueado = fase !== "editar";
  if (ctx && ctx.accounts.length === 0) {
    return (
      <Marco alCerrar={volver}>
        <p className="mt-4 text-base text-foreground">{TEXTO_SIN_CUENTAS}</p>
        <Link href="/cuentas/nueva" className={cn(variantesBoton(), "mt-4 w-full")}>
          Crear cuenta
        </Link>
      </Marco>
    );
  }

  /** Un cambio de la persona: aplica y olvida el rechazo del servidor sobre esos campos. */
  function cambiar(hacer: (e: Estado) => Estado, ...campos: CampoRechazado[]) {
    setEstado(hacer);
    setErrores((previos) => {
      const quedan = { ...previos };
      for (const c of campos) delete quedan[c];
      return quedan;
    });
  }
  const falta = ctx ? faltantes(estado, ctx) : [];
  const listo = sePuedeGuardar(estado, ctx);
  const transferir = estado.tipo === "transferir";
  return (
    <Marco alCerrar={volver} cerrarInactivo={bloqueado}>
      <form
        noValidate
        className="flex flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          enviar();
        }}
        onFocus={alEnfocar}
        onBlur={(e) => {
          // Con `relatedTarget` hay un foco nuevo, que avisa él mismo; sin él, el foco quedó en ninguna parte.
          if (!tocando.current && e.relatedTarget === null) setEnTexto(false);
        }}
        onPointerDownCapture={(e) => {
          clearTimeout(respaldo.current); // el de un toque anterior soltaría este
          const activo = document.activeElement;
          if (!esCampoDeTexto(activo)) return;
          tocando.current = true;
          if (e.target instanceof Element && e.target.closest("[data-opcion]")) activo.blur();
        }}
        onClick={alSoltar}
        onPointerCancel={alSoltar}
        // Si el dedo se levanta fuera de donde bajó no hay `click`: este es el respaldo, después de cualquier toque.
        onPointerUp={() => {
          clearTimeout(respaldo.current);
          respaldo.current = setTimeout(alSoltar, 400);
        }}
      >
        <fieldset
          disabled={bloqueado}
          className="mt-4 min-w-0 rounded-[var(--radius)] border border-border bg-card p-4 text-card-foreground"
        >
          <Grupo titulo="Tipo" className="mt-0">
            <div className="mt-1 flex gap-1">
              {TIPOS_EN_ORDEN.map((t) => (
                <OpcionRadio
                  key={t}
                  nombre="tipo"
                  valor={t}
                  elegido={estado.tipo === t}
                  alElegir={() => {
                    setEstado((e) => cambiarTipo(e, t));
                    // Los rechazos son de los campos del tipo anterior; el de la fecha sigue valiendo.
                    setErrores(({ occurredOn }) => (occurredOn ? { occurredOn } : {}));
                  }}
                  testid="tipo"
                  className="flex-auto px-1 text-sm whitespace-nowrap"
                >
                  {ETIQUETA_TIPO[t]}
                </OpcionRadio>
              ))}
            </div>
          </Grupo>
          <CampoCuenta
            etiqueta="Monto"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            // Solo al abrir: tras un rechazo, el foco taparía con el teclado el campo por corregir.
            autoFocus={sobre === null}
            value={estado.monto}
            onChange={(e) => {
              const monto = e.target.value;
              cambiar((s) => ({ ...s, monto }));
            }}
            error={errorMonto(estado.monto) ?? undefined}
          />

          {ctx ? (
            <>
              {pideCategoria(estado.tipo) ? (
                <ElegirCategoria
                  ctx={ctx}
                  valor={estado.categoria}
                  alCambiar={(categoria) =>
                    cambiar((s) => ({ ...s, categoria }), "categoryId", "subcategoryId")
                  }
                  error={errores.categoryId}
                  errorSub={errores.subcategoryId}
                />
              ) : null}
              <ElegirCuenta
                titulo={transferir ? "Desde" : "Cuenta"}
                nombre="cuenta"
                cuentas={ctx.accounts}
                valor={estado.cuenta}
                alElegir={(id) =>
                  cambiar((s) => elegirDesde(s, id), "accountId", "fromAccountId", "occurredOn")
                }
                error={errores.accountId ?? errores.fromAccountId}
              />
              {transferir ? (
                <ElegirCuenta
                  titulo="Hacia"
                  nombre="hacia"
                  cuentas={ctx.accounts.filter((c) => c.id !== estado.cuenta)}
                  valor={estado.hacia}
                  alElegir={(id) =>
                    cambiar((s) => ({ ...s, hacia: id }), "toAccountId", "occurredOn")
                  }
                  error={errores.toAccountId}
                >
                  {ctx.accounts.length < 2 ? (
                    <p className="mt-1 text-base text-foreground">{TEXTO_UNA_CUENTA}</p>
                  ) : null}
                </ElegirCuenta>
              ) : null}
              <ElegirFecha
                fecha={estado.fecha ?? ctx.today}
                today={ctx.today}
                alCambiar={(fecha) => cambiar((s) => ({ ...s, fecha }), "occurredOn")}
                errorServidor={errores.occurredOn}
              />
            </>
          ) : registro.isError ? (
            <>
              <Aviso tipo="error">
                {textoDeProblema(problemaDe(registro.error) ?? { code: "internal", status: 0 })}
              </Aviso>
              <Button
                variant="outline"
                className="mt-4 w-full"
                onClick={() => void registro.refetch()}
              >
                Reintentar
              </Button>
            </>
          ) : (
            <p role="status" className="mt-4 text-base text-foreground">
              Cargando…
            </p>
          )}

          <CampoCuenta
            etiqueta="Nota"
            type="text"
            autoComplete="off"
            value={estado.nota}
            onChange={(e) => {
              const nota = e.target.value;
              cambiar((s) => ({ ...s, nota }));
            }}
            error={errorNota(estado.nota) ?? undefined}
          />
          {pantalla.texto ? <Aviso tipo="error">{pantalla.texto}</Aviso> : null}
        </fieldset>

        {/*
          c25: con el foco en un texto va en el flujo (el teclado taparía algo fijo); sin él, pegado abajo. `sticky` y no
          `fixed`: ocupa su lugar en los dos casos y nada se corre al cambiar.
        */}
        <div
          data-testid="barra-guardar"
          className={cn(
            "-mx-4 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]",
            enTexto
              ? "static"
              : "sticky bottom-0 z-10 mt-auto border-t border-border bg-background",
          )}
        >
          <p
            data-testid="resumen"
            className="min-h-6 break-words text-center text-base text-foreground"
          >
            {listo && ctx ? <Correo valor={resumen(estado, ctx)} /> : textoFalta(falta)}
          </p>
          <Button
            type="submit"
            className="mt-2 w-full"
            disabled={bloqueado || !listo}
            // Al presionar, el campo NO pierde el foco: si lo perdiera, esta barra se movería bajo el dedo y el toque se
            // perdería (c26).
            onMouseDown={(e) => e.preventDefault()}
          >
            {bloqueado ? "Guardando…" : "Guardar"}
          </Button>
        </div>
      </form>
    </Marco>
  );
}

function Marco({
  alCerrar,
  cerrarInactivo,
  children,
}: {
  alCerrar?: () => void;
  cerrarInactivo?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="flex min-h-[calc(100dvh-1rem)] flex-col lg:min-h-[calc(100dvh-2.5rem)]">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h1 className="min-w-0 break-words">Nuevo movimiento</h1>
        {alCerrar ? (
          <Button
            variant="ghost"
            aria-label="Cerrar"
            className="-mr-2 size-11 shrink-0 p-0"
            disabled={cerrarInactivo}
            onClick={alCerrar}
          >
            <X aria-hidden="true" className="size-6" />
          </Button>
        ) : null}
      </div>
      {children}
    </section>
  );
}
