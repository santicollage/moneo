"use client";

// `/cuentas/movimientos/[id]/editar` (E-27, E-28 y E-30; F6-03c PR 2). La BASE (el movimiento y su `version`) se fija al abrir
// y solo cambia en un conflicto: la consulta puede recargarse de fondo, y enviar SU `version` con los valores viejos del
// formulario revertiría sin aviso lo que cambió la otra persona (c37). Si algo cambió, E-30 responde conflicto; nunca se
// reenvía solo.
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { SalidaMovimiento, SalidaMovimientoEditado } from "@/contracts/movements";
import { textoDeProblema } from "../../../../../_cliente/api";
import { Aviso } from "../../../../../_cliente/campos";
import { useVolver } from "../../../../../_marco/volver";
import { Alert } from "../../../../../_ui/alert";
import { Button } from "../../../../../_ui/button";
import { Correo } from "../../../../../_ui/correo";
import type { Lectura } from "../../../../movimiento/_movimiento/anular";
import {
  avisoEditado,
  avisoEditadoSinDetalle,
  avisoEditadoSinSaber,
  avisoNoSeEdito,
  avisoYaNoEditable,
  type Contenido,
} from "../../../../movimiento/_movimiento/aviso";
import {
  BarraGuardar,
  CamposMovimiento,
  MarcoPantalla,
  useFocoYToque,
  type Errores,
} from "../../../../movimiento/_movimiento/campos";
import { useCambioEnVuelo } from "../../../../movimiento/_movimiento/cambio-en-vuelo";
import {
  useContextoRegistro,
  useDetalleEnMemoria,
  useInvalidarEspacio,
} from "../../../../movimiento/_movimiento/consultas";
import {
  contextoDeEdicion,
  cuerpoEdicion,
  decidirEditar,
  decidirTrasReleerEdicion,
  estadoDe,
  sePuedeEditar,
  tituloEditar,
  type CuerpoEdicion,
  type MovimientoEditable,
} from "../../../../movimiento/_movimiento/editar";
import {
  faltantes,
  quitarCampo,
  resumen,
  sePuedeGuardar,
  textoFalta,
  type CampoRechazado,
  type Estado,
} from "../../../../movimiento/_movimiento/formulario";
import { useSinRecargaAlDeslizar } from "../../../../movimiento/_movimiento/proteccion";
import {
  TEXTO_NO_SABEMOS_EDITO,
  TEXTO_SIN_CAMBIOS,
  TEXTO_TIPO_FIJO,
} from "../../../../movimiento/_movimiento/textos";
import { problemaDe, useContextoEspacio, useEscribir } from "../../../_cuentas/consultas";
import { RUTA_LISTA } from "../../_movimientos/filtros";
import { NoExiste } from "../detalle";

export function EditarMovimiento() {
  const { id } = useParams<{ id: string }>();
  const { spaceId, perfilId } = useContextoEspacio();
  useSinRecargaAlDeslizar();
  if (spaceId === undefined || perfilId === undefined) return null;
  return (
    <Abrir key={`${spaceId} ${perfilId} ${id}`} spaceId={spaceId} perfilId={perfilId} id={id} />
  );
}

type Props = { spaceId: string; perfilId: string; id: string };

/**
 * Pide E-27 al abrir y con esa respuesta fija la base. No es una consulta de la caché: lo que hay en memoria puede ser viejo
 * (garantiza un conflicto), y que se recargue, se borre o falle no debe tocar el formulario. Lo leído sí se guarda ahí: al
 * salir sin guardar, el detalle no vuelve a lo de antes.
 */
