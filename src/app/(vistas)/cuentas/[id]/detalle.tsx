"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { textoDeProblema } from "../../../_cliente/api";
import { Aviso } from "../../../_cliente/campos";
import { mostrarMonto } from "../../../_cliente/dinero";
import { mostrarFecha } from "../../../_cliente/fechas";
import { Button, variantesBoton } from "../../../_ui/button";
import { Correo } from "../../../_ui/correo";
import { cn } from "../../../_ui/utils";
import { problemaDe, useContextoEspacio, useCuenta } from "../_cuentas/consultas";
import { ETIQUETA_TIPO, etiquetaTitular } from "../_cuentas/etiquetas";
import { NoExiste } from "../_cuentas/no-existe";
import { TEXTO_SOLO_SALDO_CERO } from "../_cuentas/textos";
import { useCambioArchivo } from "../_cuentas/use-cambio-archivo";
import { HojaAjuste } from "./ajustar";
import { UltimosMovimientos } from "./ultimos";

/** C2 · `/cuentas/[id]` (E-19): la cuenta y sus acciones. La hoja de ajuste (C4) vive en `?ajustar=1`. */
export function Detalle() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const ruta = usePathname();
  const hojaEnUrl = useSearchParams().get("ajustar") === "1";
  const { spaceId } = useContextoEspacio();
  const cuenta = useCuenta(spaceId, id);
  const cambio = useCambioArchivo(spaceId);
  const [mensaje, setMensaje] = useState<string | null>(null);
  // Abrir la hoja agrega una entrada al historial (el atrás la cierra); si la URL ya traía `?ajustar=1`, se reemplaza.
  const abiertaPorNosotros = useRef(false);

  useEffect(() => {
    if (!hojaEnUrl) abiertaPorNosotros.current = false;
  }, [hojaEnUrl]);

  function abrirHoja() {
    abiertaPorNosotros.current = true;
    setMensaje(null);
    router.push(`${ruta}?ajustar=1`, { scroll: false });
  }
  function cerrarHoja() {
    if (abiertaPorNosotros.current) {
      abiertaPorNosotros.current = false;
      router.back();
    } else {
      router.replace(ruta, { scroll: false });
    }
  }

  const problema = problemaDe(cuenta.error);
  if (cambio.noExiste || problema?.code === "not_found") return <NoExiste />;

  const c = cuenta.data;
  if (!c) {
    return (
      <section>
        <Enlace />
        {cuenta.isError ? (
          <>
            <Aviso tipo="error">
              {textoDeProblema(problema ?? { code: "internal", status: 0 })}
            </Aviso>
            <Button variant="outline" className="mt-4 w-full" onClick={() => void cuenta.refetch()}>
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

  const tieneSaldo = c.balance !== "0.00";
  return (
    <section>
      <Enlace />
      <h1 className="break-words font-display text-3xl tracking-[-0.02em] text-foreground">
        {c.name}
      </h1>
      {c.archived ? (
        <p className="mt-1 text-base font-semibold text-foreground">Archivada</p>
      ) : null}
      <div className="mt-4 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
        <p data-testid="subtitulo" className="break-words text-sm text-muted-foreground">
          <Correo valor={etiquetaTitular(c.holder)} /> · {ETIQUETA_TIPO[c.type]} · desde{" "}
          {mostrarFecha(c.openedOn)} con{" "}
          <span className="whitespace-nowrap">{mostrarMonto(c.openingBalance)}</span>
        </p>
        <p
          data-testid="saldo-cuenta"
          className="mt-2 whitespace-nowrap font-display text-2xl text-foreground sm:text-4xl"
        >
          {mostrarMonto(c.balance)}
        </p>
      </div>

      {mensaje ? <Aviso tipo="info">{mensaje}</Aviso> : null}
      {/* El motivo de «has_balance» ya sale debajo de «Archivar» en cuanto llega el saldo nuevo: no se repite. */}
      {cambio.aviso && (cambio.aviso !== TEXTO_SOLO_SALDO_CERO || c.balance === "0.00") ? (
        <Aviso tipo="error">{cambio.aviso}</Aviso>
      ) : null}

      <div className="mt-4 flex flex-col gap-3">
        {c.archived ? (
          <Button
            variant="outline"
            disabled={cambio.ocupado}
            onClick={() => void cambio.ejecutar(c, "desarchivar")}
          >
            Desarchivar
          </Button>
        ) : (
          <>
            <Button onClick={abrirHoja}>Ajustar al banco</Button>
            <Link
              href={`/movimiento/nuevo?tipo=gasto&cuenta=${c.id}`}
              className={cn(variantesBoton({ variant: "outline" }))}
            >
              + Gasto con esta cuenta
            </Link>
            <Link
              href={`/movimiento/nuevo?tipo=transferir&cuenta=${c.id}`}
              className={cn(variantesBoton({ variant: "outline" }))}
            >
              Transferir
            </Link>
            <Link
              href={`/cuentas/${c.id}/editar`}
              className={cn(variantesBoton({ variant: "outline" }))}
            >
              Editar
            </Link>
            <Button
              variant="outline"
              disabled={tieneSaldo || cambio.ocupado}
              aria-describedby={tieneSaldo ? "motivo-archivar" : undefined}
              onClick={() => void cambio.ejecutar(c, "archivar")}
            >
              Archivar
            </Button>
            {tieneSaldo ? (
              <p id="motivo-archivar" className="text-sm text-foreground">
                {TEXTO_SOLO_SALDO_CERO}
              </p>
            ) : null}
          </>
        )}
      </div>

      {spaceId !== undefined ? <UltimosMovimientos spaceId={spaceId} cuentaId={c.id} /> : null}

      {!c.archived && spaceId !== undefined ? (
        <HojaAjuste
          abierta={hojaEnUrl}
          cuenta={c}
          spaceId={spaceId}
          alCerrar={cerrarHoja}
          alAjustar={(texto) => {
            setMensaje(texto);
            cerrarHoja();
          }}
        />
      ) : null}
    </section>
  );
}

function Enlace() {
  return (
    <Link href="/cuentas" className="inline-flex min-h-11 items-center text-base underline">
      Todas las cuentas
    </Link>
  );
}
