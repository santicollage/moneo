import { Fragment } from "react";

/** Los cortes posibles de un correo: justo después de `+`, `@` y `.`. Las partes juntas son el texto original. */
export function partesDeCorreo(valor: string): string[] {
  return valor.match(/[^+@.]*[+@.]|[^+@.]+/g) ?? [];
}

/**
 * Un correo (o un nombre que es un correo) que se puede partir en varias líneas sin cortar una palabra: deja un `<wbr>`
 * después de cada `+`, `@` y `.`. No agrega espacios ni caracteres: copiarlo da el mismo texto. Se usa en todo lugar donde
 * la interfaz muestra un correo (EN-38).
 */
export function Correo({ valor }: { valor: string }) {
  const partes = partesDeCorreo(valor);
  return (
    <>
      {partes.map((parte, i) => (
        // Las partes no cambian de lugar: el índice es una clave estable.
        <Fragment key={i}>
          {parte}
          {i < partes.length - 1 ? <wbr /> : null}
        </Fragment>
      ))}
    </>
  );
}
