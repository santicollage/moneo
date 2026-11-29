/**
 * Contratos de invitaciones (ADR-007, `12-diseno-api.md` §2.2, S-6, RNF-SEG-05, F5-01b).
 *
 * - El token viaja SOLO en el cuerpo de E-16 y E-17 (en la interfaz, en el fragmento `#t=…`,
 *   EN-3) y solo sale una vez: en la respuesta de E-14. E-13 nunca lo devuelve, ni su hash.
 * - Cualquier texto de 1 a 128 caracteres es un token «posible»: uno mal formado no es un 400 sino
 *   el mismo 404 que uno vencido o inventado (UC-05 A1). El tope solo acota la entrada.
 * - Las fechas van como ISO 8601 en UTC.
 */
import { z } from "zod";

export const TokenInvitacion = z.string().min(1).max(128);

export const EntradaToken = z.strictObject({ token: TokenInvitacion });
export type EntradaConToken = z.output<typeof EntradaToken>;

/** E-14 y E-15 no reciben nada: `{}` estricto (un campo desconocido → 400). */
export const CuerpoVacio = z.strictObject({});

export const InvitacionCreada = z.strictObject({
  id: z.uuid(),
  token: z.string(),
  expiresAt: z.iso.datetime(),
});
export type SalidaInvitacionCreada = z.output<typeof InvitacionCreada>;

export const EstadoInvitacion = z.strictObject({
  invitation: z
    .strictObject({ id: z.uuid(), createdAt: z.iso.datetime(), expiresAt: z.iso.datetime() })
    .nullable(),
});
export type SalidaEstadoInvitacion = z.output<typeof EstadoInvitacion>;

export const VistaPrevia = z.strictObject({
  spaceName: z.string(),
  invitedByName: z.string(),
  expiresAt: z.iso.datetime(),
});
export type SalidaVistaPrevia = z.output<typeof VistaPrevia>;

export const InvitacionAceptada = z.strictObject({ spaceId: z.uuid() });
