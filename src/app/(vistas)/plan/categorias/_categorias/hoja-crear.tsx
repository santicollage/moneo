"use client";

// La hoja de crear, común a categoría (E-33) y subcategoría (E-37): mismo nombre, misma validación y mismo manejo de
// `name_taken` con una archivada (c14, c33). Cada pantalla pone lo que cambia: qué se envía y cómo se desarchiva.
import { useEffect, useRef, useState } from "react";
import { Aviso } from "../../../../_cliente/campos";
import { Button } from "../../../../_ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "../../../../_ui/drawer";
import { CampoCuenta } from "../../../cuentas/_cuentas/controles";
import { useRecargas } from "./consultas";
import { decidirCrear, type Entidad, type ResultadoEscritura } from "./decision-crear";
import { buscarArchivada } from "./lista";
import { textoBotonDesarchivar, textoYaExisteArchivada } from "./textos";
import { validarNombre } from "./validacion";

type Archivada = { id: string; name: string; version: number };
export type SalidaDesarchivar =
  { tipo: "listo"; texto: string } | { tipo: "solo_lectura" } | { tipo: "aviso"; texto: string };

export type PropsHojaCrear = {
  abierta: boolean;
  titulo: string;
  entidad: Entidad;
  spaceId: string;
  /** La categoría dueña, solo al crear una subcategoría (para buscar a la archivada dentro de ella). */
  categoriaId?: string;
  /** Envía el nombre ya validado (E-33 o E-37). */
  enviar: (nombre: string) => Promise<ResultadoEscritura>;
  /** Desarchiva (E-36 o E-40) con la `version` vigente de la archivada. */
  desarchivar: (archivada: Archivada) => Promise<SalidaDesarchivar>;
  /** Pide cerrar la hoja (atrás, Esc, fuera o «Cancelar»). */
  alCerrar: () => void;
  /** Se creó (o se desarchivó): cierra la hoja y dice el texto. */
  alTerminar: (texto: string) => void;
  /** La categoría está archivada: cierra la hoja y la página pasa a solo lectura. */
  alSoloLectura: () => void;
  /** La duda llegó cuando la hoja ya no estaba (atrás con la petición en vuelo): la dice la página. */
  alPerder: (texto: string) => void;
};

export function HojaCrear({ abierta, alCerrar, titulo, ...resto }: PropsHojaCrear) {
  // Con la petición en vuelo la hoja no se cierra: el resultado (o la duda) se tiene que ver aquí.
  const [enVuelo, setEnVuelo] = useState(false);
  return (
    <Drawer open={abierta} onOpenChange={(abre) => !abre && !enVuelo && alCerrar()}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle className="break-words">{titulo}</DrawerTitle>
          <DrawerDescription className="sr-only">Escribe el nombre.</DrawerDescription>
        </DrawerHeader>
        <Cuerpo alOcupar={setEnVuelo} {...resto} />
      </DrawerContent>
    </Drawer>
  );
}

