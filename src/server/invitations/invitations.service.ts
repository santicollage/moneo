/**
 * Servicio de invitaciones (F5-01b, UC-04, UC-05, S-6, RNF-SEG-05, EN-5, EN-6, EN-27).
 *
 * Recibe `actor` (nunca la petición ni la sesión). «Ahora» se toma del reloj de la app ANTES de
 * abrir la transacción (EN-6). Las escrituras van por `withSpaceLock` (E-14, E-15) o
 * `withInvitationLock` (E-17); E-13 y E-16 leen con `withSpaceRead`.
 *
 * Reglas que viven aquí:
 *   - Token de 32 bytes aleatorios, en base64url; en la base solo su SHA-256 (S-6). Sin pimienta:
 *     con 256 bits de azar no hay diccionario que probar. Vale 72 h exactas (RNF-SEG-05).
 *   - Tope de 2 miembros activos, comprobado bajo el bloqueo del espacio.
 *   - Orden de E-17: ya miembro (A3/A4) → en otro espacio (A5, NO consume el token) → espacio lleno
 *     (A2, SÍ invalida el token: la revocación se confirma y DESPUÉS se responde 409).
 *   - E-16 y E-17 cuentan cada intento contra el mismo límite por persona (F5-01-D5).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type {
  EntradaConToken,
  SalidaEstadoInvitacion,
  SalidaInvitacionCreada,
  SalidaVistaPrevia,
} from "@/contracts/invitations";
import type { Actor } from "../shared/auth/politica";
import { invitacionVigentePorToken } from "../shared/db/invitaciones";
import { withInvitationLock, withSpaceLock, withSpaceRead } from "../shared/db/locks";
import { esViolacionUnica } from "../shared/db/violaciones";
import { ErrorApi } from "../shared/http/errores";
import { exigirIntento } from "../shared/limite";
import { ahora as relojApp } from "../shared/reloj";
import { INDICE_UNA_MEMBRESIA } from "../spaces/spaces.service";
import * as repo from "./invitations.repo";

export const MAX_MIEMBROS = 2;
export const VIGENCIA_MS = 72 * 3_600_000;

export const hashToken = (token: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(createHash("sha256").update(token, "utf8").digest());

export type Dependencias = {
  ahora: () => Date;
  withSpaceLock: typeof withSpaceLock;
  withSpaceRead: typeof withSpaceRead;
  withInvitationLock: typeof withInvitationLock;
  buscarPorToken: typeof invitacionVigentePorToken;
  exigirIntento: typeof exigirIntento;
};
const porDefecto: Dependencias = {
  ahora: relojApp,
  withSpaceLock,
  withSpaceRead,
  withInvitationLock,
  buscarPorToken: (h, a) => invitacionVigentePorToken(h, a),
  exigirIntento: (ambito, clave) => exigirIntento(ambito, clave),
};

function espacioDe(actor: Actor): string {
  if (actor.spaceId === null) throw new Error("ruta de invitación sin spaceId: no es `owner`");
  return actor.spaceId;
}

/** E-13. */
export async function leerInvitacion(
  actor: Actor,
  d: Dependencias = porDefecto,
): Promise<SalidaEstadoInvitacion> {
  const ahora = d.ahora();
  const invitation = await d.withSpaceRead(espacioDe(actor), (tx, spaceId) =>
    repo.leerInvitacionVigente(tx, spaceId, ahora),
  );
  return { invitation };
}

