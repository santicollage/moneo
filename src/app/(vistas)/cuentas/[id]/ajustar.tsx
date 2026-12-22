"use client";

import { useEffect, useRef, useState } from "react";
import type { SalidaCuenta } from "@/contracts/accounts";
import { Aviso } from "../../../_cliente/campos";
import { mostrarMonto } from "../../../_cliente/dinero";
import { Button } from "../../../_ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "../../../_ui/drawer";
import { useInvalidarMovimientos } from "../../movimiento/_movimiento/consultas";
import { CampoCuenta, SelectorModo } from "../_cuentas/controles";
import { useEscribir, useRecargas } from "../_cuentas/consultas";
import { decidirAjuste } from "../_cuentas/decision-ajustar";
import {
  diferencia,
  mensajeSaldo,
  modoInicialAjuste,
  saldoConSigno,
  textoDiferencia,
  type Modo,
} from "../_cuentas/saldo";
import { TEXTO_TARJETA } from "../_cuentas/textos";

type Props = {
  abierta: boolean;
  cuenta: SalidaCuenta;
  spaceId: string;
  /** Pide cerrar la hoja (atrás, Esc, fuera o «Cancelar»). */
  alCerrar: () => void;
  /** E-25 respondió bien: cierra la hoja y dice el texto. */
  alAjustar: (texto: string) => void;
};

/** C4 · la hoja «Ajustar al banco» sobre el detalle (E-25). El contenido solo existe mientras está abierta. */
export function HojaAjuste({ abierta, alCerrar, ...resto }: Props) {
  // Con la petición en vuelo la hoja no se cierra: el resultado (o la duda) se tiene que ver aquí.
  const [enVuelo, setEnVuelo] = useState(false);
  return (
    <Drawer open={abierta} onOpenChange={(abre) => !abre && !enVuelo && alCerrar()}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Ajustar al banco</DrawerTitle>
          <DrawerDescription>
            Escribe el saldo que ves en tu banco. Moneo registra la diferencia como un ajuste.
          </DrawerDescription>
        </DrawerHeader>
        <Cuerpo alCerrar={alCerrar} alOcupar={setEnVuelo} {...resto} />
      </DrawerContent>
    </Drawer>
  );
}

function Cuerpo({
  cuenta,
  spaceId,
  alCerrar,
  alAjustar,
  alOcupar,
}: Omit<Props, "abierta"> & { alOcupar: (enVuelo: boolean) => void }) {
  const escribir = useEscribir();
  const recargar = useRecargas(spaceId);
  const invalidarMovimientos = useInvalidarMovimientos(spaceId);
  /** El saldo y los movimientos que lo explican cambian juntos (F6-03b, c38). */
  const recargarCuenta = () => {
    void recargar.cuenta(cuenta.id);
    void invalidarMovimientos();
  };
  const [texto, setTexto] = useState("");
  const [modo, setModo] = useState<Modo>(() => modoInicialAjuste(cuenta.balance, cuenta.type));
  const [errorCampo, setErrorCampo] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tipo: "error" | "info"; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enCurso = useRef(false);

  // Si la hoja se desmonta con la petición en vuelo, el bloqueo de cierre no se queda puesto.
  useEffect(() => () => alOcupar(false), [alOcupar]);

  const objetivo = saldoConSigno(texto, modo);
  const dif = objetivo.ok ? diferencia(objetivo.monto, cuenta.balance) : null;
  const errorDeFormato = texto.trim() !== "" && !objetivo.ok ? mensajeSaldo(objetivo.error) : null;
  const sePuede = objetivo.ok && dif !== "0.00" && !ocupado;

  async function enviar() {
    if (enCurso.current || !objetivo.ok) return;
    enCurso.current = true;
    setOcupado(true);
    alOcupar(true);
    setErrorCampo(null);
    setAviso(null);
    try {
      // `expectedBalance` es el saldo que esta hoja mostró, nunca el que la persona quiere.
      const r = await escribir("E-25", {
        params: { spaceId, accountId: cuenta.id },
        body: { targetBalance: objetivo.monto, expectedBalance: cuenta.balance },
      });
      const d = decidirAjuste(r.ok ? { ok: true, status: r.status, datos: r.datos } : r);
      if (d.tipo === "ajustado") {
        recargarCuenta();
        void recargar.lista();
        alAjustar(d.texto);
      } else if (d.tipo === "campo") {
        setErrorCampo(d.texto);
      } else if (d.tipo === "saldo_cambio") {
        // El saldo nuevo llega al recargar E-19; la hoja sigue abierta con lo escrito y no se reenvía.
        setAviso({ tipo: "error", texto: d.texto });
        recargarCuenta();
      } else if (d.tipo === "archivada" || d.tipo === "no_existe") {
        recargarCuenta();
        void recargar.lista();
        alCerrar();
      } else if (d.tipo === "dudosa") {
        setAviso({ tipo: "error", texto: d.texto });
        recargarCuenta();
      } else {
        setAviso({ tipo: "error", texto: d.texto });
      }
    } finally {
      enCurso.current = false;
      setOcupado(false);
      alOcupar(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void enviar();
      }}
      className="flex min-h-0 flex-col overflow-y-auto"
    >
      <div className="px-6 pb-2">
        <p className="mt-4 text-sm text-muted-foreground">Saldo en Moneo</p>
        <p data-testid="saldo-visto" className="font-display text-2xl text-foreground">
          {mostrarMonto(cuenta.balance)}
        </p>
        {cuenta.type === "credit_card" ? (
          <p className="mt-2 text-sm text-foreground">{TEXTO_TARJETA}</p>
        ) : null}
        <SelectorModo nombre="modo-ajuste" valor={modo} alCambiar={setModo} />
        <CampoCuenta
          etiqueta="Saldo en el banco"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          error={errorCampo ?? errorDeFormato ?? undefined}
        />
        {dif !== null ? (
          <p data-testid="texto-diferencia" className="mt-2 text-base text-foreground">
            {textoDiferencia(dif)}
          </p>
        ) : null}
        {aviso ? <Aviso tipo={aviso.tipo}>{aviso.texto}</Aviso> : null}
      </div>
      <DrawerFooter className="mt-4">
        <Button type="submit" disabled={!sePuede}>
          Ajustar
        </Button>
        <DrawerClose render={<Button variant="ghost" type="button" disabled={ocupado} />}>
          Cancelar
        </DrawerClose>
      </DrawerFooter>
    </form>
  );
}
