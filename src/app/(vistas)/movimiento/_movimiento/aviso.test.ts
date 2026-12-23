// F6-03a · casos 34, 43 y 46 (U): el texto de cada aviso.
import { describe, expect, it } from "vitest";
import type { SalidaMovimientoCreado } from "@/contracts/movements";
import { TEXTO_ENTRAR } from "../../../_avisos/estado";
import {
  avisoAlSalir,
  avisoAnulado,
  avisoAnuladoSinDetalle,
  avisoAnuladoSinSaber,
  avisoDuda,
  avisoEditado,
  avisoEditadoSinDetalle,
  avisoEditadoSinSaber,
  avisoGuardado,
  avisoNoSeAnulo,
  avisoNoSeEdito,
  avisoYaNoEditable,
} from "./aviso";

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const plano = (t: string) => t.replaceAll("\u00a0", " ");
type Kind = "expense" | "refund" | "income" | "transfer" | "balance_adjustment";
function creado(kind: Kind, status?: string, available = "0.00"): SalidaMovimientoCreado {
  const conCategoria = kind === "expense" || kind === "refund";
  return {
    movement: {
      id: id(1),
      kind,
      amount: "300000.00",
      account: { id: id(2), name: "Nequi" },
      ...(conCategoria
        ? { category: { id: id(3), name: "Mercado", group: "needs" as const } }
        : {}),
      occurredOn: "2026-12-21",
      note: null,
      holder: { kind: "shared" },
      createdBy: { profileId: id(4), displayName: "Ana" },
      voided: false,
      editable: true,
      version: 1,
    },
    ...(status
      ? {
          categoryAfter: {
            categoryId: id(3),
            period: "2026-12",
            available,
            status: status as "normal",
          },
        }
      : {}),
  };
}

describe("c34 el aviso de guardado", () => {
  it.each([
    ["normal", "86500.00", "Guardado · Mercado: quedan $ 86.500"],
    ["threshold", "12000.00", "Guardado · Mercado: quedan $ 12.000, ya casi se acaba"],
    ["fully_spent", "0.00", "Guardado · Mercado: usado completo"],
    ["overspent", "-8000.00", "Guardado · Mercado en sobregiro: −$ 8.000"],
    ["no_funds", "0.00", "Guardado · Mercado: sin fondos este mes"],
  ])("c34 %s", (status, available, esperado) => {
    for (const kind of ["expense", "refund"] as const) {
      const a = avisoGuardado(creado(kind, status, available));
      expect(plano(a.texto)).toBe(esperado);
      expect(a.estado).toBe(status);
    }
  });
  it("c34 ingreso y transferencia", () => {
    expect(plano(avisoGuardado(creado("income")).texto)).toBe("Guardado · Ingreso de $ 300.000");
    expect(plano(avisoGuardado(creado("transfer")).texto)).toBe(
      "Guardado · Transferencia de $ 300.000",
    );
  });
  it("c34 sin `categoryAfter` (el contrato lo deja opcional) no se rompe", () => {
    expect(plano(avisoGuardado(creado("expense")).texto)).toBe("Guardado · Gasto de $ 300.000");
  });
});

describe("F6-03b c12 el aviso de duda", () => {
  it("c12 dice el monto y enlaza a Movimientos, sin la ruta en el texto", () => {
    const duda = avisoDuda("23500.00");
    expect(plano(duda.texto)).toBe(
      "No sabemos si se guardó el movimiento de $ 23.500. Búscalo en Movimientos antes de repetirlo.",
    );
    expect(duda.enlace).toEqual({ texto: "Ver movimientos", href: "/cuentas/movimientos" });
  });
  it("c12 los demás no llevan enlace", () => {
    const datos = creado("expense", "normal", "86500.00");
    const otros = [
      avisoGuardado(datos),
      avisoAlSalir({ tipo: "guardado" }, "23500.00", datos),
      avisoAlSalir({ tipo: "guardado_sin_detalle" }, "23500.00", null),
      avisoAlSalir({ tipo: "anulado" }, "23500.00", datos),
      avisoAlSalir({ tipo: "reusada", movementId: id(1) }, "23500.00", null),
      avisoAlSalir({ tipo: "error", texto: "x" }, "23500.00", null),
      avisoAlSalir({ tipo: "campo", campo: "accountId", texto: "x" }, "23500.00", null),
    ];
    for (const a of otros) {
      expect(a).not.toBeNull();
      expect(a?.enlace).toBeUndefined();
    }
  });
  it("c12 el texto de /entrar no cambia", () => {
    expect(TEXTO_ENTRAR).toEqual({
      no_guardado: "Tu sesión terminó. El movimiento no se guardó.",
      duda: "Tu sesión terminó y no sabemos si el movimiento se guardó. Revísalo al entrar.",
      cambio: "Tu sesión terminó. Revisa el movimiento: puede que el cambio no se haya guardado.",
    });
  });
});

