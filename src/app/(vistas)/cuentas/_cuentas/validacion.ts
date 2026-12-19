// Validación del formulario de crear y cuerpos de E-20 y E-21 (F6-02b, c12, c13 y c30).
import { z } from "zod";
import { CrearCuenta, NombreCuenta, TipoCuenta } from "@/contracts/accounts";
import { mensajeSaldo, saldoConSigno, type Modo } from "./saldo";

export type TipoDeCuenta = z.infer<typeof TipoCuenta>;
export type ValoresCrear = {
  name: string;
  type: TipoDeCuenta;
  /** `"shared"` o el `profileId` del miembro. */
  holder: string;
  openedOn: string;
  /** Lo que escribió la persona, sin signo. */
  amount: string;
  mode: Modo;
};
export type CuerpoCrear = z.input<typeof CrearCuenta>;
export type CuerpoEditar = { name?: string; type?: TipoDeCuenta; version: number };

export const FECHA_MINIMA = "2000-01-01";

function mensajeNombre(texto: string): string {
  const t = texto.trim();
  if (t === "") return "Escribe un nombre para la cuenta.";
  if (t.length > 60) return "Usa 60 caracteres o menos.";
  return "El nombre tiene caracteres que no se pueden usar.";
}

/** El nombre se valida con `NombreCuenta` del contrato (se recorta antes de validar). */
const Nombre = z.string().transform((texto, ctx) => {
  const r = NombreCuenta.safeParse(texto);
  if (r.success) return r.data;
  ctx.addIssue({ code: "custom", message: mensajeNombre(texto) });
  return z.NEVER;
});

const fechaValida = z.iso.date();

/** Entre el 01/01/2000 y hoy (`hoy` en hora de Bogotá). */
const fecha = (hoy: string) =>
  z.string().superRefine((texto, ctx) => {
    if (!fechaValida.safeParse(texto).success) {
      ctx.addIssue({ code: "custom", message: "Escribe una fecha válida." });
    } else if (texto < FECHA_MINIMA) {
      ctx.addIssue({ code: "custom", message: "La fecha no puede ser antes del 01/01/2000." });
    } else if (texto > hoy) {
      ctx.addIssue({ code: "custom", message: "La fecha no puede ser después de hoy." });
    }
  });

export function esquemaCrear(hoy: string): z.ZodType<ValoresCrear, ValoresCrear> {
  return z
    .object({
      name: Nombre,
      type: TipoCuenta,
      holder: z.string().min(1, { error: "Elige quién tiene la cuenta." }),
      openedOn: fecha(hoy),
      amount: z.string(),
      mode: z.enum(["tengo", "debo"]),
    })
    .superRefine((v, ctx) => {
      const r = saldoConSigno(v.amount, v.mode);
      if (!r.ok) ctx.addIssue({ code: "custom", path: ["amount"], message: mensajeSaldo(r.error) });
    });
}

/** Editar (c29): nombre y tipo; el nombre con la misma regla que al crear. */
export const EsquemaEditar = z.object({ name: Nombre, type: TipoCuenta });
export type ValoresEditar = z.input<typeof EsquemaEditar>;

/** El cuerpo de E-20 a partir de valores ya validados. */
export function cuerpoCrear(v: ValoresCrear): CuerpoCrear {
  const saldo = saldoConSigno(v.amount, v.mode);
  if (!saldo.ok) throw new Error("saldo no válido");
  const cuerpo: CuerpoCrear = {
    name: v.name.trim(),
    type: v.type,
    holder: v.holder === "shared" ? { kind: "shared" } : { kind: "member", profileId: v.holder },
    openedOn: v.openedOn,
    openingBalance: saldo.monto,
  };
  if (!CrearCuenta.safeParse(cuerpo).success) throw new Error("cuerpo de cuenta no válido");
  return cuerpo;
}

/** El cuerpo de E-21: solo lo que cambió y la `version` vista (c30). Sin cambios, `null`: no se envía nada. */
export function cuerpoEditar(
  nuevo: { name: string; type: TipoDeCuenta },
  original: { name: string; type: TipoDeCuenta; version: number },
): CuerpoEditar | null {
  const name = nuevo.name.trim();
  const cuerpo: CuerpoEditar = { version: original.version };
  if (name !== original.name) cuerpo.name = name;
  if (nuevo.type !== original.type) cuerpo.type = nuevo.type;
  return cuerpo.name === undefined && cuerpo.type === undefined ? null : cuerpo;
}