function Abrir({ spaceId, perfilId, id }: Props) {
  const router = useRouter();
  const detalle = `${RUTA_LISTA}/${id}`;
  const volver = useVolver(detalle);
  const escribir = useEscribir();
  const memoria = useDetalleEnMemoria(spaceId);
  // `escribir` cambia en cada repintado: como dependencia pediría E-27 otra vez en cada uno.
  const pedir = useRef(escribir);
  useEffect(() => {
    pedir.current = escribir;
  });
  const [lectura, setLectura] = useState<Lectura | null>(null);
  const abierta = lectura !== null;
  useEffect(() => {
    if (abierta) return;
    let vigente = true;
    void pedir.current("E-27", { params: { spaceId, movementId: id } }).then((r) => {
      if (!vigente) return;
      if (r.ok) memoria.guardar(id, r.datos);
      setLectura(r.ok ? { ok: true, movimiento: r.datos } : { ok: false, problema: r.problema });
    });
    return () => {
      vigente = false;
    };
  }, [abierta, memoria, spaceId, id]);
  const noEditable = lectura?.ok === true && !sePuedeEditar(lectura.movimiento);
  useEffect(() => {
    if (noEditable) router.replace(detalle);
  }, [noEditable, router, detalle]);

  if (lectura?.ok) {
    return sePuedeEditar(lectura.movimiento) ? (
      <Formulario spaceId={spaceId} perfilId={perfilId} id={id} inicial={lectura.movimiento} />
    ) : null;
  }
  if (lectura?.problema.code === "not_found") return <NoExiste />;
  return (
    <MarcoPantalla titulo="Editar movimiento" alCerrar={volver}>
      {lectura ? (
        <>
          <Aviso tipo="error">{textoDeProblema(lectura.problema)}</Aviso>
          <Button variant="outline" className="mt-4 w-full" onClick={() => setLectura(null)}>
            Reintentar
          </Button>
        </>
      ) : (
        <p role="status" className="mt-4 text-base text-foreground">
          Cargando…
        </p>
      )}
    </MarcoPantalla>
  );
}

type Fase = "editar" | "enviando" | "comprobando";
/** `monto` y `categoria`: los de antes de editar, para los avisos. */
type Envio = { id: string; monto: string; categoria: string | undefined; cuerpo: CuerpoEdicion };

