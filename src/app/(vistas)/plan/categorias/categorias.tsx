"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { SalidaCategoria } from "@/contracts/categories";
import { textoDeProblema } from "../../../_cliente/api";
import { Aviso } from "../../../_cliente/campos";
import { Button } from "../../../_ui/button";
import { cn } from "../../../_ui/utils";
import {
  problemaDe,
  useCategorias,
  useContextoEspacio,
  useEscribir,
  useRecargas,
} from "./_categorias/consultas";
import { ETIQUETA_GRUPO, GRUPOS_EN_ORDEN, type GrupoDeCategoria } from "./_categorias/etiquetas";
import { HojaCrear } from "./_categorias/hoja-crear";
import { activasDelGrupo, archivadas } from "./_categorias/lista";
import { TEXTO_NO_SE_PUDO_CARGAR, TEXTO_SIN_CATEGORIAS } from "./_categorias/textos";
import { avisoDe, useCambioArchivo } from "./_categorias/use-cambio-archivo";
import { useHojaEnUrl } from "./_categorias/use-hoja";

const TARJETA = "rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground";
const FILA =
  "flex min-h-14 w-full items-center justify-between gap-3 py-2 outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring";

type MensajeAviso = { tipo: "info" | "error"; texto: string };
const esGrupo = (v: string | null): v is GrupoDeCategoria =>
  v !== null && (GRUPOS_EN_ORDEN as readonly string[]).includes(v);

function Esqueleto() {
  return (
    <div
      data-testid="esqueleto-categorias"
      role="status"
      aria-label="Cargando categorías"
      className="mt-4 animate-pulse space-y-3"
    >
      <div className="h-32 rounded-[var(--radius)] bg-muted" />
      <div className="h-32 rounded-[var(--radius)] bg-muted" />
      <div className="h-32 rounded-[var(--radius)] bg-muted" />
    </div>
  );
}

/** P5 · `/plan/categorias` (E-32): cuatro tarjetas de grupo, las categorías de cada una y las archivadas plegadas. */
export function Categorias() {
  const { spaceId } = useContextoEspacio();
  const lista = useCategorias(spaceId);
  const recargar = useRecargas(spaceId);
  // El aviso que dejó la pantalla anterior (p. ej. «$ X volvieron a Por asignar.»): se lee al pintar y se olvida al montar.
  const [aviso, setAviso] = useState<MensajeAviso | null>(() => {
    const texto = recargar.leerAviso();
    return texto === undefined ? null : { tipo: "info", texto };
  });
  useEffect(() => {
    recargar.olvidarAviso();
  }, [recargar]);

  return (
    <section>
      <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">Categorías</h1>
      {lista.isPending ? <Esqueleto /> : null}
      {lista.isError && !lista.data ? (
        <>
          <Aviso tipo="error">{TEXTO_NO_SE_PUDO_CARGAR}</Aviso>
          <p className="mt-2 text-sm text-foreground">
            {textoDeProblema(problemaDe(lista.error) ?? { code: "internal", status: 0 })}
          </p>
          <Button variant="outline" className="mt-4 w-full" onClick={() => void lista.refetch()}>
            Reintentar
          </Button>
        </>
      ) : null}
      {lista.data && spaceId !== undefined ? (
        <Contenido
          categorias={lista.data.categories}
          spaceId={spaceId}
          aviso={aviso}
          alAvisar={setAviso}
        />
      ) : null}
    </section>
  );
}

