// F6-02b · tablas de comportamiento (U): una prueba por fila de Crear, Archivar/Desarchivar, Ajustar, Editar y Borrar
import { describe, expect, it } from "vitest";
import type { Problema } from "../../../_cliente/api";
import { textoDeProblema } from "../../../_cliente/textos";
import { decidirAjuste } from "./decision-ajustar";
import { decidirCambioArchivo } from "./decision-archivo";
import { decidirCrear } from "./decision-crear";
import { decidirBorrar, decidirEditar } from "./decision-editar";
import {
  TEXTO_AJUSTADO,
  TEXTO_CAMBIO_AJENO,
  TEXTO_CON_MOVIMIENTOS,
  TEXTO_NO_EXISTE,
  TEXTO_NO_SABEMOS_SI_SE_CREO,
  TEXTO_SALDO_CAMBIO,
  TEXTO_SOLO_SALDO_CERO,
  TEXTO_TITULAR_INACTIVO,
  TEXTO_TITULAR_YA_NO_ESTA,
  TEXTO_YA_COINCIDIA,
} from "./textos";

const fallo = (code: string, status = 409, extra: Partial<Problema> = {}) =>
  ({ ok: false, problema: { code, status, ...extra } }) as const;
const sinRespuesta = fallo("sin_respuesta", 0);
const ocupado = fallo("busy", 503, { escritura: true });

describe("Crear (E-20)", () => {
  it("fila 1 · 201 → cuenta creada (recargar la lista y entrar a la cuenta)", () => {
    expect(decidirCrear({ ok: true })).toEqual({ tipo: "creada" });
  });
  it("fila 2 · 422 date_out_of_range → error junto a la fecha (c20)", () => {
    const d = decidirCrear(fallo("date_out_of_range", 422));
    expect(d).toMatchObject({ tipo: "campo", campo: "openedOn" });
    expect(d.tipo === "campo" && d.texto).toMatch(/fecha/i);
  });
  it("fila 3 · 422 invalid_reference → recarga E-12 y el texto del c20 junto al titular", () => {
    expect(decidirCrear(fallo("invalid_reference", 422))).toEqual({
      tipo: "titular_invalido",
      texto: TEXTO_TITULAR_YA_NO_ESTA,
      recargar: ["espacio"],
    });
  });
  it("fila 4 · sin_respuesta → recarga E-18 y el texto del c21, sin reenviar", () => {
    expect(decidirCrear(sinRespuesta)).toEqual({
      tipo: "dudosa",
      texto: TEXTO_NO_SABEMOS_SI_SE_CREO,
      recargar: ["lista"],
    });
  });
  it("fila 4 · busy → lo mismo", () => {
    expect(decidirCrear(ocupado)).toEqual({
      tipo: "dudosa",
      texto: TEXTO_NO_SABEMOS_SI_SE_CREO,
      recargar: ["lista"],
    });
  });
  it("fila 5 · otro → el formulario con lo escrito y textoDeProblema", () => {
    const p = fallo("forbidden", 403).problema;
    expect(decidirCrear(fallo("forbidden", 403))).toEqual({
      tipo: "error",
      texto: textoDeProblema(p),
    });
  });
});

describe("Archivar y desarchivar (E-22, E-23)", () => {
  it("fila 1 · 200 → actualizar E-19 y E-18 con la respuesta", () => {
    expect(decidirCambioArchivo({ ok: true })).toEqual({ tipo: "actualizar" });
  });
  it("fila 2 · has_balance → recarga E-19 y el motivo del c23 (c25)", () => {
    expect(decidirCambioArchivo(fallo("has_balance"))).toEqual({
      tipo: "recargar",
      texto: TEXTO_SOLO_SALDO_CERO,
    });
  });
  it("fila 2 · version_conflict → recarga E-19 y el texto del c27", () => {
    expect(decidirCambioArchivo(fallo("version_conflict"))).toEqual({
      tipo: "recargar",
      texto: TEXTO_CAMBIO_AJENO,
    });
  });
  it("fila 2 · holder_inactive → recarga E-19 y el texto del c26", () => {
    expect(decidirCambioArchivo(fallo("holder_inactive"))).toEqual({
      tipo: "recargar",
      texto: TEXTO_TITULAR_INACTIVO,
    });
  });
  it("fila 3 · sin_respuesta y busy → recarga E-19 y texto dudoso", () => {
    expect(decidirCambioArchivo(sinRespuesta)).toEqual({
      tipo: "recargar",
      texto: textoDeProblema(sinRespuesta.problema),
    });
    expect(decidirCambioArchivo(ocupado)).toEqual({
      tipo: "recargar",
      texto: textoDeProblema(ocupado.problema),
    });
  });
  it("fila 4 · 404 → «Esta cuenta no existe.» (c28)", () => {
    expect(decidirCambioArchivo(fallo("not_found", 404))).toEqual({
      tipo: "no_existe",
      texto: TEXTO_NO_EXISTE,
    });
  });
  it("otro → error con textoDeProblema", () => {
    expect(decidirCambioArchivo(fallo("forbidden", 403))).toEqual({
      tipo: "error",
      texto: textoDeProblema(fallo("forbidden", 403).problema),
    });
  });
});

