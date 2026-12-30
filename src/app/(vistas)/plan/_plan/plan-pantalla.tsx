"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { SalidaPlan } from "@/contracts/plan";
import { Aviso } from "../../../_cliente/campos";
import { mostrarPeriodo, periodoSiguiente } from "../../../_cliente/fechas";
import { Button, variantesBoton } from "../../../_ui/button";
import { useHojaEnUrl } from "../../../_ui/use-hoja";
import { cn } from "../../../_ui/utils";
import { nombreDeMes } from "../../cuentas/movimientos/_movimientos/filtros";
import { ETIQUETA_GRUPO } from "../categorias/_categorias/etiquetas";
import { EnlaceCategorias } from "../enlace-categorias";
import { problemaDe, useContextoEspacio, useContextoRegistro, usePlan } from "./consultas";
import { COLUMNAS, FilaCategoria, TABLA } from "./fila";
import { HojaCategoria } from "./hoja-categoria";
import {
  buscarCategoria,
  gruposConCategorias,
  leerMes,
  mesVecino,
  type Paso,
  primerosPasos,
  resumenDelPlan,
} from "./plan";
import {
  TEXTO_DESLIZA,
  TEXTO_FUERA_DE_RANGO,
  TEXTO_NO_CARGO,
  TEXTO_REVISA_CONEXION,
  textoMesPasado,
} from "./textos";

const TARJETA = "rounded-[var(--radius)] border border-border bg-card p-4 text-card-foreground";
const COLOR_GRUPO = {
  needs: "bg-group-necesidades",
  wants: "bg-group-deseos",
  savings: "bg-group-ahorro",
  investment: "bg-group-inversion",
} as const;

/** `/plan` (E-41). El mes y la hoja viven en la URL. Solo lectura (F6-04a). */
export function PlanPantalla() {
  const { spaceId } = useContextoEspacio();
  const pedido = leerMes(useSearchParams());
  // c1: sin `?mes=`, el mes es el de `today` del servidor (E-28), nunca el del reloj del teléfono.
  const registro = useContextoRegistro(pedido === null ? spaceId : undefined);
  const periodo = pedido ?? registro.data?.today.slice(0, 7) ?? null;
  const consulta = usePlan(spaceId, periodo);
  const hoja = useHojaEnUrl("categoria");

  const fallo = pedido === null && registro.isError ? registro : consulta.isError ? consulta : null;
  // c5: con un fallo no se enseña lo de una carga anterior.
  const plan = fallo === null ? consulta.data : undefined;
  // El último `today` conocido: las flechas no desaparecen mientras carga otro mes o si falla.
  const [hoy, setHoy] = useState<string>();
  const visto = consulta.data?.today ?? registro.data?.today;
  if (visto !== undefined && visto !== hoy) setHoy(visto);

  return (
    <section>
      <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">Plan</h1>
      {periodo === null ? null : <Mes periodo={periodo} hoy={hoy} />}
      {fallo ? (
        problemaDe(fallo.error)?.code === "period_out_of_range" ? (
          <FueraDeRango spaceId={spaceId} />
        ) : (
          <Fallo alReintentar={() => void fallo.refetch()} />
        )
      ) : plan ? (
        <Contenido plan={plan} alAbrir={hoja.abrir} />
      ) : (
        <Esqueleto />
      )}
      <EnlaceCategorias />
      {plan ? (
        <HojaCategoria
          plan={plan}
          elegida={buscarCategoria(plan, hoja.valor)}
          alCerrar={hoja.cerrar}
        />
      ) : null}
    </section>
  );
}

