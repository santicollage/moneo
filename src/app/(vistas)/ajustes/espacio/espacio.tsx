"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  ErrorCliente,
  intentar,
  pedir,
  textoDeProblema,
  type Problema,
} from "../../../_cliente/api";
import { Aviso } from "../../../_cliente/campos";
import { mostrarFechaHora } from "../../../_cliente/fechas";
import { useMe } from "../../../_sesion/use-me";
import { Button } from "../../../_ui/button";
import { Correo } from "../../../_ui/correo";
import { Input } from "../../../_ui/input";
import { copiarEnlace, compartirEnlace } from "./compartir";
import { AVISO_ENLACE_NO_GUARDADO, ETIQUETA_ROL, textoEnlaceActivo } from "./textos";

const MIEMBROS_MAXIMOS = 2;
const TEXTO_SIN_RESPUESTA =
  "No sabemos si se creó. Si ya habías enviado otro, puede haber dejado de servir. Crea uno nuevo.";

const problemaDe = (e: unknown): Problema =>
  e instanceof ErrorCliente ? e.problema : { code: "internal", status: 0 };

type Enlace = { url: string; expiraEn: string };

/** `/ajustes/espacio`: miembros e invitación (E-12 a E-15). El rol sale de E-10; el colaborador nunca pide E-13. */
export function Espacio() {
  const cliente = useQueryClient();
  const { datos: me } = useMe();
  const membresia = me?.memberships[0];
  const spaceId = membresia?.spaceId;
  const esDueno = membresia?.role === "owner";

  const espacio = useQuery({
    queryKey: ["espacio", spaceId],
    enabled: spaceId !== undefined,
    queryFn: async () => (await pedir("E-12", { params: { spaceId: spaceId ?? "" } })).datos,
  });
  const vigente = useQuery({
    queryKey: ["invitacion-vigente", spaceId],
    enabled: spaceId !== undefined && esDueno,
    queryFn: async () => (await pedir("E-13", { params: { spaceId: spaceId ?? "" } })).datos,
  });

  const [enlace, setEnlace] = useState<Enlace | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState<"si" | "no" | null>(null);

  const recargarEspacio = () => cliente.invalidateQueries({ queryKey: ["espacio", spaceId] });
  const recargarVigente = () =>
    cliente.invalidateQueries({ queryKey: ["invitacion-vigente", spaceId] });

  async function crearEnlace() {
    if (ocupado || spaceId === undefined) return;
    setOcupado(true);
    setAviso(null);
    setCopiado(null);
    // El enlace anterior dejará de servir: no se sigue mostrando como si valiera.
    setEnlace(null);
    const r = await intentar("E-14", { params: { spaceId }, body: {} });
    if (r.ok) {
      setEnlace({
        url: `${window.location.origin}/invitacion#t=${r.datos.token}`,
        expiraEn: r.datos.expiresAt,
      });
      void recargarVigente();
    } else if (r.problema.code === "space_full") {
      setAviso(textoDeProblema(r.problema));
      void recargarEspacio();
      void recargarVigente();
    } else if (r.problema.code === "sin_respuesta") {
      // El token de esa respuesta se perdió y no se puede recuperar.
      setAviso(TEXTO_SIN_RESPUESTA);
      void recargarVigente();
    } else {
      setAviso(textoDeProblema(r.problema));
    }
    setOcupado(false);
  }

  async function anular(invitationId: string) {
    if (ocupado || spaceId === undefined) return;
    setOcupado(true);
    setAviso(null);
    const r = await intentar("E-15", { params: { spaceId, invitationId }, body: {} });
    // 404: ya no existía; se recarga el estado y no se muestra error (caso 16).
    if (r.ok || r.problema.code === "not_found") {
      setEnlace(null);
      void recargarVigente();
    } else {
      setAviso(textoDeProblema(r.problema));
    }
    setOcupado(false);
  }

  async function copiar(url: string) {
    setCopiado((await copiarEnlace(navigator.clipboard, url)) ? "si" : "no");
  }
  async function compartir(url: string) {
    const r = await compartirEnlace(navigator, url);
    if (r === "error") setAviso("No se pudo compartir. Copia el enlace.");
  }

  const completo = (espacio.data?.members.length ?? 0) >= MIEMBROS_MAXIMOS;
  const hayVigente = vigente.data?.invitation != null;
  const sePuedeCompartir =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  return (
    <section>
      <h1 className="font-display text-3xl tracking-[-0.02em] text-foreground">
        Espacio e invitación
      </h1>
      {espacio.isError ? (
        <>
          <Aviso tipo="error">{textoDeProblema(problemaDe(espacio.error))}</Aviso>
          <Button variant="outline" className="mt-4 w-full" onClick={() => void espacio.refetch()}>
            Reintentar
          </Button>
        </>
      ) : null}
      {!espacio.data && !espacio.isError ? <Aviso tipo="info">Cargando…</Aviso> : null}
      {espacio.data ? (
        <div className="mt-4 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
          <h2>{espacio.data.name}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {completo
              ? `Espacio completo (${espacio.data.members.length} de ${MIEMBROS_MAXIMOS})`
              : `${espacio.data.members.length} de ${MIEMBROS_MAXIMOS} miembros`}
          </p>
          <h3 className="mt-4">Miembros</h3>
          <ul className="mt-1 divide-y divide-border">
            {espacio.data.members.map((m) => (
              <li key={m.profileId} data-testid="miembro" className="py-2">
                <p data-testid="miembro-nombre" className="min-w-0 break-words text-base">
                  <Correo valor={m.displayName} />
                </p>
                <p data-testid="miembro-rol" className="text-sm text-muted-foreground">
                  {ETIQUETA_ROL[m.role]}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {aviso ? <Aviso tipo="error">{aviso}</Aviso> : null}

      {espacio.data && !esDueno ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Solo quien creó el espacio puede invitar.
        </p>
      ) : null}

      {espacio.data && esDueno && !completo ? (
        <div className="mt-4 rounded-[var(--radius)] border border-border bg-card p-6 text-card-foreground">
          <h2 className="font-display text-xl text-foreground">Invitar</h2>
          {enlace ? (
            <>
              <label className="mt-3 block text-base font-medium" htmlFor="enlace-invitacion">
                Enlace de invitación
              </label>
              <Input id="enlace-invitacion" className="mt-1" readOnly value={enlace.url} />
              <p className="mt-2 text-sm">Vence el {mostrarFechaHora(enlace.expiraEn)}.</p>
              <Aviso tipo="info">
                Guárdalo ahora: al salir de esta pantalla no podrás volver a verlo.
              </Aviso>
              <div className="mt-4 flex flex-col gap-3">
                {sePuedeCompartir ? (
                  <Button onClick={() => void compartir(enlace.url)}>Compartir</Button>
                ) : null}
                <Button
                  variant={sePuedeCompartir ? "outline" : "default"}
                  onClick={() => void copiar(enlace.url)}
                >
                  Copiar
                </Button>
              </div>
              {copiado === "si" ? <p className="mt-2 text-sm">Enlace copiado.</p> : null}
              {copiado === "no" ? (
                <p className="mt-2 text-sm">No se pudo copiar. Selecciona el enlace de arriba.</p>
              ) : null}
            </>
          ) : null}
          {!enlace && hayVigente && vigente.data?.invitation ? (
            <>
              <p className="mt-3 text-base">
                {textoEnlaceActivo(vigente.data.invitation.expiresAt)}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">{AVISO_ENLACE_NO_GUARDADO}</p>
            </>
          ) : null}
          {!enlace && !hayVigente ? (
            <Button className="mt-4 w-full" disabled={ocupado} onClick={() => void crearEnlace()}>
              Crear enlace
            </Button>
          ) : null}
          {hayVigente || enlace ? (
            <div className="mt-6 flex flex-col gap-3">
              <p className="text-sm text-muted-foreground">
                Si creas otro enlace, el anterior dejará de servir.
              </p>
              <Button variant="outline" disabled={ocupado} onClick={() => void crearEnlace()}>
                Crear otro enlace
              </Button>
              {vigente.data?.invitation ? (
                <Button
                  variant="outline"
                  disabled={ocupado}
                  onClick={() => void anular(vigente.data?.invitation?.id ?? "")}
                >
                  Anular
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
