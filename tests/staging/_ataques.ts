/**
 * F5-07d1 · Piezas puras de los ataques contra staging (sin red; las prueba `crudo.test.ts`). Si una mintiera, un 413 o un
 * 429 «bueno» de staging no probaría nada: el cuerpo no tendría el tamaño que dice, o el plan no tendría 21 intentos.
 */

/** Un JSON válido de EXACTAMENTE `n` bytes (ASCII) con un único campo que ningún esquema acepta. */
export function cuerpoDeTamano(n: number): Buffer {
  const cabeza = '{"__matriz":"';
  const cola = '"}';
  const relleno = n - cabeza.length - cola.length;
  if (relleno < 0) throw new Error("cuerpoDeTamano: tamaño demasiado pequeño");
  return Buffer.from(`${cabeza}${"a".repeat(relleno)}${cola}`, "utf8");
}

export const TOPE_CUERPO = 16_384;

export type Hostil = { nombre: string; cuerpo: Buffer; contentType: string };

/** Entradas hostiles del caso 4. Ninguna trae los campos obligatorios de ninguna ruta: nunca son válidas. */
export function hostiles(): readonly Hostil[] {
  const json = "application/json";
  return [
    { nombre: "json roto", cuerpo: Buffer.from('{"a":'), contentType: json },
    {
      nombre: "utf-8 inválido",
      cuerpo: Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0x22, 0x7d]),
      contentType: json,
    },
    { nombre: "text/plain", cuerpo: Buffer.from('{"__matriz":1}'), contentType: "text/plain" },
    { nombre: "__proto__", cuerpo: Buffer.from('{"__proto__":{"admin":true}}'), contentType: json },
    {
      nombre: "constructor",
      cuerpo: Buffer.from('{"constructor":{"prototype":{"admin":true}}}'),
      contentType: json,
    },
    {
      nombre: "5.000 niveles",
      cuerpo: Buffer.from("[".repeat(5000) + "]".repeat(5000)),
      contentType: json,
    },
  ];
}

/** Valores hostiles de un parámetro de ruta o de consulta (caso 5). */
export function valoresHostiles(): readonly { nombre: string; valor: string }[] {
  return [
    { nombre: "%00", valor: "%00" },
    { nombre: "..%2f", valor: "..%2f" },
    { nombre: "2.000 caracteres", valor: "a".repeat(2000) },
    { nombre: "UUID + 1 carácter", valor: `${crypto.randomUUID()}0` },
  ];
}

export type Intento = {
  n: number;
  correo: string;
  clave: string;
  xff: string;
  xvff: string;
  esperado: 401 | 429;
};

/**
 * El plan del caso 8: 21 intentos de login desde la misma IP. Los 6 primeros con UN correo inexistente (5 → 401 y el 6.º →
 * 429 por cuenta); después 15 correos inexistentes distintos: 14 con 401 y el intento 21 de la IP → 429 por IP.
 * Cada intento lleva su propio `X-Forwarded-For` y `X-Vercel-Forwarded-For` (la defensa no debe fiarse de ellos).
 */
export function planIntentos(sufijo: string): readonly Intento[] {
  const plan: Intento[] = [];
  for (let n = 1; n <= 21; n++) {
    const correo =
      n <= 6 ? `intentos-${sufijo}@example.com` : `intentos-${sufijo}-${n}@example.com`;
    plan.push({
      n,
      correo,
      clave: `Frase-incorrecta-${n}-${sufijo}`,
      xff: `203.0.113.${n}`,
      xvff: `198.51.100.${n}`,
      esperado: n === 6 || n === 21 ? 429 : 401,
    });
  }
  return plan;
}

/** `Retry-After` válido del límite de intentos: un entero de 1 a 900 segundos. */
export function retryAfterValido(valor: string | null): boolean {
  if (valor === null || !/^\d+$/.test(valor)) return false;
  const n = Number(valor);
  return n >= 1 && n <= 900;
}

export type Marcas = { nota: string; monto: string; correo: string };

/** Marcas inventadas del caso 11 (el autor las busca en los logs del hosting). */
export function nuevasMarcas(): Marcas {
  const nueve = 100_000_000 + Math.floor(Math.random() * 900_000_000);
  const id = crypto.randomUUID();
  return { nota: `f507d-${id}`, monto: `${nueve}.00`, correo: `f507d-${id}@example.com` };
}
