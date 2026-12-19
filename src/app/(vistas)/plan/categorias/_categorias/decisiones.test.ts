// F6-02c · tablas de comportamiento (U): una prueba por fila de Crear, Editar y Archivar/Desarchivar
import { describe, expect, it } from "vitest";
import type { Problema } from "../../../../_cliente/api";
import { textoDeProblema } from "../../../../_cliente/textos";
import { decidirArchivo, decidirArchivoSub } from "./decision-archivo";
import { decidirCrear } from "./decision-crear";
import { decidirEditar } from "./decision-editar";
import {
  TEXTO_ARCHIVAR_FUERA_DE_RANGO,
  TEXTO_CAMBIO_AJENO,
  TEXTO_CATEGORIA_ARCHIVADA,
  TEXTO_NO_EXISTE,
  TEXTO_NO_SABEMOS_SI_SE_CREO,
  TEXTO_NOMBRE_TOMADO,
  TEXTO_SOBREGIRO,
} from "./textos";

const fallo = (code: string, status = 409, extra: Partial<Problema> = {}) =>
  ({ ok: false, problema: { code, status, ...extra } }) as const;
const sinRespuesta = fallo("sin_respuesta", 0);
const ocupado = fallo("busy", 503, { escritura: true });
const ARCHIVADA = "11111111-1111-4111-8111-111111111111";

describe("Crear (E-33 y E-37)", () => {
  it("fila 1 · 201 → cerrar, invalidar E-32 y avisar (c11, c32)", () => {
    expect(decidirCrear({ ok: true }, "categoria")).toEqual({ tipo: "creada" });
    expect(decidirCrear({ ok: true }, "subcategoria")).toEqual({ tipo: "creada" });
  });
  it("fila 2 · name_taken sin archivedId → error junto al campo, con el texto de cada entidad (c13, c33)", () => {
    expect(decidirCrear(fallo("name_taken"), "categoria")).toEqual({
      tipo: "nombre_tomado",
      texto: "Ya existe una categoría con ese nombre.",
    });
    expect(decidirCrear(fallo("name_taken"), "subcategoria")).toEqual({
      tipo: "nombre_tomado",
      texto: TEXTO_NOMBRE_TOMADO.subcategoria,
    });
    expect(TEXTO_NOMBRE_TOMADO.subcategoria).toBe("Ya existe una subcategoría con ese nombre.");
  });
  it("fila 3 · name_taken con archivedId → ofrece desarchivar esa (c14, c33)", () => {
    for (const e of ["categoria", "subcategoria"] as const) {
      expect(decidirCrear(fallo("name_taken", 409, { archivedId: ARCHIVADA }), e)).toEqual({
        tipo: "existe_archivada",
        archivedId: ARCHIVADA,
      });
    }
  });
  it("fila 4 · resource_archived en E-37 → cerrar, recargar y solo lectura (c35)", () => {
    expect(decidirCrear(fallo("resource_archived"), "subcategoria")).toEqual({
      tipo: "solo_lectura",
    });
  });
  it("fila 4 · resource_archived en E-33 no existe: es «otro»", () => {
    const f = fallo("resource_archived");
    expect(decidirCrear(f, "categoria")).toEqual({
      tipo: "error",
      texto: textoDeProblema(f.problema),
    });
  });
  it("fila 5 · sin_respuesta o busy → no se reenvía; recarga y «No sabemos si se creó…» (c15, c36)", () => {
    for (const r of [sinRespuesta, ocupado]) {
      for (const e of ["categoria", "subcategoria"] as const) {
        expect(decidirCrear(r, e)).toEqual({ tipo: "dudosa", texto: TEXTO_NO_SABEMOS_SI_SE_CREO });
      }
    }
    expect(TEXTO_NO_SABEMOS_SI_SE_CREO).toBe(
      "No sabemos si se creó. Revisa la lista antes de crearla otra vez.",
    );
  });
  it("fila 6 · otro → la hoja conserva lo escrito y muestra textoDeProblema", () => {
    const f = fallo("forbidden", 403, { requestId: "r-9" });
    expect(decidirCrear(f, "categoria")).toEqual({
      tipo: "error",
      texto: textoDeProblema(f.problema),
    });
  });
  it("404 → la categoría ya no existe: recarga y el texto del c18", () => {
    expect(decidirCrear(fallo("not_found", 404), "subcategoria")).toEqual({
      tipo: "no_existe",
      texto: TEXTO_NO_EXISTE,
    });
  });
});