describe("c43 lo que se dice si la persona ya salió cuando llega el resultado", () => {
  const datos = creado("expense", "normal", "86500.00");
  const texto = (...p: Parameters<typeof avisoAlSalir>) => plano(avisoAlSalir(...p)?.texto ?? "");
  it("c43 y c46 guardado: el aviso de siempre", () => {
    expect(texto({ tipo: "guardado" }, "23500.00", datos)).toBe(
      "Guardado · Mercado: quedan $ 86.500",
    );
    expect(texto({ tipo: "guardado_sin_detalle" }, "23500.00", null)).toBe(
      "Se guardó, pero Moneo se actualizó. Recarga la página.",
    );
    expect(texto({ tipo: "anulado" }, "23500.00", datos)).toBe(
      "Este movimiento ya se había guardado y después fue anulado.",
    );
    expect(texto({ tipo: "reusada", movementId: id(1) }, "23500.00", null)).toBe(
      "El primer intento sí se guardó.",
    );
  });
  it("c43 en duda no se cierra solo; «no se guardó» solo cuando se sabe", () => {
    const duda = avisoAlSalir({ tipo: "duda", texto: null }, "23500.00", null);
    expect(duda).toEqual(avisoDuda("23500.00"));
    expect(duda?.fijo).toBe(true);
    const rechazo = "El movimiento de $ 23.500 no se guardó.";
    expect(texto({ tipo: "error", texto: "x" }, "23500.00", null)).toBe(rechazo);
    expect(texto({ tipo: "campo", campo: "accountId", texto: "x" }, "23500.00", null)).toBe(
      rechazo,
    );
  });
  it("c47 sin sesión no hay aviso con montos", () => {
    expect(avisoAlSalir({ tipo: "sesion", duda: true }, "23500.00", null)).toBeNull();
  });
});

describe("F6-03c c8 el aviso de anulado", () => {
  it.each([
    ["normal", "86500.00", "Anulado · Mercado: quedan $ 86.500"],
    ["threshold", "12000.00", "Anulado · Mercado: quedan $ 12.000, ya casi se acaba"],
    ["fully_spent", "0.00", "Anulado · Mercado: usado completo"],
    ["overspent", "-8000.00", "Anulado · Mercado en sobregiro: −$ 8.000"],
    ["no_funds", "0.00", "Anulado · Mercado: sin fondos este mes"],
  ])(
    "c8 con `categoryAfter` (%s): los mismos detalles e iconos que al guardar",
    (status, available, esperado) => {
      for (const kind of ["expense", "refund"] as const) {
        const datos = creado(kind, status, available);
        const a = avisoAnulado(datos);
        expect(plano(a.texto)).toBe(esperado);
        expect(a.estado).toBe(status);
        expect(a.fijo).toBe(false);
        // El detalle es el mismo que el de guardar: solo cambia la palabra de adelante.
        expect(plano(avisoGuardado(datos).texto)).toBe(esperado.replace("Anulado", "Guardado"));
      }
    },
  );
  it.each([
    ["income", "Anulado · Ingreso de $ 300.000", "ingreso"],
    ["transfer", "Anulado · Transferencia de $ 300.000", "transferencia"],
    ["balance_adjustment", "Anulado · Ajuste de saldo de $ 300.000", "informacion"],
    ["expense", "Anulado · Gasto de $ 300.000", "gasto"],
    ["refund", "Anulado · Reembolso de $ 300.000", "gasto"],
  ] as const)("c8 sin `categoryAfter` (%s)", (kind, esperado, estado) => {
    const a = avisoAnulado(creado(kind));
    expect(plano(a.texto)).toBe(esperado);
    expect(a.estado).toBe(estado);
  });
  it("c8 anular un ajuste, un ingreso o una transferencia con `categoryAfter` ajeno no lo usa", () => {
    expect(plano(avisoAnulado(creado("income", "normal", "5.00")).texto)).toBe(
      "Anulado · Ingreso de $ 300.000",
    );
  });
});

