"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import type { SalidaCuenta } from "@/contracts/accounts";
import { textoDeProblema } from "../../../../_cliente/api";
import { Aviso } from "../../../../_cliente/campos";
import { mostrarMonto } from "../../../../_cliente/dinero";
import { mostrarFecha } from "../../../../_cliente/fechas";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../../../../_ui/alert-dialog";
import { Button } from "../../../../_ui/button";
import { Correo } from "../../../../_ui/correo";
import { CampoCuenta, ListaCuenta } from "../../_cuentas/controles";
import {
  problemaDe,
  useContextoEspacio,
  useCuenta,
  useEscribir,
  useRecargas,
} from "../../_cuentas/consultas";
import { decidirBorrar, decidirEditar } from "../../_cuentas/decision-editar";
import { ETIQUETA_TIPO, TIPOS_EN_ORDEN, etiquetaTitular } from "../../_cuentas/etiquetas";
import { NoExiste } from "../../_cuentas/no-existe";
import { textoEfectoBorrar } from "../../_cuentas/saldo";
import { TEXTO_NO_SE_PUEDE_CAMBIAR } from "../../_cuentas/textos";
import {
  cuerpoEditar,
  EsquemaEditar,
  type TipoDeCuenta,
  type ValoresEditar,
} from "../../_cuentas/validacion";

/** `/cuentas/[id]/editar` (E-21 y E-24): nombre y tipo; titular, apertura y saldo inicial se ven, no se editan (M-6). */
export function Editar() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { spaceId } = useContextoEspacio();
  const cuenta = useCuenta(spaceId, id);
  const problema = problemaDe(cuenta.error);
  const archivada = cuenta.data?.archived === true;

  // Editar solo existe para cuentas activas: una archivada se desarchiva primero, en el detalle.
  useEffect(() => {
    if (archivada) router.replace(`/cuentas/${id}`);
  }, [archivada, id, router]);

  if (problema?.code === "not_found") return <NoExiste />;
  if (!cuenta.data || spaceId === undefined || archivada) {
    return (
      <Marco id={id}>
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
      </Marco>
    );
  }
  return (
    <Marco id={id}>
      <Formulario cuenta={cuenta.data} spaceId={spaceId} />
    </Marco>
  );
}

function Marco({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <section>
      <Link
        href={`/cuentas/${id}`}
        className="inline-flex min-h-11 items-center text-base underline"
      >
        Volver a la cuenta
      </Link>
      <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">Editar cuenta</h1>
      {children}
    </section>
  );
}

function Fijo({ nombre, children }: { nombre: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <dt className="text-base font-medium text-foreground">{nombre}</dt>
      <dd className="break-words text-base text-foreground">{children}</dd>
      <dd className="text-sm text-muted-foreground">{TEXTO_NO_SE_PUEDE_CAMBIAR}</dd>
    </div>
  );
}