describe("Editar (E-34 y E-38)", () => {
  it("fila 2 · 200 → «Cambios guardados.» (c20)", () => {
    expect(decidirEditar({ ok: true }, "categoria")).toEqual({ tipo: "guardada" });
  });
  it("fila 3 · name_taken sin archivedId → error junto al campo (c21, c33)", () => {
    expect(decidirEditar(fallo("name_taken"), "categoria")).toEqual({
      tipo: "nombre_tomado",
      texto: TEXTO_NOMBRE_TOMADO.categoria,
    });
    expect(decidirEditar(fallo("name_taken"), "subcategoria")).toEqual({
      tipo: "nombre_tomado",
      texto: TEXTO_NOMBRE_TOMADO.subcategoria,
    });
  });
  it("fila 3 · name_taken con archivedId → dice cuál está archivada (c21)", () => {
    expect(decidirEditar(fallo("name_taken", 409, { archivedId: ARCHIVADA }), "categoria")).toEqual(
      {
        tipo: "existe_archivada",
        archivedId: ARCHIVADA,
      },
    );
  });
  it("fila 4 · version_conflict → recarga y el texto del c22", () => {
    for (const e of ["categoria", "subcategoria"] as const) {
      expect(decidirEditar(fallo("version_conflict"), e)).toEqual({
        tipo: "conflicto",
        texto: "Alguien cambió esta categoría. Revisa y vuelve a intentarlo.",
      });
    }
    expect(TEXTO_CAMBIO_AJENO).toBe("Alguien cambió esta categoría. Revisa y vuelve a intentarlo.");
  });
  it("fila 5 · resource_archived → recarga y solo lectura (c23, c35)", () => {
    expect(decidirEditar(fallo("resource_archived"), "categoria")).toEqual({
      tipo: "solo_lectura",
    });
    expect(decidirEditar(fallo("resource_archived"), "subcategoria")).toEqual({
      tipo: "solo_lectura",
    });
  });
  it("fila 6 · sin_respuesta o busy → recarga y el texto dudoso, sin reenviar (c24, c36)", () => {
    for (const r of [sinRespuesta, ocupado]) {
      expect(decidirEditar(r, "categoria")).toEqual({
        tipo: "dudosa",
        texto: textoDeProblema(r.problema),
      });
    }
    // el texto dudoso de una escritura no promete que se guardó ni que no
    expect(textoDeProblema(sinRespuesta.problema)).toBe(
      "No sabemos si se guardó. Revisa antes de repetir.",
    );
  });
  it("otro → error con textoDeProblema; 404 → «no existe»", () => {
    const f = fallo("forbidden", 403);
    expect(decidirEditar(f, "categoria")).toEqual({
      tipo: "error",
      texto: textoDeProblema(f.problema),
    });
    expect(decidirEditar(fallo("not_found", 404), "categoria")).toEqual({
      tipo: "no_existe",
      texto: TEXTO_NO_EXISTE,
    });
  });
});

