"use client";

// La hoja de una categoría del Plan (F6-04a, c20 a c26): Drawer en móvil y Dialog en escritorio (DS-7). Solo lectura.
import { Dialog } from "@base-ui/react/dialog";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import type { SalidaPlan } from "@/contracts/plan";
import { mostrarMonto } from "../../../_cliente/dinero";
import { Button, variantesBoton } from "../../../_ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "../../../_ui/drawer";
import { cn } from "../../../_ui/utils";
import { ETIQUETA_GRUPO } from "../categorias/_categorias/etiquetas";
import { BarraDeGasto, EstadoDeCategoria } from "./fila";
import {
  barraDe,
  buscarCategoria,
  enlaceRegistrarGasto,
  enlaceVerMovimientos,
  puedeRegistrar,
} from "./plan";

const ESCRITORIO = "(min-width: 1024px)";
function suscribir(avisar: () => void) {
  const consulta = window.matchMedia(ESCRITORIO);
  consulta.addEventListener("change", avisar);
  return () => consulta.removeEventListener("change", avisar);
}
const useEscritorio = () =>
  useSyncExternalStore(
    suscribir,
    () => window.matchMedia(ESCRITORIO).matches,
    () => false,
  );

type Elegida = NonNullable<ReturnType<typeof buscarCategoria>>;

export function HojaCategoria({
  plan,
  elegida,
  alCerrar,
}: {
  plan: SalidaPlan;
  elegida: Elegida | null;
  alCerrar: () => void;
}) {
  const escritorio = useEscritorio();
  // Mientras se cierra sigue enseñando la que estaba: sin esto se vaciaría a media animación.
  const [ultima, setUltima] = useState(elegida);
  if (elegida && elegida.categoria !== ultima?.categoria) setUltima(elegida);
  const abierta = elegida !== null;
  const cambiar = (abre: boolean) => {
    if (!abre) alCerrar();
  };
  const vista = elegida ?? ultima;
  if (!vista) return null;
  const { categoria, group } = vista;

  if (escritorio) {
    return (
      <Dialog.Root open={abierta} onOpenChange={cambiar}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-foreground/40" />
          <Dialog.Popup
            data-testid="hoja-categoria"
            data-slot="dialog-popup"
            className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-4rem)] w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius)] border border-border bg-popover p-4 text-popover-foreground"
          >
            <Dialog.Title className="font-display text-xl break-words">
              {categoria.name}
            </Dialog.Title>
            <Dialog.Description className="text-muted-foreground">
              {ETIQUETA_GRUPO[group]}
            </Dialog.Description>
            <Cuerpo plan={plan} elegida={vista} alCerrar={alCerrar} />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }
  return (
    <Drawer open={abierta} onOpenChange={cambiar}>
      <DrawerContent data-testid="hoja-categoria">
        <DrawerHeader>
          <DrawerTitle className="break-words">{categoria.name}</DrawerTitle>
          <DrawerDescription>{ETIQUETA_GRUPO[group]}</DrawerDescription>
        </DrawerHeader>
        <div className="overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Cuerpo plan={plan} elegida={vista} alCerrar={alCerrar} />
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function Cuerpo({
  plan,
  elegida: { categoria },
  alCerrar,
}: {
  plan: SalidaPlan;
  elegida: Elegida;
  alCerrar: () => void;
}) {
  const barra = barraDe(categoria);
  const enlace = (href: string, nombre: string, variant: "default" | "outline") => (
    <Link href={href} className={cn(variantesBoton({ variant }), "w-full")}>
      {nombre}
    </Link>
  );
  return (
    <>
      <dl className="mt-3 space-y-1">
        {(
          [
            ["Asignado", categoria.allocated],
            ["Gastado", categoria.spent],
            ["Disponible", categoria.available],
          ] as const
        ).map(([nombre, monto]) => (
          <div key={nombre} className="flex justify-between gap-3">
            <dt>{nombre}</dt>
            <dd className="amount font-semibold">{mostrarMonto(monto)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3">
        <EstadoDeCategoria categoria={categoria} />
      </p>
      {barra ? <BarraDeGasto barra={barra} /> : null}
      <div className="mt-4 flex flex-col gap-2">
        {puedeRegistrar(plan, categoria)
          ? enlace(enlaceRegistrarGasto(categoria.id), "Registrar gasto", "default")
          : null}
        {enlace(enlaceVerMovimientos(plan.period, categoria.id), "Ver movimientos", "outline")}
        {enlace(`/plan/categorias/${categoria.id}`, "Editar categoría", "outline")}
        <Button variant="outline" className="w-full" onClick={alCerrar}>
          Cerrar
        </Button>
      </div>
    </>
  );
}
