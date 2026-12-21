"use client";

// La hoja de una subcategoría existente (c31): renombrar (E-38) o archivar (E-39, sin diálogo: no mueve dinero y se deshace).
import { useEffect, useRef, useState } from "react";
import type { SalidaSubcategoria } from "@/contracts/categories";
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
import { useEscribir, useRecargas } from "../_categorias/consultas";
import { decidirArchivoSub } from "../_categorias/decision-archivo";
import { decidirEditar } from "../_categorias/decision-editar";
import { buscarArchivada } from "../_categorias/lista";
import {
  TEXTO_GUARDADO,
  TEXTO_SIN_CAMBIOS,
  textoYaExisteArchivadaAlEditar,
} from "../_categorias/textos";
import { cuerpoRenombrar, validarNombre } from "../_categorias/validacion";

type Mensaje = { tipo: "error" | "info"; texto: string };
type Props = {
  abierta: boolean;
  subcategoria: SalidaSubcategoria;
  categoriaId: string;
  spaceId: string;
  alCerrar: () => void;
  /** Cierra la hoja y, si hay aviso, lo dice en la página. */
  alTerminar: (aviso?: Mensaje) => void;
};

export function HojaSubcategoria({ abierta, alCerrar, ...resto }: Props) {
  const [enVuelo, setEnVuelo] = useState(false);
  return (
    <Drawer open={abierta} onOpenChange={(abre) => !abre && !enVuelo && alCerrar()}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Subcategoría</DrawerTitle>
          <DrawerDescription className="sr-only">Cambia el nombre o archívala.</DrawerDescription>
        </DrawerHeader>
        <Cuerpo alCerrar={alCerrar} alOcupar={setEnVuelo} {...resto} />
      </DrawerContent>
    </Drawer>
  );
}

function Cuerpo({
  subcategoria,
  categoriaId,
  spaceId,
  alTerminar,
  alOcupar,
}: Omit<Props, "abierta" | "alCerrar"> & { alCerrar: () => void; alOcupar: (v: boolean) => void }) {
  const escribir = useEscribir();
  const recargar = useRecargas(spaceId);
  const [nombre, setNombre] = useState(subcategoria.name);
  // Si la subcategoría cambió en el servidor (recarga), el campo toma el nombre nuevo: nunca se pisa lo ajeno a ciegas.
  const [version, setVersion] = useState(subcategoria.version);
  if (version !== subcategoria.version) {
    setVersion(subcategoria.version);
    setNombre(subcategoria.name);
  }
  const [errorCampo, setErrorCampo] = useState<string | null>(null);
  const [aviso, setAviso] = useState<Mensaje | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enCurso = useRef(false);

  const montada = useRef(true);
  useEffect(() => {
    montada.current = true;
    return () => {
      montada.current = false;
      alOcupar(false);
    };
  }, [alOcupar]);

  /**
   * Conflicto o duda: se recarga E-32 y se dice; nunca se reenvía. Si la hoja ya no puede estar (la subcategoría llegó
   * archivada, o la persona salió con el atrás), el aviso lo dice la página.
   */
  async function recargarYDecir(texto: string) {
    const mensaje: Mensaje = { tipo: "error", texto };
    setAviso(mensaje);
    const lista = await recargar.recargarYa();
    const categoria = lista?.categories.find((c) => c.id === categoriaId);
    const sigue = categoria?.subcategories.some((s) => s.id === subcategoria.id && !s.archived);
    if (!montada.current || (lista && !sigue)) alTerminar(mensaje);
  }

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

  async function guardar() {
    const v = validarNombre(nombre);
    if (!v.ok) {
      setErrorCampo(v.mensaje);
      return;
    }
    const cuerpo = cuerpoRenombrar(v.nombre, subcategoria);
    if (cuerpo === null) {
      setAviso({ tipo: "info", texto: TEXTO_SIN_CAMBIOS });
      return;
    }
    await ejecutar(async () => {
      const r = await escribir("E-38", {
        params: { spaceId, subcategoryId: subcategoria.id },
        body: cuerpo,
      });
      const d = decidirEditar(r.ok ? { ok: true } : r, "subcategoria");
      if (d.tipo === "guardada") {
        await recargar.recargarYa();
        alTerminar({ tipo: "info", texto: TEXTO_GUARDADO });
      } else if (d.tipo === "nombre_tomado") {
        setErrorCampo(d.texto);
      } else if (d.tipo === "existe_archivada") {
        const a =
          buscarArchivada(recargar.enMemoria()?.categories ?? [], d.archivedId, categoriaId) ??
          buscarArchivada(
            (await recargar.recargarYa())?.categories ?? [],
            d.archivedId,
            categoriaId,
          );
        setErrorCampo(
          a ? textoYaExisteArchivadaAlEditar(a.name) : "Ya existe una subcategoría con ese nombre.",
        );
      } else if (d.tipo === "solo_lectura" || d.tipo === "no_existe") {
        void recargar.recargarYa();
        alTerminar();
      } else if (d.tipo === "conflicto" || d.tipo === "dudosa") {
        await recargarYDecir(d.texto);
      } else {
        setAviso({ tipo: "error", texto: d.texto });
      }
    });
  }

  async function archivar() {
    await ejecutar(async () => {
      const r = await escribir("E-39", {
        params: { spaceId, subcategoryId: subcategoria.id },
        body: { version: subcategoria.version },
      });
      const d = decidirArchivoSub(r.ok ? { ok: true } : r);
      if (d.tipo === "actualizar") {
        await recargar.recargarYa();
        alTerminar();
      } else if (d.tipo === "solo_lectura" || d.tipo === "no_existe") {
        void recargar.recargarYa();
        alTerminar();
      } else if (d.tipo === "recargar") {
        await recargarYDecir(d.texto);
      } else {
        setAviso({ tipo: "error", texto: d.texto });
      }
    });
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void guardar();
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
        {aviso ? <Aviso tipo={aviso.tipo}>{aviso.texto}</Aviso> : null}
      </div>
      <DrawerFooter className="mt-4">
        <Button type="submit" disabled={ocupado}>
          Guardar
        </Button>
        <Button type="button" variant="outline" disabled={ocupado} onClick={() => void archivar()}>
          Archivar
        </Button>
        <DrawerClose render={<Button variant="ghost" type="button" disabled={ocupado} />}>
          Cancelar
        </DrawerClose>
      </DrawerFooter>
    </form>
  );
}
