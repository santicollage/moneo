"use client";

import { SlidersHorizontal, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { textoDeProblema } from "../../../_cliente/api";
import { Aviso } from "../../../_cliente/campos";
import { fechaDeHoy } from "../../../_cliente/fechas";
import { Button } from "../../../_ui/button";
import { Correo } from "../../../_ui/correo";
import { useHojaEnUrl } from "../../../_ui/use-hoja";
import { useListaMovimientos } from "../../movimiento/_movimiento/consultas";
import { useCategorias } from "../../plan/categorias/_categorias/consultas";
import { problemaDe, useContextoEspacio, useLista } from "../_cuentas/consultas";
import { Secciones } from "../_cuentas/secciones";
import { agruparPorDia, tituloDeDia } from "./_movimientos/agrupar";
import { FilaMovimiento } from "./_movimientos/fila-movimiento";
import { chipsDe, leerFiltros, RUTA_LISTA, rutaCon, type Chip } from "./_movimientos/filtros";
import { HojaFiltros } from "./_movimientos/hoja-filtros";
import { TEXTO_NO_CARGO, TEXTO_VACIA, TEXTO_VACIA_CON_FILTROS } from "./_movimientos/textos";

const TARJETA = "rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground";
const textoDeError = (error: unknown) =>
  textoDeProblema(problemaDe(error) ?? { code: "internal", status: 0 });

/** `/cuentas/movimientos` (E-26): los movimientos del espacio por día. Los filtros viven en la URL. */
export function Movimientos() {
  const router = useRouter();
  const { spaceId } = useContextoEspacio();
  const busqueda = useSearchParams().toString();
  const filtros = useMemo(() => leerFiltros(new URLSearchParams(busqueda)), [busqueda]);
  const lista = useListaMovimientos(spaceId, filtros);
  // Solo para la hoja y los nombres de los chips: si fallan, la lista sigue (c34).
  const cuentas = useLista(spaceId);
  const categorias = useCategorias(spaceId);
  const hoja = useHojaEnUrl("filtrar");
  /** Cada vez que se abre, la hoja empieza con los filtros puestos, aunque la anterior aún se esté cerrando (c29). */
  const [aperturas, setAperturas] = useState(0);
  const botonFiltrar = useRef<HTMLButtonElement>(null);

  const chips = chipsDe(filtros, {
    cuentas: cuentas.data?.accounts,
    titulares: cuentas.data?.totals.byHolder.map((t) => t.holder),
    categorias: categorias.data?.categories,
  });
  /** Quitar filtros agrega una entrada: el atrás los devuelve. Lo que se tocó desaparece: el foco va a «Filtrar». */
  function irA(ruta: string) {
    router.push(ruta, { scroll: false });
    botonFiltrar.current?.focus();
  }

  const dias = agruparPorDia(lista.data?.pages ?? []);
  return (
    <section>
      <Secciones activa="/cuentas/movimientos" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">Movimientos</h1>
        <Button
          ref={botonFiltrar}
          variant="outline"
          size="sm"
          onClick={() => {
            setAperturas((n) => n + 1);
            hoja.abrir("1");
          }}
        >
          <SlidersHorizontal aria-hidden="true" className="size-5" />
          Filtrar
        </Button>
      </div>
      {chips.length > 0 ? <Chips chips={chips} alQuitar={(c) => irA(rutaCon(c.sin))} /> : null}

      {lista.data ? (
        dias.length === 0 ? (
          <div className={`${TARJETA} mt-4`}>
            <p className="text-base">{chips.length > 0 ? TEXTO_VACIA_CON_FILTROS : TEXTO_VACIA}</p>
            {chips.length > 0 ? (
              <Button variant="outline" className="mt-4 w-full" onClick={() => irA(RUTA_LISTA)}>
                Quitar filtros
              </Button>
            ) : null}
          </div>
        ) : (
          // Con otros filtros es otra lista: no hereda a qué fila iba el foco.
          <Dias key={rutaCon(filtros)} dias={dias} lista={lista} />
        )
      ) : lista.isError ? (
        <>
          <Aviso tipo="error">{TEXTO_NO_CARGO}</Aviso>
          <p className="mt-2 text-sm text-foreground">{textoDeError(lista.error)}</p>
          <Button variant="outline" className="mt-4 w-full" onClick={() => void lista.refetch()}>
            Reintentar
          </Button>
        </>
      ) : (
        <Esqueleto />
      )}

      <HojaFiltros
        key={aperturas}
        abierta={hoja.valor === "1"}
        filtros={filtros}
        cuentas={cuentas}
        categorias={categorias}
        alCerrar={hoja.cerrar}
        alAplicar={(nuevos) => {
          const destino = rutaCon(nuevos);
          // Sin cambios es solo cerrar: reemplazar dejaría dos veces la misma lista en el historial.
          if (destino === rutaCon(filtros)) hoja.cerrar();
          else hoja.cerrarEn(destino);
        }}
      />
    </section>
  );
}

function Chips({ chips, alQuitar }: { chips: Chip[]; alQuitar: (c: Chip) => void }) {
  return (
    <ul aria-label="Filtros activos" className="mt-3 flex flex-wrap gap-2">
      {chips.map((c) => (
        <li
          key={c.clave}
          className="flex max-w-full min-w-0 items-center rounded-[var(--radius-control)] border border-input bg-field pl-4 text-foreground"
        >
          <span className="min-w-0 break-words text-base">
            <Correo valor={c.nombre} />
          </span>
          <button
            type="button"
            aria-label={`Quitar filtro: ${c.nombre}`}
            onClick={() => alQuitar(c)}
            className="grid size-11 shrink-0 place-items-center rounded-full outline-none hover:bg-muted focus-visible:outline-[3px] focus-visible:outline-ring"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Los días cargados y, debajo, «Cargar más» o el error de la página que falló (c20, c21). */
function Dias({
  dias,
  lista,
}: {
  dias: ReturnType<typeof agruparPorDia>;
  lista: ReturnType<typeof useListaMovimientos>;
}) {
  const hoy = fechaDeHoy();
  const caja = useRef<HTMLDivElement>(null);
  const boton = useRef<HTMLButtonElement>(null);
  /** Cuántas filas había al pedir más: la que sigue es la primera nueva. */
  const habia = useRef<number | null>(null);
  const total = dias.reduce((n, d) => n + d.movimientos.length, 0);

  // Con el teclado se sigue desde la primera fila nueva; el botón pudo desaparecer con el foco. Si la persona ya se movió a
  // otra parte, no se le quita.
  useEffect(() => {
    const desde = habia.current;
    if (desde === null || total <= desde) return;
    habia.current = null;
    const activo = document.activeElement;
    if (activo !== null && activo !== document.body && activo !== boton.current) return;
    caja.current?.querySelectorAll("a")[desde]?.focus({ preventScroll: true });
  }, [total]);

  function cargarMas() {
    if (lista.isFetchingNextPage) return;
    habia.current = total;
    void lista.fetchNextPage().then((r) => {
      if (r.isError) habia.current = null;
    });
  }

  return (
    <div ref={caja}>
      {dias.map((d) => (
        <div key={d.fecha} data-testid="grupo-dia" className={`${TARJETA} mt-4`}>
          <h2>{tituloDeDia(d.fecha, hoy)}</h2>
          <ul className="mt-2 divide-y divide-border">
            {d.movimientos.map((m) => (
              <li key={m.id}>
                <FilaMovimiento movimiento={m} />
              </li>
            ))}
          </ul>
        </div>
      ))}
      {lista.isFetchNextPageError ? <Aviso tipo="error">{textoDeError(lista.error)}</Aviso> : null}
      {lista.hasNextPage ? (
        // No se desactiva mientras carga: perdería el foco.
        <Button
          ref={boton}
          variant="outline"
          className="mt-4 w-full"
          aria-disabled={lista.isFetchingNextPage || undefined}
          onClick={cargarMas}
        >
          {lista.isFetchingNextPage
            ? "Cargando…"
            : lista.isFetchNextPageError
              ? "Reintentar"
              : "Cargar más"}
        </Button>
      ) : null}
    </div>
  );
}

function Esqueleto() {
  return (
    <div
      data-testid="esqueleto-movimientos"
      role="status"
      aria-label="Cargando movimientos"
      className="mt-4 animate-pulse space-y-3"
    >
      <div className="h-40 rounded-[var(--radius)] bg-muted" />
      <div className="h-40 rounded-[var(--radius)] bg-muted" />
    </div>
  );
}