describe("F6-03c c10 y c16 lo que queda al salir de la pantalla de anular", () => {
  it("c10 anulado sin detalle", () => {
    const a = avisoAnuladoSinDetalle();
    expect(a.texto).toBe("Se anuló, pero Moneo se actualizó. Recarga la página.");
    expect(a.estado).toBe("informacion");
  });
  it("c16 sin saber: fijo, con el monto y el enlace al detalle", () => {
    const a = avisoAnuladoSinSaber("45000.00", id(7));
    expect(plano(a.texto)).toBe("No sabemos si se anuló el movimiento de $ 45.000.");
    expect(a.fijo).toBe(true);
    expect(a.estado).toBe("duda");
    expect(a.enlace).toEqual({ texto: "Ver el movimiento", href: `/cuentas/movimientos/${id(7)}` });
  });
  it("c16 si no se anuló: se dice, sin enlace", () => {
    const a = avisoNoSeAnulo("45000.00");
    expect(plano(a.texto)).toBe("El movimiento de $ 45.000 no se anuló.");
    expect(a.enlace).toBeUndefined();
  });
});

describe("F6-03c c32 el aviso de «Cambios guardados»", () => {
  const ropa = {
    categoryId: id(5),
    period: "2026-12",
    available: "20000.00",
    status: "threshold" as const,
  };
  it("c32 con `categoryAfter`: el mismo detalle e icono que al guardar", () => {
    for (const [status, available] of [
      ["normal", "86500.00"],
      ["overspent", "-8000.00"],
      ["fully_spent", "0.00"],
    ] as const) {
      const datos = creado("expense", status, available);
      const a = avisoEditado(datos, "Mercado");
      expect(a.texto).toBe(avisoGuardado(datos).texto.replace("Guardado", "Cambios guardados"));
      expect(a.estado).toBe(status);
      expect(a.fijo).toBe(false);
    }
    expect(plano(avisoEditado(creado("expense", "normal", "86500.00"), "Mercado").texto)).toBe(
      "Cambios guardados · Mercado: quedan $ 86.500",
    );
  });
  it("c32 si cambió la categoría: primero la nueva, después la anterior, con el icono de la nueva", () => {
    const datos = {
      ...creado("expense", "normal", "86500.00"),
      previousCategoryAfter: { ...ropa, status: "normal" as const },
    };
    expect(plano(avisoEditado(datos, "Ropa").texto)).toBe(
      "Cambios guardados · Mercado: quedan $ 86.500 · Ropa: quedan $ 20.000",
    );
    const otro = avisoEditado({ ...datos, previousCategoryAfter: ropa }, "Ropa");
    expect(otro.estado).toBe("normal");
    expect(plano(otro.texto)).toContain(" · Ropa: quedan $ 20.000, ya casi se acaba");
  });
  it.each([
    ["income", "Cambios guardados · Ingreso de $ 300.000", "ingreso"],
    ["transfer", "Cambios guardados · Transferencia de $ 300.000", "transferencia"],
    ["expense", "Cambios guardados · Gasto de $ 300.000", "gasto"],
    ["refund", "Cambios guardados · Reembolso de $ 300.000", "gasto"],
  ] as const)("c32 sin `categoryAfter` (%s): el tipo y el monto", (kind, esperado, estado) => {
    const a = avisoEditado(creado(kind), undefined);
    expect(plano(a.texto)).toBe(esperado);
    expect(a.estado).toBe(estado);
  });
});

describe("F6-03c c34, c35 y c41 los demás avisos de editar", () => {
  it("c34 guardado sin detalle y c35 ya no se puede editar", () => {
    expect(avisoEditadoSinDetalle().texto).toBe(
      "Se guardó, pero Moneo se actualizó. Recarga la página.",
    );
    expect(avisoYaNoEditable().texto).toBe("Este movimiento ya no se puede editar.");
    expect(avisoYaNoEditable().estado).toBe("informacion");
  });
  it("c41 sin saber: fijo, con el monto y el enlace al detalle", () => {
    const a = avisoEditadoSinSaber("45000.00", id(7));
    expect(plano(a.texto)).toBe(
      "No sabemos si se guardaron los cambios del movimiento de $ 45.000.",
    );
    expect(a.fijo).toBe(true);
    expect(a.estado).toBe("duda");
    expect(a.enlace).toEqual({ texto: "Ver el movimiento", href: `/cuentas/movimientos/${id(7)}` });
  });
  it("c41 si no se guardó: se dice, sin enlace", () => {
    const a = avisoNoSeEdito("45000.00");
    expect(plano(a.texto)).toBe("Los cambios del movimiento de $ 45.000 no se guardaron.");
    expect(a.enlace).toBeUndefined();
  });
});
