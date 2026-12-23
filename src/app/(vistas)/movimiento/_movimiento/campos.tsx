"use client";

// Lo que el registro y la edición de un movimiento comparten (F6-03a y F6-03c PR 2): los campos, la barra de «Guardar» con
// su manejo del foco y del toque, y el marco de pantalla completa. El envío, la clave y la duda NO se comparten: ahí vive
// lo que evita duplicados y cada pantalla lo decide sola.
import { X } from "lucide-react";
import { useRef, useState, type ComponentProps } from "react";
import { textoDeProblema, type Problema } from "../../../_cliente/api";
import { Aviso } from "../../../_cliente/campos";
import { Button } from "../../../_ui/button";
import { cn } from "../../../_ui/utils";
import { CampoCuenta } from "../../cuentas/_cuentas/controles";
import { ElegirCategoria } from "./categoria";
import { ElegirCuenta, ElegirFecha } from "./cuenta-y-fecha";
import {
  elegirDesde,
  errorMonto,
  errorNota,
  pideCategoria,
  type CampoRechazado,
  type Contexto,
  type Estado,
} from "./formulario";
import { TEXTO_UNA_CUENTA } from "./textos";

export type Errores = Partial<Record<CampoRechazado, string>>;

const esCampoDeTexto = (e: Element | null): e is HTMLInputElement =>
  e instanceof HTMLInputElement && e.type === "text";

/**
 * Mientras el dedo está abajo la barra de «Guardar» no se mueve: si pasara a fija, taparía lo que se está tocando y el toque
 * se perdería (F6-03a, c24 y c26). Se acomoda cuando el toque termina. `propiedades` va en el `<form>`.
 */
export function useFocoYToque() {
  const [enTexto, setEnTexto] = useState(false);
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
  const propiedades: Pick<
    ComponentProps<"form">,
    "onFocus" | "onBlur" | "onPointerDownCapture" | "onClick" | "onPointerCancel" | "onPointerUp"
  > = {
    onFocus: alEnfocar,
    onBlur: (e) => {
      // Con `relatedTarget` hay un foco nuevo, que avisa él mismo; sin él, el foco quedó en ninguna parte.
      if (!tocando.current && e.relatedTarget === null) setEnTexto(false);
    },
    onPointerDownCapture: (e) => {
      clearTimeout(respaldo.current); // el de un toque anterior soltaría este
      const activo = document.activeElement;
      if (!esCampoDeTexto(activo)) return;
      tocando.current = true;
      if (e.target instanceof Element && e.target.closest("[data-opcion]")) activo.blur();
    },
    onClick: alSoltar,
    onPointerCancel: alSoltar,
    // Si el dedo se levanta fuera de donde bajó no hay `click`: este es el respaldo, después de cualquier toque.
    onPointerUp: () => {
      clearTimeout(respaldo.current);
      respaldo.current = setTimeout(alSoltar, 400);
    },
  };
  return { enTexto, quitarTexto: () => setEnTexto(false), propiedades };
}

/** Pantalla completa: el título y, si hay `alCerrar`, el «Cerrar». */
export function MarcoPantalla({
  titulo,
  alCerrar,
  cerrarInactivo,
  children,
}: {
  titulo: string;
  alCerrar?: () => void;
  cerrarInactivo?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="flex min-h-[calc(100dvh-1rem)] flex-col lg:min-h-[calc(100dvh-2.5rem)]">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h1 className="min-w-0 break-words">{titulo}</h1>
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

/**
 * c25: con el foco en un texto va en el flujo (el teclado taparía algo fijo); sin él, pegado abajo. `sticky` y no `fixed`:
 * ocupa su lugar en los dos casos y nada se corre al cambiar.
 */
export function BarraGuardar({
  enTexto,
  resumen,
  etiqueta,
  inactivo,
}: {
  enTexto: boolean;
  resumen: React.ReactNode;
  etiqueta: string;
  inactivo: boolean;
}) {
  return (
    <div
      data-testid="barra-guardar"
      className={cn(
        "-mx-4 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]",
        enTexto ? "static" : "sticky bottom-0 z-10 mt-auto border-t border-border bg-background",
      )}
    >
      <p
        data-testid="resumen"
        className="min-h-6 break-words text-center text-base text-foreground"
      >
        {resumen}
      </p>
      <Button
        type="submit"
        className="mt-2 w-full"
        disabled={inactivo}
        // Al presionar, el campo NO pierde el foco: si lo perdiera, esta barra se movería bajo el dedo y el toque se
        // perdería (c26).
        onMouseDown={(e) => e.preventDefault()}
      >
        {etiqueta}
      </Button>
    </div>
  );
}

/** Lo que el formulario muestra mientras E-28 no ha llegado: el error con «Reintentar» o «Cargando…». */
export type CargaDelContexto = { problema: Problema | null; alReintentar: () => void };

/**
 * Los campos, dentro de la caja: `arriba` (el tipo, en el registro), el monto, la categoría, las cuentas, la fecha y la nota.
 * `cambiar` aplica un cambio de la persona y olvida el rechazo del servidor sobre esos campos.
 */
export function CamposMovimiento({
  estado,
  ctx,
  carga,
  errores,
  cambiar,
  bloqueado,
  autoFocusMonto,
  arriba,
  abajo,
}: {
  estado: Estado;
  ctx: Contexto | undefined;
  carga: CargaDelContexto;
  errores: Errores;
  cambiar: (hacer: (e: Estado) => Estado, ...campos: CampoRechazado[]) => void;
  bloqueado: boolean;
  autoFocusMonto: boolean;
  arriba?: React.ReactNode;
  abajo?: React.ReactNode;
}) {
  const transferir = estado.tipo === "transferir";
  return (
    <fieldset
      disabled={bloqueado}
      className="mt-4 min-w-0 rounded-[var(--radius)] border border-border bg-card p-4 text-card-foreground"
    >
      {arriba}
      <CampoCuenta
        etiqueta="Monto"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0"
        // Solo al abrir: tras un rechazo, el foco taparía con el teclado el campo por corregir.
        autoFocus={autoFocusMonto}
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
              alElegir={(id) => cambiar((s) => ({ ...s, hacia: id }), "toAccountId", "occurredOn")}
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
      ) : carga.problema ? (
        <>
          <Aviso tipo="error">{textoDeProblema(carga.problema)}</Aviso>
          <Button variant="outline" className="mt-4 w-full" onClick={carga.alReintentar}>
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
      {abajo}
    </fieldset>
  );
}
