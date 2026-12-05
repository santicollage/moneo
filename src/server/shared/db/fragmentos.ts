/**
 * Fragmentos de SQL parametrizado (F5-04c, D-a). Los repositorios solo importan TIPOS de Prisma (ARQ-05); esta capa
 * es la que reexporta lo que hace falta para COMPONER una consulta con trozos (`sql`, `join`, `raw`, `empty`) sin dejar de
 * pasar cada valor como parámetro. `raw` solo recibe texto fijo del propio código (nunca algo que venga de la petición).
 */
import { Prisma } from "./generated/client";

export const sql = Prisma.sql;
export const join = Prisma.join;
export const raw = Prisma.raw;
export const empty = Prisma.empty;
export type Sql = Prisma.Sql;
