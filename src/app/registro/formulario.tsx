"use client";

import Link from "next/link";
import { useState } from "react";
import { intentar, textoDeProblema } from "../_cliente/api";
import { Aviso, Boton, Campo } from "../_cliente/campos";
import { useTokenPendiente } from "../_invitacion/token";

// Solo el correo: el nombre y la contraseña los elige quien abre el enlace que llega a ese correo (/confirmar).
export function FormularioRegistro() {
  const { token } = useTokenPendiente();
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviado, setEnviado] = useState(false);
  const [correo, setCorreo] = useState("");

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCargando(true);
    const r = await intentar("E-02", {
      body: token === null ? { email: correo } : { email: correo, invitationToken: token },
    });
    setCargando(false);
    if (r.ok) return setEnviado(true);
    setError(textoDeProblema(r.problema));
  }

  if (enviado) {
    return (
      <section>
        <h1 className="font-display text-2xl tracking-[-0.02em] text-foreground">
          Revisa tu correo
        </h1>
        <Aviso tipo="info">
          {token === null
            ? "Si el correo puede registrarse, te enviamos un enlace para terminar de crear tu cuenta. Si no lo ves en un par de minutos, revisa spam."
            : "Termina tu cuenta desde el correo y vuelve a abrir el enlace de invitación. Si el correo no llega, puede que el enlace haya vencido: pide uno nuevo."}
        </Aviso>
        <p className="mt-6 text-sm">
          <Link className="underline" href="/entrar">
            Ir a entrar
          </Link>
        </p>
      </section>
    );
  }

  return (
    <section>
      <h1 className="font-display text-2xl tracking-[-0.02em] text-foreground">Crear cuenta</h1>
      <p className="mt-2 text-sm">
        {token === null
          ? "Moneo está en acceso cerrado: solo pueden registrarse correos autorizados. Te enviamos un enlace para elegir tu nombre y tu contraseña."
          : "Tienes una invitación pendiente. Te enviamos un enlace para elegir tu nombre y tu contraseña."}
      </p>
      <form onSubmit={enviar} noValidate>
        <Campo
          etiqueta="Correo"
          type="email"
          autoComplete="email"
          required
          value={correo}
          onChange={(e) => setCorreo(e.target.value)}
        />
        {error ? <Aviso tipo="error">{error}</Aviso> : null}
        <Boton type="submit" cargando={cargando}>
          Enviar enlace
        </Boton>
      </form>
      <p className="mt-6 text-sm">
        <Link className="underline" href="/entrar">
          Ya tengo cuenta
        </Link>
      </p>
    </section>
  );
}
