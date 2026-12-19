"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { Aviso } from "../../../_cliente/campos";
import { fechaDeHoy } from "../../../_cliente/fechas";
import { Button } from "../../../_ui/button";
import { CampoCuenta, ListaCuenta, SelectorModo } from "../_cuentas/controles";
import {
  problemaDe,
  useContextoEspacio,
  useEscribir,
  useMiembros,
  useRecargas,
} from "../_cuentas/consultas";
import { decidirCrear } from "../_cuentas/decision-crear";
import { ETIQUETA_TIPO, TIPOS_EN_ORDEN } from "../_cuentas/etiquetas";
import { modoAlCambiarTipo, saldoConSigno, textoEfectoSaldo } from "../_cuentas/saldo";
import { textoDeProblema } from "../../../_cliente/api";
import { TEXTO_NO_SON_CUENTAS, TEXTO_TITULAR_FIJO } from "../_cuentas/textos";
import { cuerpoCrear, esquemaCrear, type ValoresCrear } from "../_cuentas/validacion";

/** C3 · `/cuentas/nueva` (E-20): nombre, tipo, titular, fecha y saldo inicial con «Tengo / Debo». */
export function Nueva() {
  const { spaceId, perfilId } = useContextoEspacio();
  const miembros = useMiembros(spaceId);
  if (miembros.isError && !miembros.data) {
    return (
      <Marco>
        <Aviso tipo="error">
          {textoDeProblema(problemaDe(miembros.error) ?? { code: "internal", status: 0 })}
        </Aviso>
        <Button variant="outline" className="mt-4 w-full" onClick={() => void miembros.refetch()}>
          Reintentar
        </Button>
      </Marco>
    );
  }
  if (!miembros.data || spaceId === undefined || perfilId === undefined) {
    return (
      <Marco>
        <p role="status" className="mt-4 text-base text-foreground">
          Cargando…
        </p>
      </Marco>
    );
  }
  return (
    <Marco>
      <Formulario
        spaceId={spaceId}
        perfilId={perfilId}
        titulares={miembros.data.members.map((m) => ({
          profileId: m.profileId,
          nombre: m.displayName,
        }))}
      />
    </Marco>
  );
}

function Marco({ children }: { children: React.ReactNode }) {
  return (
    <section>
      <Link href="/cuentas" className="inline-flex min-h-11 items-center text-base underline">
        Todas las cuentas
      </Link>
      <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">Nueva cuenta</h1>
      {children}
    </section>
  );
}

function Formulario({
  spaceId,
  perfilId,
  titulares,
}: {
  spaceId: string;
  perfilId: string;
  titulares: { profileId: string; nombre: string }[];
}) {
  const router = useRouter();
  const escribir = useEscribir();
  const recargar = useRecargas(spaceId);
  const [hoy] = useState(fechaDeHoy);
  const esquema = useMemo(() => esquemaCrear(hoy), [hoy]);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enCurso = useRef(false);
  const modoTocado = useRef(false);

  const form = useForm<ValoresCrear>({
    resolver: zodResolver(esquema),
    defaultValues: {
      name: "",
      type: "savings",
      holder: perfilId,
      openedOn: hoy,
      amount: "",
      mode: "tengo",
    },
  });
  const { register, control, setValue, getValues, formState } = form;
  const [amount, mode] = useWatch({ control, name: ["amount", "mode"] });
  const errores = formState.errors;
  const tipo = register("type");

  // Si el titular elegido ya no está en el espacio (E-12 se recargó), se vuelve a la propia persona.
  useEffect(() => {
    const elegido = getValues("holder");
    if (elegido !== "shared" && !titulares.some((t) => t.profileId === elegido)) {
      setValue("holder", perfilId);
    }
  }, [titulares, perfilId, getValues, setValue]);

  const saldo = saldoConSigno(amount, mode);
  const efecto = saldo.ok ? textoEfectoSaldo(saldo.monto) : null;

  async function enviar(valores: ValoresCrear) {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    setAviso(null);
    const r = await escribir("E-20", { params: { spaceId }, body: cuerpoCrear(valores) });
    const d = decidirCrear(r.ok ? { ok: true } : r);
    if (d.tipo === "creada" && r.ok) {
      recargar.guardarCuenta(r.datos.id, r.datos);
      void recargar.lista();
      router.replace(`/cuentas/${r.datos.id}`);
      return; // sigue «ocupado» hasta que la pantalla cambie: ni un segundo toque ni un duplicado
    }
    if (d.tipo === "campo") form.setError("openedOn", { message: d.texto });
    else if (d.tipo === "titular_invalido") {
      form.setError("holder", { message: d.texto });
      void recargar.espacio();
    } else if (d.tipo === "dudosa") {
      setAviso(d.texto);
      void recargar.listaYa();
    } else if (d.tipo === "error") setAviso(d.texto);
    enCurso.current = false;
    setOcupado(false);
  }

  function alCambiarTipo(tipo: ValoresCrear["type"]) {
    setValue(
      "mode",
      modoAlCambiarTipo({ tipo, tocado: modoTocado.current, actual: getValues("mode") }),
    );
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        if (enCurso.current) {
          e.preventDefault();
          return;
        }
        void form.handleSubmit(enviar)(e);
      }}
      className="mt-2 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground"
    >
      <CampoCuenta
        etiqueta="Nombre"
        autoComplete="off"
        error={errores.name?.message}
        {...register("name")}
      />
      <ListaCuenta
        etiqueta="Tipo"
        error={errores.type?.message}
        {...tipo}
        onChange={(e) => {
          void tipo.onChange(e);
          alCambiarTipo(e.target.value as ValoresCrear["type"]);
        }}
      >
        {TIPOS_EN_ORDEN.map((t) => (
          <option key={t} value={t}>
            {ETIQUETA_TIPO[t]}
          </option>
        ))}
      </ListaCuenta>
      <ListaCuenta
        etiqueta="Titular"
        ayuda={TEXTO_TITULAR_FIJO}
        error={errores.holder?.message}
        {...register("holder")}
      >
        {titulares.map((t) => (
          <option key={t.profileId} value={t.profileId}>
            {t.nombre}
          </option>
        ))}
        <option value="shared">Compartida</option>
      </ListaCuenta>
      <CampoCuenta
        etiqueta="Fecha de apertura"
        type="date"
        min="2000-01-01"
        max={hoy}
        error={errores.openedOn?.message}
        {...register("openedOn")}
      />
      <Controller
        control={control}
        name="mode"
        render={({ field }) => (
          <SelectorModo
            nombre="modo-saldo"
            valor={field.value}
            alCambiar={(m) => {
              modoTocado.current = true;
              field.onChange(m);
            }}
          />
        )}
      />
      <CampoCuenta
        etiqueta="Saldo inicial"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0"
        error={errores.amount?.message}
        {...register("amount")}
      />
      {efecto ? <p className="mt-1 text-sm text-foreground">{efecto}</p> : null}

      <p className="mt-4 text-sm text-muted-foreground">{TEXTO_NO_SON_CUENTAS}</p>
      {aviso ? <Aviso tipo="error">{aviso}</Aviso> : null}
      <Button type="submit" className="mt-6 w-full" disabled={ocupado}>
        {ocupado ? "Un momento…" : "Crear cuenta"}
      </Button>
    </form>
  );
}