/** El mes a la vista y las flechas. Sin `hoy` no se sabe hasta dónde llegan: no salen. */
function Mes({ periodo, hoy }: { periodo: string; hoy: string | undefined }) {
  const flecha = (dir: -1 | 1, nombre: string, signo: string) => {
    const destino = hoy === undefined ? null : mesVecino(periodo, hoy, dir);
    return destino === null ? (
      <span className="size-11" />
    ) : (
      <Link
        href={`/plan?mes=${destino}`}
        scroll={false}
        aria-label={nombre}
        className="grid size-11 place-items-center rounded-full text-2xl text-foreground hover:bg-muted"
      >
        <span aria-hidden="true">{signo}</span>
      </Link>
    );
  };
  return (
    <div className="mt-2 flex items-center justify-between gap-2">
      {flecha(-1, "Mes anterior", "‹")}
      <p data-testid="mes" className="text-lg font-semibold text-foreground">
        {nombreDeMes(periodo)}
      </p>
      {flecha(1, "Mes siguiente", "›")}
    </div>
  );
}

/** c2: el enlace al mes actual, que lo dice `today` de E-28; si no se puede leer, «Reintentar» (nunca el reloj). */
function FueraDeRango({ spaceId }: { spaceId: string | undefined }) {
  const registro = useContextoRegistro(spaceId);
  const actual = registro.data?.today.slice(0, 7);
  return (
    <>
      <Aviso tipo="error">{TEXTO_FUERA_DE_RANGO}</Aviso>
      {registro.isError ? (
        <Button variant="outline" className="mt-4 w-full" onClick={() => void registro.refetch()}>
          Reintentar
        </Button>
      ) : actual === undefined ? null : (
        <Link
          href={`/plan?mes=${actual}`}
          className={cn(variantesBoton({ variant: "outline" }), "mt-4 w-full")}
        >
          Ir a {mostrarPeriodo(actual)}
        </Link>
      )}
    </>
  );
}

function Fallo({ alReintentar }: { alReintentar: () => void }) {
  return (
    <>
      <Aviso tipo="error">{TEXTO_NO_CARGO}</Aviso>
      <p className="mt-2 text-sm text-foreground">{TEXTO_REVISA_CONEXION}</p>
      <Button variant="outline" className="mt-4 w-full" onClick={alReintentar}>
        Reintentar
      </Button>
    </>
  );
}

function Contenido({ plan, alAbrir }: { plan: SalidaPlan; alAbrir: (id: string) => void }) {
  const { franja, sobregiros, descuadre } = resumenDelPlan(plan);
  const siguiente = periodoSiguiente(plan.period);
  const pasos = primerosPasos(plan.setup);
  return (
    <>
      {plan.isCurrent ? null : (
        <div data-testid="banner-pasado" className={cn(TARJETA, "mt-3")}>
          <p>{textoMesPasado(mostrarPeriodo(plan.period), mostrarPeriodo(siguiente))}</p>
          <Link
            href={`/plan?mes=${siguiente}`}
            className="inline-flex min-h-11 items-center font-semibold underline"
          >
            Ir a {mostrarPeriodo(siguiente)}
          </Link>
        </div>
      )}
      {franja.tipo === "negativo" ? (
        <p
          data-testid="banner-de-mas"
          className="mt-3 rounded-[var(--radius)] bg-danger-surface p-4 text-lg font-semibold break-words text-danger-foreground"
        >
          {franja.texto}
        </p>
      ) : (
        <p
          data-testid="franja"
          className="grain mt-3 rounded-[var(--radius)] bg-primary p-4 text-lg font-semibold break-words text-primary-foreground"
        >
          {franja.texto}
        </p>
      )}
      {sobregiros.length > 0 ? (
        <div
          data-testid="banner-sobregiro"
          className="mt-3 flex flex-wrap items-center gap-2 rounded-[var(--radius)] bg-danger-surface p-4 text-danger-foreground"
        >
          <p className="font-semibold">⊘ {sobregiros.length} en sobregiro:</p>
          {sobregiros.map((s, i) => (
            // La coma va pegada a su botón: suelta, podría saltar sola a la línea siguiente.
            <span key={s.id} className="flex max-w-full min-w-0 items-center">
              <Button
                variant="outline"
                size="sm"
                className="h-auto min-h-11 max-w-full min-w-0 shrink whitespace-normal"
                onClick={() => alAbrir(s.id)}
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">{s.nombre}</span>
              </Button>
              {i < sobregiros.length - 1 ? <span>,</span> : null}
            </span>
          ))}
        </div>
      ) : null}
      {descuadre === null ? null : (
        <p
          data-testid="banner-descuadre"
          className="mt-3 rounded-[var(--radius)] bg-danger-surface p-4 text-danger-foreground"
        >
          {descuadre}
        </p>
      )}
      {pasos ? <PrimerosPasos pasos={pasos} /> : null}
      <Grupos plan={plan} alAbrir={alAbrir} />
    </>
  );
}

