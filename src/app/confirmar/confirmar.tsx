"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Contrasena, CONTRASENA_MIN_CARACTERES, NombreVisible } from "@/contracts/auth";
import { useAvisos } from "../_avisos/proveedor";
import { intentar, textoDeProblema } from "../_cliente/api";
import { vaciarAlEntrar } from "../_cliente/consultas";
import { Aviso, Boton, Campo } from "../_cliente/campos";
import { destinoTrasError } from "./resultado";

// El enlace del correo trae `#token_hash=...&type=email`. El fragmento no viaja al servidor ni a los
// logs; esta página lo lee UNA vez, lo borra de la barra y lo guarda SOLO en la memoria del componente
// (no en storage). No llama a la API hasta que la persona envía el formulario con su nombre y su
// contraseña (E-04): abrir la página no gasta el enlace.
export function Confirmar() {
  const router = useRouter();
  const cliente = useQueryClient();
  const { avisar } = useAvisos();
  const [tokenHash, setTokenHash] = useState<string | null | undefined>(undefined);
  const [nombre, setNombre] = useState("");
  const [clave, setClave] = useState("");
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enlaceMalo, setEnlaceMalo] = useState(false);

  // Strict Mode ejecuta el efecto dos veces: la segunda ya no vería el fragmento (se borró).
  const leido = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (leido.current === undefined) {
      const params = new URLSearchParams(window.location.hash.slice(1));
      const t = params.get("token_hash");
      window.history.replaceState(null, "", window.location.pathname);
      leido.current = t && params.get("type") === "email" ? t : null;
    }
    const valor = leido.current;
    void Promise.resolve().then(() => setTokenHash(valor));
  }, []);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!NombreVisible.safeParse(nombre).success) {
      return setError("Escribe cómo quieres que te llamemos (hasta 60 caracteres).");
    }
    if (!Contrasena.safeParse(clave).success) {
      return setError(
        `La contraseña necesita al menos ${CONTRASENA_MIN_CARACTERES} caracteres y no más de 72 bytes.`,
      );
    }
    setCargando(true);
    const r = await intentar("E-04", {
      body: { tokenHash: tokenHash as string, type: "email", displayName: nombre, password: clave },
    });
    if (r.ok) {
      setClave("");
      vaciarAlEntrar(cliente);
      avisar({ tipo: "entro" });
      router.replace("/empezar");
      return;
    }
    setCargando(false);
    // Si el enlace ya se gastó, el formulario no sirve: la persona ve las dos salidas (entrar o recuperar / pedir otro).
    if (destinoTrasError(r.problema) === "enlace_gastado") setEnlaceMalo(true);
    setError(textoDeProblema(r.problema));
  }

  const sinEnlace = tokenHash === null || enlaceMalo;
  return (
    <section>
      <h1 className="font-display text-2xl tracking-[-0.02em] text-foreground">
        Terminar de crear tu cuenta
      </h1>
      {tokenHash === undefined ? <Aviso tipo="info">Cargando…</Aviso> : null}
      {tokenHash === null ? (
        <Aviso tipo="error">
          El enlace está incompleto o ya se usó. Abre el que llegó a tu correo o pide uno nuevo.
        </Aviso>
      ) : null}
      {enlaceMalo && error ? <Aviso tipo="error">{error}</Aviso> : null}
      {sinEnlace ? (
        <div className="mt-6 text-sm">
          <p>
            Si ya creaste tu cuenta, entra o recupera tu contraseña:{" "}
            <Link className="underline" href="/entrar">
              Entrar
            </Link>
            {" · "}
            <Link className="underline" href="/recuperar">
              Recuperar mi contraseña
            </Link>
          </p>
          <p className="mt-3">
            Si no, pide otro enlace:{" "}
            <Link className="underline" href="/registro">
              Pedir otro enlace
            </Link>
          </p>
        </div>
      ) : null}
      {tokenHash && !enlaceMalo ? (
        <form onSubmit={enviar} noValidate>
          <Campo
            etiqueta="Nombre"
            autoComplete="name"
            maxLength={60}
            required
            value={nombre}
            onChange={(e) => setNombre(e.target.value)}
          />
          <Campo
            etiqueta="Contraseña"
            type="password"
            autoComplete="new-password"
            required
            ayuda={`Al menos ${CONTRASENA_MIN_CARACTERES} caracteres. Una frase larga es mejor que una palabra rara.`}
            value={clave}
            onChange={(e) => setClave(e.target.value)}
          />
          {error ? <Aviso tipo="error">{error}</Aviso> : null}
          <Boton type="submit" cargando={cargando}>
            Crear mi cuenta
          </Boton>
        </form>
      ) : null}
    </section>
  );
}
