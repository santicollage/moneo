// F6-03a · casos 34, 43 y 46 (U): el texto de cada aviso.
import { describe, expect, it } from "vitest";
import type { SalidaMovimientoCreado } from "@/contracts/movements";
import { avisoAlSalir, avisoDuda, avisoGuardado } from "./aviso";

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const plano = (t: string) => t.replaceAll("\u00a0", " ");
type Kind = "expense" | "refund" | "income" | "transfer";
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

it("c43 el aviso de duda dice el monto", () => {
  expect(plano(avisoDuda("23500.00").texto)).toBe(
    "No sabemos si se guardó el movimiento de $ 23.500. Revisa el saldo de la cuenta antes de repetirlo.",
  );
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
