// F5-01a · La traducción de M-18 en el servicio (caso 4): sin base, con transacciones falsas.
import { describe, expect, it } from "vitest";
import type { Actor } from "../shared/auth/politica";
import { ErrorApi } from "../shared/http/errores";
import {
  crearEspacio,
  INDICE_UNA_MEMBRESIA,
  leerEspacio,
  type Transacciones,
} from "./spaces.service";

const ACTOR: Actor = {
  profileId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  spaceId: null,
  rol: null,
};

const fallaCon = (err: unknown): Transacciones => ({
  withNewSpace: () => Promise.reject(err),
  withSpaceRead: () => Promise.reject(err),
});

describe("crearEspacio", () => {
  it("M-18: la violación del índice de una membresía activa → 409 already_in_space", async () => {
    const err = {
      code: "P2002",
      meta: {
        driverAdapterError: {
          cause: { originalCode: "23505", constraint: { index: INDICE_UNA_MEMBRESIA } },
        },
      },
    };
    const r = await crearEspacio(ACTOR, { name: "Casa", seedCategories: [] }, fallaCon(err)).catch(
      (e: unknown) => e,
    );
    expect(r).toBeInstanceOf(ErrorApi);
    expect((r as ErrorApi).codigo).toBe("already_in_space");
  });

  it("cualquier otro error sigue siendo un 500 (no se traduce)", async () => {
    const otro = { code: "23505", constraint: "otro_indice" };
    await expect(
      crearEspacio(ACTOR, { name: "Casa", seedCategories: [] }, fallaCon(otro)),
    ).rejects.toBe(otro);
  });
});

describe("leerEspacio", () => {
  it("sin spaceId en el actor es un error de programación, no un 404", async () => {
    await expect(leerEspacio(ACTOR)).rejects.toThrow(/sin spaceId/);
  });

  it("capa 2: si el repositorio no encuentra el espacio → 404", async () => {
    const t: Transacciones = {
      withNewSpace: () => Promise.reject(new Error("no se usa")),
      withSpaceRead: () => Promise.resolve(null) as never,
    };
    const r = await leerEspacio(
      { ...ACTOR, spaceId: "11111111-1111-4111-8111-111111111111", rol: "owner" },
      t,
    ).catch((e: unknown) => e);
    expect((r as ErrorApi).codigo).toBe("not_found");
  });
});