function PrimerosPasos({ pasos }: { pasos: Paso[] }) {
  return (
    <div data-testid="primeros-pasos" className={cn(TARJETA, "mt-4")}>
      <h2>Primeros pasos</h2>
      <ul className="mt-2 space-y-1">
        {pasos.map((p) => (
          <li key={p.nombre} className="flex gap-2">
            <span aria-hidden="true">{p.hecho ? "☑" : "☐"}</span>
            <span className="min-w-0 break-words">
              <span className="sr-only">{p.hecho ? "Hecho: " : "Pendiente: "}</span>
              {p.nombre}
              {p.nota === null ? null : (
                <span className="block text-sm text-muted-foreground">{p.nota}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Grupos({ plan, alAbrir }: { plan: SalidaPlan; alAbrir: (id: string) => void }) {
  const fin = useRef<HTMLDivElement>(null);
  const [alFinal, setAlFinal] = useState(true);
  useEffect(() => {
    const marca = fin.current;
    if (!marca) return;
    const observador = new IntersectionObserver(([e]) => setAlFinal(e?.isIntersecting ?? true));
    observador.observe(marca);
    return () => observador.disconnect();
  }, []);
  return (
    <>
      {gruposConCategorias(plan).map((g) => (
        <div key={g.group} data-testid="grupo" className={cn(TARJETA, "mt-4")}>
          <div className="flex items-center gap-2">
            <span
              data-testid="color-grupo"
              aria-hidden="true"
              className={cn("size-3 shrink-0 rounded-full", COLOR_GRUPO[g.group])}
            />
            <h2>{ETIQUETA_GRUPO[g.group]}</h2>
          </div>
          <div className={cn("mt-2", TABLA)}>
            <div
              data-testid="columnas"
              aria-hidden="true"
              className={cn("hidden text-sm text-muted-foreground", COLUMNAS)}
            >
              <span>Categoría</span>
              <span className="text-right">Asignado</span>
              <span className="text-right">Gastado</span>
              <span className="text-right">Disponible</span>
            </div>
            <ul className={cn("divide-y divide-border", COLUMNAS)}>
              {g.categories.map((c) => (
                <li key={c.id} className={COLUMNAS}>
                  <FilaCategoria categoria={c} alAbrir={() => alAbrir(c.id)} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      ))}
      <div ref={fin} aria-hidden="true" className="h-px" />
      {/* Encima de la píldora y a la izquierda del «+»; invisible (no quitado) para que la página no cambie de alto. */}
      <p
        aria-hidden={alFinal}
        className={cn(
          "pointer-events-none sticky bottom-28 mr-16 text-center text-sm font-semibold text-foreground lg:bottom-4 lg:mr-0",
          alFinal && "invisible",
        )}
      >
        <span className="rounded-full bg-muted px-3 py-1">{TEXTO_DESLIZA}</span>
      </p>
    </>
  );
}

function Esqueleto() {
  return (
    <div role="status" aria-label="Cargando el plan" className="mt-3 animate-pulse space-y-3">
      <div className="h-20 rounded-[var(--radius)] bg-muted" />
      <div className="h-40 rounded-[var(--radius)] bg-muted" />
    </div>
  );
}