function Cuerpo({
  entidad,
  spaceId,
  categoriaId,
  enviar,
  desarchivar,
  alTerminar,
  alSoloLectura,
  alPerder,
  alOcupar,
}: Omit<PropsHojaCrear, "abierta" | "titulo" | "alCerrar"> & {
  alOcupar: (enVuelo: boolean) => void;
}) {
  const recargar = useRecargas(spaceId);
  const [nombre, setNombre] = useState("");
  const [errorCampo, setErrorCampo] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [archivada, setArchivada] = useState<Archivada | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enCurso = useRef(false);

  // Si la hoja se desmonta con la petición en vuelo, el bloqueo de cierre no se queda puesto.
  const montada = useRef(true);
  useEffect(() => {
    montada.current = true;
    return () => {
      montada.current = false;
      alOcupar(false);
    };
  }, [alOcupar]);

  async function ejecutar(accion: () => Promise<void>) {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    alOcupar(true);
    setErrorCampo(null);
    setAviso(null);
    try {
      await accion();
    } finally {
      enCurso.current = false;
      setOcupado(false);
      alOcupar(false);
    }
  }

  async function crear() {
    const v = validarNombre(nombre);
    if (!v.ok) {
      setErrorCampo(v.mensaje);
      return;
    }
    await ejecutar(async () => {
      setArchivada(null);
      let r = await enviar(v.nombre);
      if (!r.ok && r.problema.code === "sin_respuesta") r = await enviar(v.nombre);
      const d = decidirCrear(r, entidad);
      if (d.tipo === "creada") {
        void recargar.invalidar();
        alTerminar(entidad === "categoria" ? "Categoría creada." : "Subcategoría creada.");
      } else if (d.tipo === "nombre_tomado") {
        setErrorCampo(d.texto);
      } else if (d.tipo === "existe_archivada") {
        // La `version` sale de E-32; si la archivada no está en memoria, primero se recarga.
        let a = buscarArchivada(recargar.enMemoria()?.categories ?? [], d.archivedId, categoriaId);
        a ??= buscarArchivada(
          (await recargar.recargarYa())?.categories ?? [],
          d.archivedId,
          categoriaId,
        );
        if (a) setArchivada(a);
        else setAviso(textoYaExisteArchivadaGenerico(entidad));
      } else if (d.tipo === "solo_lectura") {
        void recargar.recargarYa();
        alSoloLectura();
      } else if (d.tipo === "dudosa") {
        // No se reenvía: se recarga y la hoja conserva lo escrito.
        setAviso(d.texto);
        await recargar.recargarYa();
        if (!montada.current) alPerder(d.texto);
      } else {
        setAviso(d.texto);
        if (d.tipo === "no_existe") void recargar.recargarYa();
      }
    });
  }

  async function sacarDeArchivadas() {
    if (!archivada) return;
    await ejecutar(async () => {
      // La `version` vigente: la de E-32 ahora mismo, no la de cuando se vio el aviso.
      const vigente =
        buscarArchivada(recargar.enMemoria()?.categories ?? [], archivada.id, categoriaId) ??
        archivada;
      const s = await desarchivar(vigente);
      if (s.tipo === "listo") alTerminar(s.texto);
      else if (s.tipo === "solo_lectura") alSoloLectura();
      else {
        setAviso(s.texto);
        const nueva = buscarArchivada(
          (await recargar.recargarYa())?.categories ?? [],
          archivada.id,
          categoriaId,
        );
        if (nueva) setArchivada(nueva);
        else setArchivada(null);
      }
    });
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void crear();
      }}
      className="flex min-h-0 flex-col overflow-y-auto"
    >
      <div className="px-6 pb-2">
        <CampoCuenta
          etiqueta="Nombre"
          autoComplete="off"
          value={nombre}
          onChange={(e) => {
            setNombre(e.target.value);
            setErrorCampo(null);
          }}
          error={errorCampo ?? undefined}
        />
        {archivada ? (
          <div className="mt-3">
            <p className="break-words text-base text-foreground">
              {textoYaExisteArchivada(archivada.name)}
            </p>
            <Button
              type="button"
              variant="outline"
              className="mt-2 h-auto min-h-12 w-full whitespace-normal break-words py-2"
              disabled={ocupado}
              onClick={() => void sacarDeArchivadas()}
            >
              {textoBotonDesarchivar(archivada.name)}
            </Button>
          </div>
        ) : null}
        {aviso ? <Aviso tipo="error">{aviso}</Aviso> : null}
      </div>
      <DrawerFooter className="mt-4">
        <Button type="submit" disabled={ocupado}>
          Crear
        </Button>
        <DrawerClose render={<Button variant="ghost" type="button" disabled={ocupado} />}>
          Cancelar
        </DrawerClose>
      </DrawerFooter>
    </form>
  );
}

function textoYaExisteArchivadaGenerico(entidad: Entidad): string {
  return entidad === "categoria"
    ? "Ya existe una categoría archivada con ese nombre. Desarchívala desde la lista."
    : "Ya existe una subcategoría archivada con ese nombre.";
}