/** E-14. El token sale solo en esta respuesta. */
export async function crearInvitacion(
  actor: Actor,
  d: Dependencias = porDefecto,
): Promise<SalidaInvitacionCreada> {
  const ahora = d.ahora();
  const token = randomBytes(32).toString("base64url");
  const id = randomUUID();
  const venceEn = new Date(ahora.getTime() + VIGENCIA_MS);
  await d.withSpaceLock(actor, espacioDe(actor), async (tx) => {
    const spaceId = espacioDe(actor);
    if ((await repo.contarMiembrosActivos(tx, spaceId)) >= MAX_MIEMBROS) {
      throw new ErrorApi("space_full");
    }
    await repo.revocarAbiertas(tx, spaceId, actor.profileId, ahora);
    await repo.insertarInvitacion(tx, spaceId, {
      id,
      tokenHash: hashToken(token),
      creadorId: actor.profileId,
      creadaEn: ahora,
      venceEn,
    });
  });
  return { id, token, expiresAt: venceEn.toISOString() };
}

/** E-15. Otro espacio, inexistente, ya usada o ya revocada → 404 (capa 2, caso 25). */
export async function revocarInvitacion(
  actor: Actor,
  invitationId: string,
  d: Dependencias = porDefecto,
): Promise<void> {
  const ahora = d.ahora();
  const hecho = await d.withSpaceLock(actor, espacioDe(actor), (tx) =>
    repo.revocarInvitacion(tx, espacioDe(actor), invitationId, actor.profileId, ahora),
  );
  if (!hecho) throw new ErrorApi("not_found");
}

/** E-16. */
export async function vistaPrevia(
  actor: Actor,
  entrada: EntradaConToken,
  d: Dependencias = porDefecto,
): Promise<SalidaVistaPrevia> {
  await d.exigirIntento("invite:accept", actor.profileId);
  const ahora = d.ahora();
  const encontrada = await d.buscarPorToken(hashToken(entrada.token), ahora);
  if (!encontrada) throw new ErrorApi("not_found");
  const vista = await d.withSpaceRead(encontrada.spaceId, async (tx, spaceId) => {
    if ((await repo.rolEnEsteEspacio(tx, spaceId, actor.profileId)) !== null) {
      throw new ErrorApi("already_member");
    }
    return repo.leerVistaPrevia(tx, spaceId, encontrada.invitationId, ahora);
  });
  if (!vista) throw new ErrorApi("not_found");
  return vista;
}

type ResultadoAceptar = { ok: true; spaceId: string } | { ok: false; codigo: "space_full" };

/** E-17. */
export async function aceptarInvitacion(
  actor: Actor,
  entrada: EntradaConToken,
  d: Dependencias = porDefecto,
): Promise<{ spaceId: string }> {
  await d.exigirIntento("invite:accept", actor.profileId);
  const ahora = d.ahora();
  let r: ResultadoAceptar;
  try {
    r = await d.withInvitationLock(
      hashToken(entrada.token),
      ahora,
      async (tx, { spaceId, invitationId }): Promise<ResultadoAceptar> => {
        if ((await repo.rolEnEsteEspacio(tx, spaceId, actor.profileId)) !== null) {
          throw new ErrorApi("already_member"); // A3/A4: nada se escribe
        }
        if (await repo.tieneOtroEspacio(tx, spaceId, actor.profileId)) {
          throw new ErrorApi("already_in_space"); // A5: el token sigue vigente
        }
        if ((await repo.contarMiembrosActivos(tx, spaceId)) >= MAX_MIEMBROS) {
          // A2: la invalidación SE CONFIRMA; por eso no se lanza aquí (un throw la desharía).
          await repo.revocarInvitacion(tx, spaceId, invitationId, actor.profileId, ahora);
          return { ok: false, codigo: "space_full" };
        }
        await repo.aceptarInvitacion(tx, spaceId, invitationId, actor.profileId, ahora);
        return { ok: true, spaceId };
      },
    );
  } catch (e) {
    // Carrera con E-11 que la política no ve: el índice de M-18 → 409, y el token no se consume.
    if (esViolacionUnica(e, INDICE_UNA_MEMBRESIA)) throw new ErrorApi("already_in_space");
    throw e;
  }
  if (!r.ok) throw new ErrorApi(r.codigo);
  return { spaceId: r.spaceId };
}
