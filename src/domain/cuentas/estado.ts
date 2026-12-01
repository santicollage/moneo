/**
 * Transiciones de una cuenta en el dominio (F5-02, P-5 y P-13 restringida a cuentas).
 *
 * Es la misma composición de reglas que usa el servicio, sin base de datos: sirve para demostrar
 * que, tras cualquier secuencia de operaciones, una cuenta archivada vale 0 y que una operación
 * rechazada deja el estado EXACTAMENTE igual.
 */
import { decidirAjuste } from "./ajuste";
import { puedeArchivar, puedeBorrar, puedeDesarchivar, puedeEditar } from "./reglas";
import type { Titular } from "./saldo";

export type EstadoCuenta = {
  readonly archived: boolean;
  readonly deleted: boolean;
  readonly balanceCents: bigint;
  /** Cuántos movimientos (incluidos anulados y transferencias recibidas) la tocan. */
  readonly movimientos: number;
  readonly holder: Titular;
};

export type Operacion =
  | {
      readonly tipo: "ajustar";
      readonly objetivoCents: bigint;
      readonly esperadoCents: bigint;
      readonly maximoCents: bigint;
    }
  | { readonly tipo: "renombrar" }
  | { readonly tipo: "archivar" }
  | { readonly tipo: "desarchivar"; readonly miembrosActivos: ReadonlySet<string> }
  | { readonly tipo: "borrar" };

export type Resultado =
  | { readonly ok: true; readonly estado: EstadoCuenta }
  | { readonly ok: false; readonly motivo: string; readonly estado: EstadoCuenta };

export function aplicar(estado: EstadoCuenta, op: Operacion): Resultado {
  const rechaza = (motivo: string): Resultado => ({ ok: false, motivo, estado });
  if (estado.deleted) return rechaza("not_found"); // RN-23: una cuenta borrada ya no existe
  switch (op.tipo) {
    case "renombrar": {
      const m = puedeEditar(estado.archived);
      return m ? rechaza(m) : { ok: true, estado };
    }
    case "archivar": {
      if (estado.archived) return { ok: true, estado }; // idempotente: ya está archivada
      const m = puedeArchivar(estado.balanceCents);
      return m ? rechaza(m) : { ok: true, estado: { ...estado, archived: true } };
    }
    case "desarchivar": {
      if (!estado.archived) return { ok: true, estado }; // idempotente: ya está activa
      const m = puedeDesarchivar(estado.holder, op.miembrosActivos);
      return m ? rechaza(m) : { ok: true, estado: { ...estado, archived: false } };
    }
    case "borrar": {
      const m = puedeBorrar(estado.movimientos);
      return m ? rechaza(m) : { ok: true, estado: { ...estado, deleted: true } };
    }
    case "ajustar": {
      const d = decidirAjuste({
        archivada: estado.archived,
        saldoActualCents: estado.balanceCents,
        objetivoCents: op.objetivoCents,
        esperadoCents: op.esperadoCents,
        maximoCents: op.maximoCents,
      });
      if (d.tipo === "archivada") return rechaza("resource_archived");
      if (d.tipo === "conflicto") return rechaza("balance_changed");
      if (d.tipo === "fuera_de_rango") return rechaza("amount_out_of_range");
      if (d.tipo === "sin_cambio") return { ok: true, estado };
      return {
        ok: true,
        estado: {
          ...estado,
          balanceCents: estado.balanceCents + d.diferenciaCents,
          movimientos: estado.movimientos + 1,
        },
      };
    }
  }
}
