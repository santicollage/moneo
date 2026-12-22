"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { TEXTO_ENTRAR } from "../_avisos/estado";
import { useAvisos } from "../_avisos/proveedor";
import { intentar, textoDeProblema } from "../_cliente/api";
import { vaciarAlEntrar } from "../_cliente/consultas";
import { Aviso, Boton, Campo } from "../_cliente/campos";
import { useTokenPendiente } from "../_invitacion/token";

export function FormularioEntrar() {
  const router = useRouter();
  const cliente = useQueryClient();
  const { estado: avisos, avisar } = useAvisos();
  const { token } = useTokenPendiente();
  const hayPendiente = token !== null;
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [sinConfirmar, setSinConfirmar] = useState(false);
  const [correo, setCorreo] = useState("");
  const [clave, setClave] = useState("");

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setCargando(true);
    setError(null);
    setInfo(null);
    setSinConfirmar(false);
    const r = await intentar("E-05", { body: { email: correo, password: clave } });
    if (r.ok) {
      vaciarAlEntrar(cliente);
      avisar({ tipo: "entro" });
      // Todos entran por /plan: quien no tiene espacio pasa de ahí a /empezar por la guardia (y quien lo tiene no ve «Empezar»).
      // Con una invitación pendiente se vuelve a ella (caso 21); si no, por /plan (la guardia decide /empezar).
      router.replace(hayPendiente ? "/invitacion" : "/plan");
      return;
    }
    setCargando(false);
    if (r.problema.code === "email_not_confirmed") setSinConfirmar(true);
    setError(textoDeProblema(r.problema));
  }

  async function reenviar() {
    setCargando(true);
    const r = await intentar("E-03", { body: { email: correo } });
    setCargando(false);
    if (r.ok) {
      setError(null);
      setInfo("Si el correo está registrado, te enviamos un enlace nuevo. Puede tardar un minuto.");
    } else if (r.problema.code === "too_many_attempts") {
      setError("Espera un minuto antes de pedir otro correo.");
    } else {
      setError(textoDeProblema(r.problema));
    }
  }

  return (
    <section>
      <h1 className="font-display text-2xl tracking-[-0.02em] text-foreground">Entrar</h1>
      {/* Sin montos ni nombres: aquí todavía no se sabe quién está mirando (F6-03a, c47 a c49). */}
      {avisos.entrar ? <Aviso tipo="info">{TEXTO_ENTRAR[avisos.entrar]}</Aviso> : null}
      <form onSubmit={enviar} noValidate>
        <Campo
          etiqueta="Correo"
          type="email"
          autoComplete="email"
          required
          value={correo}
          onChange={(e) => setCorreo(e.target.value)}
        />
        <Campo
          etiqueta="Contraseña"
          type="password"
          autoComplete="current-password"
          required
          value={clave}
          onChange={(e) => setClave(e.target.value)}
        />
        {error ? <Aviso tipo="error">{error}</Aviso> : null}
        {info ? <Aviso tipo="info">{info}</Aviso> : null}
        <Boton type="submit" cargando={cargando}>
          Entrar
        </Boton>
      </form>
      {sinConfirmar ? (
        <button
          type="button"
          className="mt-3 min-h-11 underline"
          onClick={reenviar}
          disabled={cargando}
        >
          Reenviar el correo de confirmación
        </button>
      ) : null}
      <p className="mt-6 text-sm">
        ¿No terminaste de crear tu cuenta?{" "}
        <Link className="underline" href="/registro">
          Pide otro enlace
        </Link>
      </p>
      <p className="mt-3 text-sm">
        <Link className="underline" href="/recuperar">
          Olvidé mi contraseña
        </Link>
        {" · "}
        <Link className="underline" href="/registro">
          Crear cuenta
        </Link>
      </p>
    </section>
  );
}
