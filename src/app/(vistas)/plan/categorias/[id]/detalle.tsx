"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Grupo, type SalidaCategoria, type SalidaSubcategoria } from "@/contracts/categories";
import { textoDeProblema } from "../../../../_cliente/api";
import { Aviso } from "../../../../_cliente/campos";
import { Button } from "../../../../_ui/button";
import { cn } from "../../../../_ui/utils";
import { CampoCuenta } from "../../../cuentas/_cuentas/controles";
import {
  problemaDe,
  useCategorias,
  useContextoEspacio,
  useEscribir,
  useRecargas,
} from "../_categorias/consultas";
import { decidirArchivoSub } from "../_categorias/decision-archivo";
import { decidirEditar } from "../_categorias/decision-editar";
import { ETIQUETA_GRUPO } from "../_categorias/etiquetas";
import { SelectorGrupo } from "../_categorias/grupos";
import { HojaCrear } from "../_categorias/hoja-crear";
import { buscarArchivada, buscarCategoria } from "../_categorias/lista";
import { NoExiste } from "../_categorias/no-existe";
import {
  TEXTO_CAMBIAR_GRUPO,
  TEXTO_GUARDADO,
  TEXTO_SIN_CAMBIOS,
  TEXTO_SUBCATEGORIA_DESARCHIVADA,
  textoYaExisteArchivadaAlEditar,
} from "../_categorias/textos";
import { avisoDe, useCambioArchivo } from "../_categorias/use-cambio-archivo";
import { useHojaEnUrl } from "../_categorias/use-hoja";
import { cuerpoEditarCategoria, validarNombre } from "../_categorias/validacion";
import { DialogoArchivar } from "./archivar";
import { HojaSubcategoria } from "./hoja-subcategoria";

const TARJETA = "rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground";
const FILA =
  "flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring";

type MensajeAviso = { tipo: "info" | "error"; texto: string };

/** El esquema del formulario: el nombre con la regla del contrato (c10) y el grupo del enum. */
const Esquema = z.object({
  name: z.string().transform((texto, ctx) => {
    const r = validarNombre(texto);
    if (r.ok) return r.nombre;
    ctx.addIssue({ code: "custom", message: r.mensaje });
    return z.NEVER;
  }),
  group: Grupo,
});
type Valores = z.input<typeof Esquema>;

function Enlace() {
  return (
    <Link href="/plan/categorias" className="inline-flex min-h-11 items-center text-base underline">
      Todas las categorías
    </Link>
  );
}

/** P6 · `/plan/categorias/[id]`: sus datos salen de E-32 (no hay GET por id). La hoja de subcategoría vive en `?sub=`. */
export function Detalle() {
  const { id } = useParams<{ id: string }>();
  const { spaceId } = useContextoEspacio();
  const lista = useCategorias(spaceId);
  const problema = problemaDe(lista.error);

  if (!lista.data || spaceId === undefined) {
    return (
      <section>
        <Enlace />
        {lista.isError ? (
          <>
            <Aviso tipo="error">
              {textoDeProblema(problema ?? { code: "internal", status: 0 })}
            </Aviso>
            <Button variant="outline" className="mt-4 w-full" onClick={() => void lista.refetch()}>
              Reintentar
            </Button>
          </>
        ) : (
          <p role="status" className="mt-4 text-base text-foreground">
            Cargando…
          </p>
        )}
      </section>
    );
  }
  const categoria = buscarCategoria(lista.data.categories, id);
  if (!categoria && id === "") return <NoExiste />;
  if (!categoria)
    return (
      <Pantalla
        categoria={{ id, name: "", group: "needs", archived: false, version: 0, subcategories: [] }}
        spaceId={spaceId}
      />
    );
  return <Pantalla categoria={categoria} spaceId={spaceId} />;
}