function Contenido({
  categorias,
  spaceId,
  aviso,
  alAvisar,
}: {
  categorias: SalidaCategoria[];
  spaceId: string;
  aviso: MensajeAviso | null;
  alAvisar: (a: MensajeAviso | null) => void;
}) {
  const hoja = useHojaEnUrl("nueva");
  const escribir = useEscribir();
  const [verArchivadas, setVerArchivadas] = useState(false);
  const cambio = useCambioArchivo(spaceId);
  const viejas = archivadas(categorias);
  const grupoDeLaHoja = esGrupo(hoja.valor) ? hoja.valor : null;

  return (
    <>
      {aviso ? <Aviso tipo={aviso.tipo}>{aviso.texto}</Aviso> : null}

      {GRUPOS_EN_ORDEN.map((g) => {
        const activas = activasDelGrupo(categorias, g);
        return (
          <div key={g} data-testid={`grupo-${g}`} className={cn(TARJETA, "mt-4")}>
            <h2>{ETIQUETA_GRUPO[g]}</h2>
            {activas.length === 0 ? (
              <p className="mt-2 text-base text-muted-foreground">{TEXTO_SIN_CATEGORIAS}</p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {activas.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={`/plan/categorias/${c.id}`}
                      data-testid="fila-categoria"
                      className={FILA}
                    >
                      <span className="min-w-0 flex-1">
                        <span
                          data-testid="categoria-nombre"
                          className="block break-words text-base font-semibold"
                        >
                          {c.name}
                        </span>
                        {c.subcategories.some((s) => !s.archived) ? (
                          <span
                            data-testid="categoria-subs"
                            className="block break-words text-sm text-muted-foreground"
                          >
                            {c.subcategories
                              .filter((s) => !s.archived)
                              .map((s) => s.name)
                              .join(" · ")}
                          </span>
                        ) : null}
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-5 shrink-0 text-muted-foreground"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Button variant="outline" className="mt-4 w-full" onClick={() => hoja.abrir(g)}>
              + Categoría
            </Button>
          </div>
        );
      })}

      {viejas.length > 0 ? (
        <div className="mt-6">
          <h3>
            <Button
              variant="ghost"
              className="w-full justify-between"
              aria-expanded={verArchivadas}
              onClick={() => setVerArchivadas((v) => !v)}
            >
              Archivadas ({viejas.length})
              <ChevronRight
                aria-hidden="true"
                className={cn("size-5 shrink-0 transition-transform", verArchivadas && "rotate-90")}
              />
            </Button>
          </h3>
          {verArchivadas ? (
            <ul
              aria-label="Categorías archivadas"
              className={cn(TARJETA, "mt-2 divide-y divide-border py-2")}
            >
              {viejas.map((c) => (
                <li key={c.id} data-testid="fila-archivada" className="py-2">
                  <Link href={`/plan/categorias/${c.id}`} className={FILA}>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-base font-semibold">{c.name}</span>
                      <span className="block break-words text-sm text-muted-foreground">
                        {ETIQUETA_GRUPO[c.group]}
                      </span>
                    </span>
                  </Link>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-1 w-full"
                    disabled={cambio.ocupado}
                    onClick={() => {
                      alAvisar(null);
                      void cambio.ejecutar(c, "desarchivar").then((d) => {
                        if (d) alAvisar(avisoDe(d));
                      });
                    }}
                  >
                    Desarchivar
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <HojaCrear
        abierta={grupoDeLaHoja !== null}
        titulo={`Nueva categoría en ${grupoDeLaHoja ? ETIQUETA_GRUPO[grupoDeLaHoja] : ""}`}
        entidad="categoria"
        spaceId={spaceId}
        enviar={async (nombre) => {
          if (grupoDeLaHoja === null)
            return { ok: false, problema: { code: "internal", status: 0 } };
          const r = await escribir("E-33", {
            params: { spaceId },
            body: { name: nombre, group: grupoDeLaHoja },
          });
          return r.ok ? { ok: true } : r;
        }}
        desarchivar={async (a) => {
          await escribir("E-33", { params: { spaceId }, body: { name: a.name, group: "needs" } });
          const d = await cambio.ejecutar(a, "desarchivar");
          if (d === null) return { tipo: "aviso", texto: "" };
          const { texto } = avisoDe(d);
          return d.tipo === "desarchivada" ? { tipo: "listo", texto } : { tipo: "aviso", texto };
        }}
        alCerrar={hoja.cerrar}
        alTerminar={(texto) => {
          alAvisar({ tipo: "info", texto });
          hoja.cerrar();
        }}
        alSoloLectura={hoja.cerrar}
        alPerder={(texto) => alAvisar({ tipo: "error", texto })}
      />
    </>
  );
}
