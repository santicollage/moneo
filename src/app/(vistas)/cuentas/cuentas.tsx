"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { SalidaCuenta, SalidaListaCuentas } from "@/contracts/accounts";
import { textoDeProblema } from "../../_cliente/api";
import { Aviso } from "../../_cliente/campos";
import { mostrarMonto } from "../../_cliente/dinero";
import { Button, variantesBoton } from "../../_ui/button";
import { Correo } from "../../_ui/correo";
import { cn } from "../../_ui/utils";
import { problemaDe, useContextoEspacio, useLista } from "./_cuentas/consultas";
import { ETIQUETA_TIPO, etiquetaTitular } from "./_cuentas/etiquetas";
import { Secciones } from "./_cuentas/secciones";
import { useCambioArchivo } from "./_cuentas/use-cambio-archivo";

const TARJETA = "rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground";

/** Los miembros en el orden de E-18 y «Compartida» al final. Las tres filas salen siempre, aunque valgan $ 0 (c5). */
function titularesEnOrden(totales: SalidaListaCuentas["totals"]) {
  const miembros = totales.byHolder.filter((t) => t.holder.kind === "member");
  const compartidas = totales.byHolder.filter((t) => t.holder.kind === "shared");
  return [...miembros, ...compartidas];
}

function Esqueleto() {
  return (
    <div
      data-testid="esqueleto-cuentas"
      role="status"
      aria-label="Cargando cuentas"
      className="mt-4 animate-pulse space-y-3"
    >
      <div className="h-40 rounded-[var(--radius)] bg-muted" />
      <div className="h-16 rounded-[var(--radius)] bg-muted" />
      <div className="h-16 rounded-[var(--radius)] bg-muted" />
    </div>
  );
}

function DatosDeCuenta({ cuenta }: { cuenta: SalidaCuenta }) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <span data-testid="cuenta-nombre" className="block break-words text-base font-semibold">
          {cuenta.name}
        </span>
        <span
          data-testid="cuenta-titular"
          className="block break-words text-sm text-muted-foreground"
        >
          <Correo valor={etiquetaTitular(cuenta.holder)} /> · {ETIQUETA_TIPO[cuenta.type]}
        </span>
      </span>
      <span
        data-testid="cuenta-monto"
        className="shrink-0 whitespace-nowrap text-base font-semibold"
      >
        {mostrarMonto(cuenta.balance)}
      </span>
    </>
  );
}

const FILA =
  "flex min-h-14 w-full items-center justify-between gap-3 py-2 outline-none focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring";

/** C1 · `/cuentas` (E-18): saldo total y por titular, las cuentas activas y las archivadas plegadas. */
export function Cuentas() {
  const { spaceId } = useContextoEspacio();
  const lista = useLista(spaceId);
  const cambio = useCambioArchivo(spaceId);
  const [verArchivadas, setVerArchivadas] = useState(false);

  return (
    <section>
      <Secciones activa="/cuentas" />
      <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">Cuentas</h1>
      {lista.isPending ? <Esqueleto /> : null}
      {lista.isError && !lista.data ? (
        <>
          <Aviso tipo="error">No pudimos cargar las cuentas.</Aviso>
          <p className="mt-2 text-sm text-foreground">
            {textoDeProblema(problemaDe(lista.error) ?? { code: "internal", status: 0 })}
          </p>
          <Button variant="outline" className="mt-4 w-full" onClick={() => void lista.refetch()}>
            Reintentar
          </Button>
        </>
      ) : null}
      {lista.data ? (
        <Contenido
          datos={lista.data}
          verArchivadas={verArchivadas}
          alAlternar={() => setVerArchivadas((v) => !v)}
          cambio={cambio}
        />
      ) : null}
    </section>
  );
}

function Contenido({
  datos,
  verArchivadas,
  alAlternar,
  cambio,
}: {
  datos: SalidaListaCuentas;
  verArchivadas: boolean;
  alAlternar: () => void;
  cambio: ReturnType<typeof useCambioArchivo>;
}) {
  const activas = datos.accounts.filter((c) => !c.archived);
  const archivadas = datos.accounts.filter((c) => c.archived);
  const crear = (
    <Link href="/cuentas/nueva" className={cn(variantesBoton(), "mt-4 w-full")}>
      Crear cuenta
    </Link>
  );

  return (
    <>
      <div className={cn(TARJETA, "mt-4")}>
        <h2>Saldo total</h2>
        <p data-testid="saldo-total" className="font-display text-3xl text-foreground">
          {mostrarMonto(datos.totals.total)}
        </p>
        <ul aria-label="Saldo por titular" className="mt-3 divide-y divide-border">
          {titularesEnOrden(datos.totals).map((t) => (
            <li
              key={t.holder.kind === "member" ? t.holder.profileId : "shared"}
              data-testid="fila-titular"
              className="flex items-center justify-between gap-3 py-2 text-base"
            >
              <span className="min-w-0 flex-1 break-words">
                <Correo valor={etiquetaTitular(t.holder)} />
              </span>
              <span className="shrink-0 whitespace-nowrap">{mostrarMonto(t.balance)}</span>
            </li>
          ))}
        </ul>
      </div>

      {cambio.aviso ? <Aviso tipo="error">{cambio.aviso}</Aviso> : null}

      {datos.accounts.length === 0 ? (
        <div className={cn(TARJETA, "mt-4")}>
          <h2 className="font-display text-xl text-foreground">Aún no hay cuentas</h2>
          <p className="mt-2 text-base">
            Crea una por cada cuenta, billetera o tarjeta que usen para la plata de la casa.
          </p>
          {crear}
        </div>
      ) : (
        <>
          {activas.length > 0 ? (
            <div className={cn(TARJETA, "mt-4")}>
              <h2>Cuentas</h2>
              <ul className="mt-2 divide-y divide-border">
                {activas.map((c) => (
                  <li key={c.id}>
                    <Link href={`/cuentas/${c.id}`} data-testid="fila-cuenta" className={FILA}>
                      <DatosDeCuenta cuenta={c} />
                      <ChevronRight
                        aria-hidden="true"
                        className="size-5 shrink-0 text-muted-foreground"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {crear}
          {archivadas.length > 0 ? (
            <div className="mt-6">
              <h3>
                <Button
                  variant="ghost"
                  className="w-full justify-between"
                  aria-expanded={verArchivadas}
                  onClick={alAlternar}
                >
                  Archivadas ({archivadas.length})
                  <ChevronRight
                    aria-hidden="true"
                    className={cn(
                      "size-5 shrink-0 transition-transform",
                      verArchivadas && "rotate-90",
                    )}
                  />
                </Button>
              </h3>
              {verArchivadas ? (
                <ul
                  aria-label="Cuentas archivadas"
                  className={cn(TARJETA, "mt-2 divide-y divide-border py-2")}
                >
                  {archivadas.map((c) => (
                    <li key={c.id} data-testid="fila-archivada" className="py-2">
                      <Link href={`/cuentas/${c.id}`} className={FILA}>
                        <DatosDeCuenta cuenta={c} />
                      </Link>
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-1 w-full"
                        disabled={cambio.ocupado}
                        onClick={() => void cambio.ejecutar(c, "desarchivar")}
                      >
                        Desarchivar
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </>
  );
}
