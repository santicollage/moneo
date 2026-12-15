/**
 * Texto libre (F5-07d2, caso 16): una sola regla para todo nombre y toda nota que llega de una persona.
 * Sin caracteres de control (`\p{Cc}`: un `\u0000` pasaría Zod y Postgres lo rechazaría con un 500) y sin sustitutos
 * sueltos (`\p{Cs}`: un `\ud800` sin su pareja no es texto válido y la base guardaría «�»). Un emoji (una pareja de
 * sustitutos), una tilde y una ñ siguen valiendo: con la bandera `u` la pareja es un solo carácter.
 */
export const SIN_CONTROL = /^[^\p{Cc}\p{Cs}]*$/u;