function Pantalla({ categoria, spaceId }: { categoria: SalidaCategoria; spaceId: string }) {
  const router = useRouter();
  const escribir = useEscribir();
  const recargar = useRecargas(spaceId);
  const cambio = useCambioArchivo(spaceId);
  const hoja = useHojaEnUrl("sub");
  const [aviso, setAviso] = useState<MensajeAviso | null>(null);
  const [dialogo, setDialogo] = useState(false);
  const [verArchivadas, setVerArchivadas] = useState(false);
  const enCurso = useRef(false);
  const [ocupado, setOcupado] = useState(false);

  const activas = categoria.subcategories.filter((s) => !s.archived);
  const viejas = categoria.subcategories.filter((s) => s.archived);

  // `values`: cuando la categoría cambia en el servidor (409 y recarga), el formulario toma los datos nuevos.
  const form = useForm<Valores>({
    resolver: zodResolver(Esquema),
    values: { name: categoria.name, group: categoria.group },
  });
  const grupo = useWatch({ control: form.control, name: "group" });
  const errores = form.formState.errors;

  async function guardar(valores: Valores) {
    if (enCurso.current) return;
    const cuerpo = cuerpoEditarCategoria(
      { name: valores.name, group: valores.group },
      { name: categoria.name, group: categoria.group, version: categoria.version },
    );
    if (cuerpo === null) {
      setAviso({ tipo: "info", texto: TEXTO_SIN_CAMBIOS });
      return;
    }
    enCurso.current = true;
    setOcupado(true);
    setAviso(null);
    try {
      const r = await escribir("E-34", {
        params: { spaceId, categoryId: categoria.id },
        body: cuerpo,
      });
      const d = decidirEditar(r.ok ? { ok: true } : r, "categoria");
      if (d.tipo === "guardada") {
        await recargar.recargarYa();
        setAviso({ tipo: "info", texto: TEXTO_GUARDADO });
      } else if (d.tipo === "nombre_tomado") {
        form.setError("name", { type: "server", message: d.texto });
      } else if (d.tipo === "existe_archivada") {
        // Si la archivada aún no está en memoria, primero se recarga E-32.
        const a =
          buscarArchivada(recargar.enMemoria()?.categories ?? [], d.archivedId) ??
          buscarArchivada((await recargar.recargarYa())?.categories ?? [], d.archivedId);
        form.setError("name", {
          type: "server",
          message: a
            ? textoYaExisteArchivadaAlEditar(a.name)
            : "Ya existe una categoría con ese nombre.",
        });
      } else if (d.tipo === "solo_lectura" || d.tipo === "no_existe") {
        // La recarga trae la categoría archivada (solo lectura) o ya no trae nada («no existe»).
        await recargar.recargarYa();
      } else {
        setAviso({ tipo: "error", texto: d.texto });
        if (d.tipo === "conflicto" || d.tipo === "dudosa") await recargar.recargarYa();
      }
    } finally {
      enCurso.current = false;
      setOcupado(false);
    }
  }

  async function archivar() {
    const d = await cambio.ejecutar(categoria, "archivar");
    if (d === null) return;
    if (d.tipo === "archivada") {
      router.replace("/plan/categorias");
      return;
    }
    setDialogo(false);
    setAviso(avisoDe(d));
  }
  async function desarchivar() {
    setAviso(null);
    const d = await cambio.ejecutar(categoria, "desarchivar");
    if (d !== null) setAviso(avisoDe(d));
  }

  /** Desarchiva una subcategoría (E-40) con su `version` vigente. */
  async function desarchivarSub(sub: { id: string; version: number }) {
    const r = await escribir("E-40", {
      params: { spaceId, subcategoryId: sub.id },
      body: { version: sub.version },
    });
    const d = decidirArchivoSub(r.ok ? { ok: true } : r);
    if (d.tipo === "actualizar" || d.tipo === "recargar" || d.tipo === "solo_lectura") {
      await recargar.recargarYa();
    } else if (d.tipo === "no_existe") {
      await recargar.recargarYa();
    }
    return d;
  }

  const subAbierta =
    hoja.valor !== null && hoja.valor !== "nueva"
      ? activas.find((s) => s.id === hoja.valor)
      : undefined;
  const abrirNueva = hoja.valor === "nueva";

  return (
    <section>
      <Enlace />
      <h1 className="break-words font-display text-3xl tracking-[-0.02em] text-foreground">
        {categoria.name}
      </h1>
      {categoria.archived ? (
        <p className="mt-1 text-base font-semibold text-foreground">Archivada</p>
      ) : null}

      {aviso ? <Aviso tipo={aviso.tipo}>{aviso.texto}</Aviso> : null}

      <div className={cn(TARJETA, "mt-4")}>
        <h2>Categoría</h2>
        {categoria.archived ? (
          <>
            <p className="mt-3 text-sm text-muted-foreground">Grupo</p>
            <p data-testid="grupo-actual" className="break-words text-base">
              {ETIQUETA_GRUPO[categoria.group]}
            </p>
          </>
        ) : (
          <form
            noValidate
            onSubmit={(e) => {
              void form.handleSubmit(guardar)(e);
            }}
          >
            <CampoCuenta
              etiqueta="Nombre"
              autoComplete="off"
              error={errores.name?.message}
              {...form.register("name")}
            />
            <SelectorGrupo
              nombre="grupo-categoria"
              valor={grupo}
              alCambiar={(g) => form.setValue("group", g, { shouldDirty: true })}
            />
            <p className="mt-2 text-sm text-muted-foreground">{TEXTO_CAMBIAR_GRUPO}</p>
            <Button type="submit" className="mt-6 w-full" disabled={ocupado}>
              {ocupado ? "Un momento…" : "Guardar"}
            </Button>
          </form>
        )}

        <h3 className="mt-6 text-base font-semibold text-foreground">Subcategorías</h3>
        {activas.length === 0 ? (
          <p className="mt-2 text-base text-muted-foreground">Sin subcategorías.</p>
        ) : (
          <ul className="mt-1 divide-y divide-border">
            {activas.map((s) => (
              <li key={s.id}>
                {categoria.archived ? (
                  <p className="break-words py-2 text-base">{s.name}</p>
                ) : (
                  <button
                    type="button"
                    data-testid="fila-subcategoria"
                    className={FILA}
                    onClick={() => hoja.abrir(s.id)}
                  >
                    <span className="min-w-0 flex-1 break-words text-base">{s.name}</span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-5 shrink-0 text-muted-foreground"
                    />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {categoria.id ? (
          <Button
            variant="outline"
            className="mt-3 w-full"
            onClick={() => {
              setAviso(null);
              hoja.abrir("nueva");
            }}
          >
            + Subcategoría
          </Button>
        ) : null}

        {viejas.length > 0 ? (
          <div className="mt-4">
            <h3>
              <Button
                variant="ghost"
                className="w-full justify-between"
                aria-expanded={categoria.archived || verArchivadas}
                onClick={() => setVerArchivadas((v) => !v)}
                disabled={categoria.archived}
              >
                Archivadas ({viejas.length})
                <ChevronRight
                  aria-hidden="true"
                  className={cn(
                    "size-5 shrink-0 transition-transform",
                    (categoria.archived || verArchivadas) && "rotate-90",
                  )}
                />
              </Button>
            </h3>
            {categoria.archived || verArchivadas ? (
              <ul className="mt-1 divide-y divide-border">
                {viejas.map((s) => (
                  <li
                    key={s.id}
                    data-testid={categoria.archived ? undefined : "fila-subcategoria-archivada"}
                    className="py-2"
                  >
                    <p className="break-words text-base">{s.name}</p>
                    {!categoria.archived ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-1 w-full"
                        onClick={() => {
                          setAviso(null);
                          void desarchivarSub(
                            buscarVigente(recargar.enMemoria(), categoria.id, s),
                          ).then((d) => {
                            if (d.tipo === "actualizar") {
                              setAviso({ tipo: "info", texto: TEXTO_SUBCATEGORIA_DESARCHIVADA });
                            } else if (d.tipo !== "solo_lectura") {
                              setAviso({ tipo: "error", texto: d.texto });
                            }
                          });
                        }}
                      >
                        Desarchivar
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {categoria.archived ? (
          <Button disabled={cambio.ocupado} onClick={() => void desarchivar()}>
            Desarchivar
          </Button>
        ) : (
          <Button
            variant="destructive"
            disabled={cambio.ocupado}
            onClick={() => {
              setAviso(null);
              void archivar();
            }}
          >
            Archivar categoría
          </Button>
        )}
      </div>

      {!categoria.archived ? (
        <>
          <DialogoArchivar
            abierto={dialogo}
            nombre={categoria.name}
            ocupado={cambio.ocupado}
            alCambiar={setDialogo}
            alConfirmar={() => void archivar()}
          />
          <HojaCrear
            abierta={abrirNueva}
            titulo="Nueva subcategoría"
            entidad="subcategoria"
            spaceId={spaceId}
            categoriaId={categoria.id}
            enviar={async (nombre) => {
              const r = await escribir("E-37", {
                params: { spaceId, categoryId: categoria.id },
                body: { name: nombre },
              });
              return r.ok ? { ok: true } : r;
            }}
            desarchivar={async (a) => {
              const d = await desarchivarSub(a);
              if (d.tipo === "actualizar") {
                return { tipo: "listo", texto: TEXTO_SUBCATEGORIA_DESARCHIVADA };
              }
              return d.tipo === "solo_lectura"
                ? { tipo: "solo_lectura" }
                : { tipo: "aviso", texto: d.texto };
            }}
            alCerrar={hoja.cerrar}
            alTerminar={(texto) => {
              setAviso({ tipo: "info", texto });
              hoja.cerrar();
            }}
            alSoloLectura={hoja.cerrar}
            alPerder={(texto) => {
              setAviso({ tipo: "error", texto });
              hoja.cerrar();
            }}
          />
          {subAbierta ? (
            <HojaSubcategoria
              abierta
              subcategoria={subAbierta}
              categoriaId={categoria.id}
              spaceId={spaceId}
              alCerrar={hoja.cerrar}
              alTerminar={(nuevo) => {
                if (nuevo !== undefined) setAviso(nuevo);
                hoja.cerrar();
              }}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/** La subcategoría con su `version` de E-32 ahora mismo (no la de cuando se pintó la fila). */
function buscarVigente(
  lista: { categories: SalidaCategoria[] } | undefined,
  categoriaId: string,
  respaldo: SalidaSubcategoria,
): SalidaSubcategoria {
  const c = lista?.categories.find((x) => x.id === categoriaId);
  return c?.subcategories.find((x) => x.id === respaldo.id) ?? respaldo;
}
