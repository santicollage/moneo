// F5-07d2 (correcciones) · `llamar` expone solo los nombres de las reglas de un 400, nunca campos ni valores.
import { afterEach, describe, expect, it, vi } from "vitest";
import { llamar } from "./api";

function responde(estado: number, cuerpo: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(cuerpo), {
          status: estado,
          headers: { "content-type": "application/problem+json", "X-Request-Id": "r-1" },
        }),
      ),
    ),
  );
}
afterEach(() => vi.unstubAllGlobals());

describe("llamar · reglas de un 400", () => {
  it("devuelve los nombres de regla y nada más", async () => {
    responde(400, {
      code: "invalid_request",
      errors: [
        { field: "password", rule: "same_password" },
        { field: "displayName", rule: "too_long", valor: "secreto" },
      ],
    });
    const r = await llamar("/auth/confirm", "POST", {});
    expect(r).toEqual({
      ok: false,
      problema: {
        code: "invalid_request",
        status: 400,
        requestId: "r-1",
        rules: ["same_password", "too_long"],
      },
    });
    expect(JSON.stringify(r)).not.toContain("secreto");
  });

  it("descarta reglas con forma rara y no agrega `rules` si no queda ninguna", async () => {
    for (const errors of [
      [{ rule: "Con Espacios Y <b>" }, { rule: 3 }, "x"],
      [{ rule: "" }, { rule: "a".repeat(41) }],
      { rule: "same_password" },
      "same_password",
      null,
    ]) {
      responde(400, { code: "invalid_request", errors });
      const r = await llamar("/auth/confirm", "POST", {});
      expect(r.ok).toBe(false);
      expect(!r.ok && "rules" in r.problema).toBe(false);
    }
  });

  it("acepta una regla de justo 40 caracteres", async () => {
    responde(400, { code: "invalid_request", errors: [{ rule: "a".repeat(40) }] });
    const r = await llamar("/auth/confirm", "POST", {});
    expect(!r.ok && r.problema.rules).toEqual(["a".repeat(40)]);
  });

  it("sin `errors` (otros errores) no cambia nada", async () => {
    responde(500, { code: "internal" });
    const r = await llamar("/auth/confirm", "POST", {});
    expect(r).toEqual({ ok: false, problema: { code: "internal", status: 500, requestId: "r-1" } });
  });
});