describe("Archivar y desarchivar categoría (E-35, E-36)", () => {
  it("fila 1 · 200 de E-35 con monto → «$ X volvieron a Por asignar.» (c26)", () => {
    expect(decidirArchivo("archivar", { ok: true, returnedToUnassigned: "70000.00" })).toEqual({
      tipo: "archivada",
      texto: "$ 70.000 volvieron a Por asignar.",
    });
    expect(decidirArchivo("archivar", { ok: true, returnedToUnassigned: "1234.50" })).toEqual({
      tipo: "archivada",
      texto: "$ 1.234,50 volvieron a Por asignar.",
    });
  });
  it("fila 1 · 200 de E-35 con «0.00» → «Categoría archivada.» (c26)", () => {
    expect(decidirArchivo("archivar", { ok: true, returnedToUnassigned: "0.00" })).toEqual({
      tipo: "archivada",
      texto: TEXTO_CATEGORIA_ARCHIVADA,
    });
    expect(TEXTO_CATEGORIA_ARCHIVADA).toBe("Categoría archivada.");
  });
  it("fila 2 · negative_available → cierra el diálogo y dice el texto del c27 (no el global)", () => {
    const d = decidirArchivo("archivar", fallo("negative_available"));
    expect(d).toEqual({ tipo: "rechazada", texto: TEXTO_SOBREGIRO });
    expect(TEXTO_SOBREGIRO).toBe(
      "Tiene sobregiro: se gastó más de lo asignado. Cúbrelo en el Plan y vuelve a intentarlo.",
    );
    expect(textoDeProblema({ code: "negative_available", status: 409 })).not.toBe(TEXTO_SOBREGIRO);
  });
  it("fila 3 · amount_out_of_range → cierra el diálogo y dice el texto del c28", () => {
    expect(decidirArchivo("archivar", fallo("amount_out_of_range", 422))).toEqual({
      tipo: "rechazada",
      texto: TEXTO_ARCHIVAR_FUERA_DE_RANGO,
    });
    expect(TEXTO_ARCHIVAR_FUERA_DE_RANGO).toBe(
      "No se puede archivar por los movimientos de esta categoría. Revisa (corrige o anula) sus movimientos.",
    );
  });
  it("fila 4 · version_conflict → recarga y el texto del c22 (c29, c30)", () => {
    for (const a of ["archivar", "desarchivar"] as const) {
      expect(decidirArchivo(a, fallo("version_conflict"))).toEqual({
        tipo: "recargar",
        texto: TEXTO_CAMBIO_AJENO,
      });
    }
  });
  it("fila 5 · sin_respuesta o busy → recarga y texto dudoso, sin reenviar (c29)", () => {
    for (const r of [sinRespuesta, ocupado]) {
      expect(decidirArchivo("archivar", r)).toEqual({
        tipo: "recargar",
        texto: textoDeProblema(r.problema),
      });
    }
  });
  it("fila 6 · 200 de E-36 → la página vuelve a ser editable (c30)", () => {
    expect(decidirArchivo("desarchivar", { ok: true })).toEqual({ tipo: "desarchivada" });
  });
  it("negative_available y amount_out_of_range solo existen al archivar: al desarchivar son «otro»", () => {
    const f = fallo("negative_available");
    expect(decidirArchivo("desarchivar", f)).toEqual({
      tipo: "error",
      texto: textoDeProblema(f.problema),
    });
  });
  it("404 → recarga E-32 y «Esta categoría no existe.» (c18)", () => {
    expect(decidirArchivo("archivar", fallo("not_found", 404))).toEqual({
      tipo: "no_existe",
      texto: TEXTO_NO_EXISTE,
    });
  });
  it("otro → error con textoDeProblema", () => {
    const f = fallo("forbidden", 403);
    expect(decidirArchivo("archivar", f)).toEqual({
      tipo: "error",
      texto: textoDeProblema(f.problema),
    });
  });
});

describe("Archivar y desarchivar subcategoría (E-39, E-40)", () => {
  it("200 → actualizar E-32", () => {
    expect(decidirArchivoSub({ ok: true })).toEqual({ tipo: "actualizar" });
  });
  it("version_conflict → recarga y el texto del c22 (c34)", () => {
    expect(decidirArchivoSub(fallo("version_conflict"))).toEqual({
      tipo: "recargar",
      texto: TEXTO_CAMBIO_AJENO,
    });
  });
  it("resource_archived → cierra, recarga y solo lectura (c35)", () => {
    expect(decidirArchivoSub(fallo("resource_archived"))).toEqual({ tipo: "solo_lectura" });
  });
  it("sin_respuesta o busy → recarga y texto dudoso (c36)", () => {
    for (const r of [sinRespuesta, ocupado]) {
      expect(decidirArchivoSub(r)).toEqual({
        tipo: "recargar",
        texto: textoDeProblema(r.problema),
      });
    }
  });
  it("404 → no existe; otro → error", () => {
    expect(decidirArchivoSub(fallo("not_found", 404))).toEqual({
      tipo: "no_existe",
      texto: TEXTO_NO_EXISTE,
    });
    const f = fallo("forbidden", 403);
    expect(decidirArchivoSub(f)).toEqual({ tipo: "error", texto: textoDeProblema(f.problema) });
  });
});