describe("Ajustar al banco (E-25)", () => {
  it("fila 1 · 201 → cerrar, invalidar y «Saldo ajustado.» (c38)", () => {
    expect(decidirAjuste({ ok: true, status: 201, datos: { difference: "300.00" } })).toEqual({
      tipo: "ajustado",
      texto: TEXTO_AJUSTADO,
    });
  });
  it("fila 2 · 200 con diferencia 0 → «Ya coincidía…» (c39)", () => {
    expect(decidirAjuste({ ok: true, status: 200, datos: { difference: "0.00" } })).toEqual({
      tipo: "ajustado",
      texto: TEXTO_YA_COINCIDIA,
    });
  });
  it("fila 3 · balance_changed → la hoja sigue abierta, recarga E-19 y el texto del c40", () => {
    expect(decidirAjuste(fallo("balance_changed"))).toEqual({
      tipo: "saldo_cambio",
      texto: TEXTO_SALDO_CAMBIO,
    });
  });
  it("fila 4 · amount_out_of_range → error junto al campo (c41)", () => {
    const d = decidirAjuste(fallo("amount_out_of_range", 422));
    expect(d).toMatchObject({ tipo: "campo", campo: "targetBalance" });
    expect(d.tipo === "campo" && d.texto).toMatch(/monto/i);
  });
  it("fila 5 · resource_archived → cerrar la hoja y recargar E-19 (c41)", () => {
    expect(decidirAjuste(fallo("resource_archived"))).toEqual({ tipo: "archivada" });
  });
  it("fila 6 · sin_respuesta y busy → recarga E-19, texto dudoso y no reenvía (c42)", () => {
    expect(decidirAjuste(sinRespuesta)).toEqual({
      tipo: "dudosa",
      texto: textoDeProblema(sinRespuesta.problema),
    });
    expect(decidirAjuste(ocupado)).toEqual({
      tipo: "dudosa",
      texto: textoDeProblema(ocupado.problema),
    });
  });
  it("404 → la cuenta ya no existe", () => {
    expect(decidirAjuste(fallo("not_found", 404))).toEqual({
      tipo: "no_existe",
      texto: TEXTO_NO_EXISTE,
    });
  });
  it("otro → error con textoDeProblema", () => {
    expect(decidirAjuste(fallo("forbidden", 403))).toEqual({
      tipo: "error",
      texto: textoDeProblema(fallo("forbidden", 403).problema),
    });
  });
});

describe("Editar (E-21)", () => {
  it("200 → vuelve al detalle (c31)", () => {
    expect(decidirEditar({ ok: true })).toEqual({ tipo: "guardada" });
  });
  it("version_conflict → recarga los datos y el texto del c27 (c32)", () => {
    expect(decidirEditar(fallo("version_conflict"))).toEqual({
      tipo: "conflicto",
      texto: TEXTO_CAMBIO_AJENO,
    });
  });
  it("resource_archived → vuelve al detalle, que se ve archivado (c32)", () => {
    expect(decidirEditar(fallo("resource_archived"))).toEqual({ tipo: "archivada" });
  });
  it("404 → no existe", () => {
    expect(decidirEditar(fallo("not_found", 404))).toEqual({
      tipo: "no_existe",
      texto: TEXTO_NO_EXISTE,
    });
  });
  it("sin_respuesta y busy → recarga y texto dudoso, sin reenviar", () => {
    expect(decidirEditar(sinRespuesta)).toEqual({
      tipo: "dudosa",
      texto: textoDeProblema(sinRespuesta.problema),
    });
    expect(decidirEditar(ocupado)).toEqual({
      tipo: "dudosa",
      texto: textoDeProblema(ocupado.problema),
    });
  });
  it("otro → error con textoDeProblema", () => {
    expect(decidirEditar(fallo("forbidden", 403))).toEqual({
      tipo: "error",
      texto: textoDeProblema(fallo("forbidden", 403).problema),
    });
  });
});

describe("Borrar (E-24)", () => {
  it("204 → /cuentas recargada, sin la cuenta (c34)", () => {
    expect(decidirBorrar({ ok: true })).toEqual({ tipo: "borrada" });
  });
  it("has_movements → el texto del c35", () => {
    expect(decidirBorrar(fallo("has_movements"))).toEqual({
      tipo: "con_movimientos",
      texto: TEXTO_CON_MOVIMIENTOS,
    });
  });
  it("version_conflict → recarga y el texto del c27", () => {
    expect(decidirBorrar(fallo("version_conflict"))).toEqual({
      tipo: "conflicto",
      texto: TEXTO_CAMBIO_AJENO,
    });
  });
  it("404 → ya no existía: se trata como borrada", () => {
    expect(decidirBorrar(fallo("not_found", 404))).toEqual({ tipo: "borrada" });
  });
  it("sin_respuesta y busy → recarga y texto dudoso, sin reenviar", () => {
    expect(decidirBorrar(sinRespuesta)).toEqual({
      tipo: "dudosa",
      texto: textoDeProblema(sinRespuesta.problema),
    });
    expect(decidirBorrar(ocupado)).toEqual({
      tipo: "dudosa",
      texto: textoDeProblema(ocupado.problema),
    });
  });
  it("otro → error con textoDeProblema", () => {
    expect(decidirBorrar(fallo("forbidden", 403))).toEqual({
      tipo: "error",
      texto: textoDeProblema(fallo("forbidden", 403).problema),
    });
  });
});