function Formulario({ spaceId, perfilId, id, inicial }: Props & { inicial: MovimientoEditable }) {
  const volver = useVolver(`${RUTA_LISTA}/${id}`);
  const escribir = useEscribir();
  const invalidarEspacio = useInvalidarEspacio(spaceId);
  const registro = useContextoRegistro(spaceId);
  const { enTexto, quitarTexto, propiedades } = useFocoYToque();
  const [base, setBase] = useState(inicial);
  const [estado, setEstado] = useState<Estado>(() => estadoDe(inicial));
  const [errores, setErrores] = useState<Errores>({});
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [fase, setFase] = useState<Fase>("editar");
  const [incierto, setIncierto] = useState(false);
  const [noExiste, setNoExiste] = useState(false);
  const cambio = useCambioEnVuelo<Envio>({
    spaceId,
    perfilId,
    enVuelo: fase !== "editar",
    avisoSinSaber: avisoEditadoSinSaber,
  });

  // ───────── Enviar y comprobar ─────────
  /** El proceso terminó y aquí no queda nada que editar: el aviso, lo que se sabe del movimiento y de vuelta al detalle. */
  function cerrarCon(aviso: Contenido, movimiento: SalidaMovimiento | null) {
    cambio.terminar(aviso);
    if (movimiento) cambio.memoria.guardar(id, movimiento);
    else cambio.memoria.olvidar(id);
    void invalidarEspacio();
    if (cambio.estaMontado()) volver();
  }
  const guardado = (envio: Envio, datos: SalidaMovimientoEditado) =>
    cerrarCon(avisoEditado(datos, envio.categoria), datos.movement);

  /** No se guardó, y se sabe: el formulario lo dice y sigue; fuera de él, un aviso. */
  function seguirEditando(envio: Envio, dicho: string | null) {
    cambio.terminar(cambio.estaMontado() ? null : avisoNoSeEdito(envio.monto));
    setIncierto(false);
    setMensaje(dicho);
    quitarTexto();
    setFase("editar");
  }

  async function comprobar(envio: Envio) {
    setFase("comprobando");
    const r = await escribir("E-27", { params: { spaceId, movementId: envio.id } });
    const lectura: Lectura = r.ok
      ? { ok: true, movimiento: r.datos }
      : { ok: false, problema: r.problema };
    const d = decidirTrasReleerEdicion(lectura, envio.cuerpo);
    switch (d.tipo) {
      case "sesion":
        cambio.sesionTerminada();
        return;
      case "no_existe":
        cambio.terminar(null);
        cambio.memoria.olvidar(id);
        void invalidarEspacio();
        setNoExiste(true);
        return;
      case "no_se_sabe":
        cambio.noSeSabe(envio);
        if (cambio.estaMontado()) {
          setIncierto(true);
          setFase("editar");
        }
        return;
      case "ya_no_editable":
        if (lectura.ok) cerrarCon(avisoYaNoEditable(), lectura.movimiento);
        return;
      case "guardado":
        if (lectura.ok) guardado(envio, { movement: lectura.movimiento });
        return;
      case "igual":
        seguirEditando(envio, d.texto);
        return;
      case "conflicto":
        if (!lectura.ok || !sePuedeEditar(lectura.movimiento)) return;
        // La base y los campos a la vez (D20): con la `version` nueva y lo escrito antes se pisaría lo del otro.
        setBase(lectura.movimiento);
        setEstado(estadoDe(lectura.movimiento));
        setErrores({});
        cambio.memoria.guardar(id, lectura.movimiento);
        void invalidarEspacio();
        seguirEditando(envio, d.texto);
        return;
    }
  }

  async function enviar() {
    if (cuerpo === null) return;
    const envio: Envio = { id, monto: base.amount, categoria: base.category?.name, cuerpo };
    if (!cambio.empezar(envio)) return;
    setErrores({});
    setMensaje(null);
    setFase("enviando");
    const r = await escribir("E-30", { params: { spaceId, movementId: id }, body: cuerpo });
    const d = decidirEditar(r);
    switch (d.tipo) {
      case "guardado":
        if (r.ok) guardado(envio, r.datos);
        return;
      case "guardado_sin_detalle":
        cerrarCon(avisoEditadoSinDetalle(), null);
        return;
      case "sesion":
        cambio.sesionTerminada();
        return;
      case "campo":
        setEstado((e) => quitarCampo(e, d.campo));
        setErrores({ [d.campo]: d.texto });
        void registro.refetch();
        seguirEditando(envio, null);
        return;
      case "error":
        seguirEditando(envio, d.texto);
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

  /** Un cambio de la persona: aplica y olvida el rechazo del servidor sobre esos campos. */
  function cambiar(hacer: (e: Estado) => Estado, ...campos: CampoRechazado[]) {
    setEstado(hacer);
    setErrores((previos) => {
      const quedan = { ...previos };
      for (const c of campos) delete quedan[c];
      return quedan;
    });
  }

  // ───────── Pintar ─────────
  const titulo = tituloEditar(base.kind);
  if (noExiste) return <NoExiste />;
  if (incierto) {
    const comprobando = fase === "comprobando";
    return (
      <MarcoPantalla titulo={titulo}>
        <Alert role="alert" variant="warning" className="mt-4">
          {TEXTO_NO_SABEMOS_EDITO}
        </Alert>
        <Button className="mt-6 w-full" disabled={comprobando} onClick={alComprobar}>
          {comprobando ? "Comprobando…" : "Comprobar"}
        </Button>
        <Button variant="outline" className="mt-3 w-full" disabled={comprobando} onClick={volver}>
          Salir
        </Button>
      </MarcoPantalla>
    );
  }

  const ctx = registro.data ? contextoDeEdicion(registro.data, base) : undefined;
  const listo = sePuedeGuardar(estado, ctx);
  const cuerpo = listo ? cuerpoEdicion(estado, base) : null;
  const bloqueado = fase !== "editar";
  return (
    <MarcoPantalla titulo={titulo} alCerrar={volver} cerrarInactivo={bloqueado}>
      <p className="mt-2 text-base text-foreground">{TEXTO_TIPO_FIJO}</p>
      <form
        noValidate
        className="flex flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          void enviar();
        }}
        {...propiedades}
      >
        <CamposMovimiento
          // Tras un conflicto los campos se arman de nuevo: ninguno conserva lo que estaba abierto o elegido.
          key={base.version}
          estado={estado}
          ctx={ctx}
          carga={{
            problema: registro.isError
              ? (problemaDe(registro.error) ?? { code: "internal", status: 0 })
              : null,
            alReintentar: () => void registro.refetch(),
          }}
          errores={errores}
          cambiar={cambiar}
          bloqueado={bloqueado}
          autoFocusMonto={false}
          abajo={mensaje ? <Aviso tipo="error">{mensaje}</Aviso> : null}
        />
        <BarraGuardar
          enTexto={enTexto}
          resumen={
            !listo || !ctx ? (
              textoFalta(ctx ? faltantes(estado, ctx) : [])
            ) : cuerpo === null ? (
              TEXTO_SIN_CAMBIOS
            ) : (
              <Correo valor={resumen(estado, ctx)} />
            )
          }
          etiqueta={bloqueado ? "Guardando…" : "Guardar cambios"}
          inactivo={bloqueado || cuerpo === null}
        />
      </form>
    </MarcoPantalla>
  );
}
