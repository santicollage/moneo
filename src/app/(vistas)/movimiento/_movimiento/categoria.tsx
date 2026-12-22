"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../../_ui/button";
import { Input } from "../../../_ui/input";
import { Label } from "../../../_ui/label";
import { buscarCategorias, etiquetaCategoria, gruposConCategorias } from "./buscar";
import { Grupo, OpcionBoton } from "./controles";
import type { Contexto, Estado } from "./formulario";
import { TEXTO_SIN_CATEGORIAS, TEXTO_SIN_RESULTADOS } from "./textos";

type Eleccion = Estado["categoria"];

/**
 * La categoría (c12 a c16): recientes y «Buscar o ver todas»; al elegir queda el chip con sus subcategorías, ninguna puesta.
 * La lista va dentro de la página (no en una hoja) y se abre con un botón: no depende del foco.
 */
export function ElegirCategoria({
  ctx,
  valor,
  alCambiar,
  error,
  errorSub,
}: {
  ctx: Contexto;
  valor: Eleccion;
  alCambiar: (nueva: Eleccion) => void;
  error?: string | null;
  errorSub?: string | null;
}) {
  const id = useId();
  const [abierta, setAbierta] = useState(false);
  const [texto, setTexto] = useState("");
  const quitar = useRef<HTMLButtonElement>(null);
  const abrir = useRef<HTMLButtonElement>(null);
  // Al elegir o quitar, el botón que tenía el foco desaparece: sin esto, el teclado volvería al comienzo de la página.
  const moverFoco = useRef(false);
  const elegida = ctx.categories.find((c) => c.id === valor?.id);
  const elegidaId = elegida?.id;
  useEffect(() => {
    if (!moverFoco.current) return;
    moverFoco.current = false;
    (elegidaId === undefined ? abrir : quitar).current?.focus({ preventScroll: true });
  }, [elegidaId]);

  function elegir(categoryId: string, sub: string | null) {
    moverFoco.current = true;
    setAbierta(false);
    setTexto("");
    alCambiar({ id: categoryId, sub });
  }

  if (ctx.categories.length === 0) {
    return (
      <Grupo titulo="Categoría" error={error}>
        <p className="mt-1 text-base text-foreground">{TEXTO_SIN_CATEGORIAS}</p>
        <Link
          href="/plan/categorias"
          className="inline-flex min-h-11 items-center text-base underline"
        >
          Crear categorías
        </Link>
      </Grupo>
    );
  }

  if (elegida) {
    return (
      <Grupo titulo="Categoría" error={error}>
        <div className="mt-1 flex items-center gap-3 rounded-[var(--radius-control)] border border-primary bg-primary py-1 pr-1 pl-4 text-primary-foreground">
          <p className="min-w-0 flex-1 break-words text-base font-semibold">{elegida.name}</p>
          <Button
            ref={quitar}
            variant="outline"
            size="sm"
            data-opcion=""
            onClick={() => {
              moverFoco.current = true;
              alCambiar(null);
            }}
          >
            Quitar
          </Button>
        </div>
        {elegida.subcategories.length > 0 || errorSub ? (
          <Grupo titulo="Subcategoría" error={errorSub} className="mt-3">
            <div className="mt-1 flex flex-wrap gap-2">
              {elegida.subcategories.map((s) => {
                const activa = valor?.sub === s.id;
                return (
                  <OpcionBoton
                    key={s.id}
                    activo={activa}
                    aria-pressed={activa}
                    onClick={() => alCambiar({ id: elegida.id, sub: activa ? null : s.id })}
                  >
                    <span className="min-w-0 break-words">{s.name}</span>
                  </OpcionBoton>
                );
              })}
            </div>
          </Grupo>
        ) : null}
      </Grupo>
    );
  }

  const recientes = ctx.recents.flatMap((r) => {
    const etiqueta = etiquetaCategoria(ctx.categories, r.categoryId, r.subcategoryId);
    return etiqueta === null ? [] : [{ ...r, etiqueta }];
  });
  const resultados = texto.trim() === "" ? null : buscarCategorias(ctx.categories, texto);
  return (
    <Grupo titulo="Categoría" error={error}>
      {recientes.length > 0 ? (
        <Grupo titulo="Recientes" className="mt-1">
          <div className="mt-1 flex flex-wrap gap-2">
            {recientes.map((r) => (
              <OpcionBoton
                key={`${r.categoryId} ${r.subcategoryId}`}
                onClick={() => elegir(r.categoryId, r.subcategoryId)}
              >
                <span className="min-w-0 break-words">{r.etiqueta}</span>
              </OpcionBoton>
            ))}
          </div>
        </Grupo>
      ) : null}
      <Button
        ref={abrir}
        variant="outline"
        data-opcion=""
        className="mt-3 w-full"
        aria-expanded={abierta}
        aria-controls={`${id}-lista`}
        onClick={() => {
          setAbierta((a) => !a);
          setTexto("");
        }}
      >
        Buscar o ver todas
      </Button>
      <div id={`${id}-lista`} hidden={!abierta} className="mt-3">
        {abierta ? (
          <>
            <Label htmlFor={`${id}-buscar`}>Buscar categoría</Label>
            <Input
              id={`${id}-buscar`}
              className="mt-1"
              autoComplete="off"
              enterKeyHint="search"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                // Enter aquí es buscar, no guardar el movimiento.
                if (e.key === "Enter") e.preventDefault();
              }}
            />
            {resultados === null ? (
              gruposConCategorias(ctx.categories).map((g) => (
                <div key={g.nombre} data-testid="grupo-categorias" className="mt-4">
                  <h3>{g.nombre}</h3>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {g.categorias.map((c) => (
                      <OpcionBoton key={c.id} onClick={() => elegir(c.id, null)}>
                        <span className="min-w-0 break-words">{c.name}</span>
                      </OpcionBoton>
                    ))}
                  </div>
                </div>
              ))
            ) : resultados.length === 0 ? (
              <p role="status" className="mt-3 text-base text-foreground">
                {TEXTO_SIN_RESULTADOS}
              </p>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                {resultados.map((r) => (
                  <OpcionBoton
                    key={`${r.categoryId} ${r.subcategoryId}`}
                    onClick={() => elegir(r.categoryId, r.subcategoryId)}
                  >
                    <span className="min-w-0 break-words">{r.etiqueta}</span>
                  </OpcionBoton>
                ))}
              </div>
            )}
          </>
        ) : null}
      </div>
    </Grupo>
  );
}
