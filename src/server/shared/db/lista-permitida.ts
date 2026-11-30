/**
 * Rama de invitación de E-02 (F5-01-D3, F5-01c-D1/D2): agrega el correo a la lista permitida del
 * registro si el token de invitación está vigente.
 *
 * Toda la regla vive en la función `signup_invite.allow_email` (SECURITY DEFINER): recibe el token
 * EN CLARO, calcula el SHA-256 adentro, valida con `now()` de la base y aplica el tope de 3 correos
 * por invitación. `moneo_app` no tiene permisos sobre `signup_gate`: solo puede ejecutar la función.
 * Devuelve si quedó permitido; E-02 NO lo revela (responde 202 igual en los dos casos).
 */
import { db } from "./client";
import type { PrismaClient } from "./generated/client";

export type ClienteListaPermitida = Pick<PrismaClient, "$queryRaw">;
/** Lo mínimo que necesita `liberarCorreos`: el cliente de una transacción o el del pool. */
export type ClienteSql = Pick<PrismaClient, "$queryRaw">;

export async function permitirPorInvitacion(
  token: string,
  correo: string,
  cliente: ClienteListaPermitida = db(),
): Promise<boolean> {
  const filas = await cliente.$queryRaw<{ ok: boolean }[]>`
    SELECT signup_invite.allow_email(${token}, ${correo}) AS ok`;
  return filas[0]?.ok === true;
}

/**
 * H8 / F5-01c-D4: al cerrarse una invitación (reemplazada, revocada o aceptada), sus correos salen de
 * la lista permitida. Se llama con el cliente de la MISMA transacción que la cierra y DESPUÉS del
 * UPDATE: la función solo borra filas de invitaciones que ya figuran cerradas. Los correos cargados a
 * mano nunca se tocan. Devuelve cuántos borró.
 */
export async function liberarCorreos(
  cliente: ClienteSql,
  invitationIds: readonly string[],
): Promise<number> {
  if (invitationIds.length === 0) return 0;
  const filas = await cliente.$queryRaw<{ n: number }[]>`
    SELECT signup_invite.release_emails(${[...invitationIds]}::uuid[]) AS n`;
  return Number(filas[0]?.n ?? 0);
}