function Formulario({ cuenta, spaceId }: { cuenta: SalidaCuenta; spaceId: string }) {
  const router = useRouter();
  const escribir = useEscribir();
  const recargar = useRecargas(spaceId);
  const [aviso, setAviso] = useState<{ tipo: "error" | "info"; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [borrando, setBorrando] = useState(false);
  const [dialogo, setDialogo] = useState(false);
  const enCurso = useRef(false);

  // `values`: cuando la cuenta cambia en el servidor (409 y recarga), el formulario toma los datos nuevos.
  const form = useForm<ValoresEditar>({
    resolver: zodResolver(EsquemaEditar),
    values: { name: cuenta.name, type: cuenta.type },
  });
  const errores = form.formState.errors;

  async function guardar(valores: ValoresEditar) {
    if (enCurso.current) return;
    const cuerpo = cuerpoEditar(
      { name: valores.name, type: valores.type as TipoDeCuenta },
      { name: cuenta.name, type: cuenta.type, version: cuenta.version },
    );
    if (cuerpo === null) {
      setAviso({ tipo: "info", texto: "No hay cambios para guardar." });
      return;
    }
    enCurso.current = true;
    setOcupado(true);
    setAviso(null);
    const r = await escribir("E-21", {
      params: { spaceId, accountId: cuenta.id },
      body: cuerpo,
    });
    const d = decidirEditar(r.ok ? { ok: true } : r);
    if (d.tipo === "guardada") {
      if (r.ok) recargar.guardarCuenta(cuenta.id, r.datos);
      void recargar.lista();
      router.replace(`/cuentas/${cuenta.id}`);
      return;
    }
    if (d.tipo === "conflicto" || d.tipo === "dudosa") {
      setAviso({ tipo: "error", texto: d.texto });
      void recargar.cuenta(cuenta.id);
    } else if (d.tipo === "archivada" || d.tipo === "no_existe") {
      void recargar.cuenta(cuenta.id);
      void recargar.lista();
      router.replace(`/cuentas/${cuenta.id}`);
      return;
    } else {
      setAviso({ tipo: "error", texto: d.texto });
    }
    enCurso.current = false;
    setOcupado(false);
  }

  async function borrar() {
    if (enCurso.current) return;
    enCurso.current = true;
    setBorrando(true);
    setAviso(null);
    const r = await escribir("E-24", {
      params: { spaceId, accountId: cuenta.id },
      body: { version: cuenta.version },
    });
    const d = decidirBorrar(r.ok ? { ok: true } : r);
    if (d.tipo === "borrada") {
      recargar.olvidarCuenta(cuenta.id);
      void recargar.lista();
      router.replace("/cuentas");
      return;
    }
    setDialogo(false);
    setAviso({ tipo: "error", texto: d.texto });
    if (d.tipo === "conflicto" || d.tipo === "dudosa") {
      void recargar.cuenta(cuenta.id);
      void recargar.lista();
    }
    enCurso.current = false;
    setBorrando(false);
  }

  const efecto = textoEfectoBorrar(cuenta.openingBalance);
  return (
    <>
      <form
        noValidate
        onSubmit={(e) => {
          void form.handleSubmit(guardar)(e);
        }}
        className="mt-2 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground"
      >
        <CampoCuenta
          etiqueta="Nombre"
          autoComplete="off"
          error={errores.name?.message}
          {...form.register("name")}
        />
        <ListaCuenta etiqueta="Tipo" error={errores.type?.message} {...form.register("type")}>
          {TIPOS_EN_ORDEN.map((t) => (
            <option key={t} value={t}>
              {ETIQUETA_TIPO[t]}
            </option>
          ))}
        </ListaCuenta>
        <dl>
          <Fijo nombre="Titular">
            <Correo valor={etiquetaTitular(cuenta.holder)} />
          </Fijo>
          <Fijo nombre="Fecha de apertura">{mostrarFecha(cuenta.openedOn)}</Fijo>
          <Fijo nombre="Saldo inicial">{mostrarMonto(cuenta.openingBalance)}</Fijo>
        </dl>
        {aviso ? <Aviso tipo={aviso.tipo}>{aviso.texto}</Aviso> : null}
        <Button type="submit" className="mt-6 w-full" disabled={ocupado || borrando}>
          {ocupado ? "Un momento…" : "Guardar"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="mt-3 w-full"
          disabled={ocupado || borrando}
          onClick={() => setDialogo(true)}
        >
          Borrar cuenta
        </Button>
      </form>

      <AlertDialog open={dialogo} onOpenChange={(abierto) => !borrando && setDialogo(abierto)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Borrar «{cuenta.name}»?</AlertDialogTitle>
            <AlertDialogDescription render={<div className="grid gap-2" />}>
              {efecto ? <p>{efecto}</p> : null}
              <p>No se puede deshacer.</p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={borrando}>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={borrando} onClick={() => void borrar()}>
              Borrar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
