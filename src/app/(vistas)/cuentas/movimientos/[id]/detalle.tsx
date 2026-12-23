"use client";

import { ArrowLeft, Ban, Lock } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { SalidaMovimiento } from "@/contracts/movements";
import { textoDeProblema } from "../../../../_cliente/api";
import { Aviso } from "../../../../_cliente/campos";
import { mostrarFecha } from "../../../../_cliente/fechas";
import { useVolver } from "../../../../_marco/volver";
import { Alert } from "../../../../_ui/alert";
import { Button, variantesBoton } from "../../../../_ui/button";
import { Correo } from "../../../../_ui/correo";
import { cn } from "../../../../_ui/utils";
import { useMovimiento } from "../../../movimiento/_movimiento/consultas";
import { textoSoloLectura } from "../../../movimiento/_movimiento/anular";
import { sePuedeEditar } from "../../../movimiento/_movimiento/editar";
import { problemaDe, useContextoEspacio } from "../../_cuentas/consultas";
import {
  categoriaDe,
  destinoDe,
  montoConSigno,
  origenDe,
  tituloDeTipo,
} from "../_movimientos/fila";
import { RUTA_LISTA } from "../_movimientos/filtros";
import { TEXTO_ANULADO, TEXTO_NO_EXISTE } from "../_movimientos/textos";
import { AnularMovimiento } from "./anular";

const H1 = "font-display text-3xl tracking-[-0.02em] text-foreground";

/** `/cuentas/movimientos/[id]` (E-27): un movimiento, con «Editar» y «Anular movimiento» si se puede. */
export function DetalleMovimiento() {
  const { id } = useParams<{ id: string }>();
  const { spaceId, perfilId } = useContextoEspacio();
  const volver = useVolver(RUTA_LISTA);
  const movimiento = useMovimiento(spaceId, id);
  const problema = problemaDe(movimiento.error);
  // El 404 gana a lo que haya en memoria: ya no existe. Otro fallo no lo tapa (c43).
  if (problema?.code === "not_found") return <NoExiste />;

  const m = movimiento.data;
  return (
    <section>
      <Button variant="ghost" size="sm" className="-ml-4" onClick={volver}>
        <ArrowLeft aria-hidden="true" className="size-5" />
        Volver
      </Button>
      {m && spaceId !== undefined && perfilId !== undefined ? (
        <Datos movimiento={m} spaceId={spaceId} perfilId={perfilId} />
      ) : movimiento.isError ? (
        <>
          <Aviso tipo="error">{textoDeProblema(problema ?? { code: "internal", status: 0 })}</Aviso>
          <Button
            variant="outline"
            className="mt-4 w-full"
            onClick={() => void movimiento.refetch()}
          >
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

function Datos({
  movimiento: m,
  spaceId,
  perfilId,
}: {
  movimiento: SalidaMovimiento;
  spaceId: string;
  perfilId: string;
}) {
  const destino = destinoDe(m);
  const campos: [string, string | null][] = [
    ["Categoría", categoriaDe(m)],
    [destino === null ? "Cuenta" : "Desde", origenDe(m)],
    ["Hacia", destino],
    ["Fecha", mostrarFecha(m.occurredOn)],
    ["Nota", m.note],
    ["Registrado por", m.createdBy.displayName],
  ];
  return (
    <>
      <h1 className={H1}>{tituloDeTipo(m)}</h1>
      {m.voided ? (
        <Alert role="status" className="mt-4 flex items-center gap-3">
          <Ban aria-hidden="true" className="size-6 shrink-0" />
          <p className="min-w-0 flex-1">{TEXTO_ANULADO}</p>
        </Alert>
      ) : !m.editable ? (
        <SoloLectura movimiento={m} />
      ) : null}
      <div className="mt-4 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
        <p
          data-testid="monto-movimiento"
          className="whitespace-nowrap font-display text-2xl text-foreground sm:text-4xl"
        >
          {montoConSigno(m)}
        </p>
        <dl className="mt-4 divide-y divide-border">
          {campos.map(([etiqueta, valor]) =>
            valor === null ? null : (
              <div key={etiqueta} className="py-2">
                <dt className="text-sm text-muted-foreground">{etiqueta}</dt>
                <dd className="break-words text-base">
                  <Correo valor={valor} />
                </dd>
              </div>
            ),
          )}
        </dl>
      </div>
      {sePuedeEditar(m) ? (
        <Link
          href={`${RUTA_LISTA}/${m.id}/editar`}
          className={cn(variantesBoton({ variant: "outline" }), "mt-4 w-full")}
        >
          Editar
        </Link>
      ) : null}
      {m.editable && !m.voided ? (
        <AnularMovimiento key={m.id} movimiento={m} spaceId={spaceId} perfilId={perfilId} />
      ) : null}
    </>
  );
}

/** El motivo por el que no se puede cambiar, con su enlace (F6-03c, c2 y c3). */
function SoloLectura({ movimiento: m }: { movimiento: SalidaMovimiento }) {
  const { texto, enlace } = textoSoloLectura(m);
  return (
    <Alert role="status" variant="warning" className="mt-4 flex items-center gap-3">
      <Lock aria-hidden="true" className="size-6 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="break-words">
          <Correo valor={texto} />
        </p>
        {enlace ? (
          <Link
            href={enlace.href}
            className="inline-flex min-h-11 items-center font-semibold underline"
          >
            {enlace.texto}
          </Link>
        ) : null}
      </div>
    </Alert>
  );
}

/** No existe, es de otro espacio o el id está mal escrito: la API responde el mismo 404 en los tres casos (c43). */
export function NoExiste() {
  return (
    <section>
      <h1 className={H1}>Movimiento</h1>
      <div className="mt-4 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
        <p className="text-base">{TEXTO_NO_EXISTE}</p>
        <Link
          href={RUTA_LISTA}
          className={cn(variantesBoton({ variant: "outline" }), "mt-4 w-full")}
        >
          Ver movimientos
        </Link>
      </div>
    </section>
  );
}
