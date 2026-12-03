/**
 * Repositorio de categorías y subcategorías (F5-03, UC-18, RN-21, RN-22, M-9, EN-14, ADR-006).
 *
 * Firma `(tx, spaceId, …)` sin excepciones: cada consulta filtra por el `spaceId` que recibe, y por el id
 * del recurso cuando hay uno (segunda capa contra el IDOR: lo de otro espacio no se encuentra). Solo se
 * escriben columnas con permiso de `moneo_app` (`seguridad.md` §6.3): INSERT en `category`, `subcategory`
 * y `audit_event`; UPDATE de `name`, `name_key`, `group` (solo categoría), `archived_at`, `updated_at`,
 * `updated_by_id` y `version`. Nada de DELETE: lo que no sirve se archiva.
 *
 * `name_key` lo calcula el dominio (`claveNombre`, M-9); el CHECK de la base lo verifica y el índice único
 * lo hace único por espacio (categorías) o por categoría (subcategorías), archivadas incluidas (RN-22).
 */
import { randomUUID } from "node:crypto";
import { claveNombre, SEMILLA, type GrupoCategoria } from "@/domain/categorias";
import { auditar, type AccionAuditada } from "../shared/db/auditoria";
import type { Prisma } from "../shared/db/generated/client";
import type { Tx } from "../shared/db/locks";

export type FilaSubcategoria = {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
  readonly version: number;
};

export type FilaCategoria = {
  readonly id: string;
  readonly name: string;
  readonly group: GrupoCategoria;
  readonly archived: boolean;
  readonly version: number;
  /** Activas y archivadas, por `name_key`. */
  readonly subcategories: readonly FilaSubcategoria[];
};

/** Una subcategoría y el estado de su categoría (RN-21: lo de una categoría archivada no se escribe). */
export type FilaSubcategoriaConPadre = FilaSubcategoria & {
  readonly categoryId: string;
  readonly categoriaArchivada: boolean;
};

const SELECT_SUB = {
  id: true,
  name: true,
  archivedAt: true,
  version: true,
} satisfies Prisma.SubcategorySelect;

type CrudaSub = { id: string; name: string; archivedAt: Date | null; version: number };
const aSub = (s: CrudaSub): FilaSubcategoria => ({
  id: s.id,
  name: s.name,
  archived: s.archivedAt !== null,
  version: s.version,
});

const SELECT_CATEGORIA = {
  id: true,
  name: true,
  group: true,
  archivedAt: true,
  version: true,
  subcategories: { select: SELECT_SUB, orderBy: [{ nameKey: "asc" }, { id: "asc" }] },
} satisfies Prisma.CategorySelect;

type CrudaCategoria = {
  id: string;
  name: string;
  group: GrupoCategoria;
  archivedAt: Date | null;
  version: number;
  subcategories: CrudaSub[];
};
const aCategoria = (c: CrudaCategoria): FilaCategoria => ({
  id: c.id,
  name: c.name,
  group: c.group,
  archived: c.archivedAt !== null,
  version: c.version,
  subcategories: c.subcategories.map(aSub),
});

/** E-32: todas, activas y archivadas. Grupo fijo (needs, wants, savings, investment) y luego `name_key`. */
export async function listarCategorias(tx: Tx, spaceId: string): Promise<FilaCategoria[]> {
  const filas = await tx.category.findMany({
    where: { spaceId },
    select: SELECT_CATEGORIA,
    orderBy: [{ group: "asc" }, { nameKey: "asc" }, { id: "asc" }],
  });
  return filas.map(aCategoria);
}

/** Una categoría de ESTE espacio, o `null` (de otro espacio o inexistente). */
export async function leerCategoria(
  tx: Tx,
  spaceId: string,
  categoryId: string,
): Promise<FilaCategoria | null> {
  const fila = await tx.category.findFirst({
    where: { id: categoryId, spaceId },
    select: SELECT_CATEGORIA,
  });
  return fila ? aCategoria(fila) : null;
}

/** Una subcategoría de ESTE espacio con el estado de su categoría, o `null`. */
export async function leerSubcategoria(
  tx: Tx,
  spaceId: string,
  subcategoryId: string,
): Promise<FilaSubcategoriaConPadre | null> {
  const fila = await tx.subcategory.findFirst({
    where: { id: subcategoryId, spaceId },
    select: { ...SELECT_SUB, categoryId: true, category: { select: { archivedAt: true } } },
  });
  if (!fila) return null;
  return {
    ...aSub(fila),
    categoryId: fila.categoryId,
    categoriaArchivada: fila.category.archivedAt !== null,
  };
}

export type Existente = { readonly id: string; readonly archived: boolean };

/**
 * RN-22: la categoría del espacio con esa clave de nombre (archivadas incluidas), salvo `exceptoId`
 * (renombrar una categoría a su propia clave no choca consigo misma).
 */
export async function buscarCategoriaPorNombre(
  tx: Tx,
  spaceId: string,
  nombre: string,
  exceptoId: string | null,
): Promise<Existente | null> {
  const f = await tx.category.findFirst({
    where: {
      spaceId,
      nameKey: claveNombre(nombre),
      ...(exceptoId ? { NOT: { id: exceptoId } } : {}),
    },
    select: { id: true, archivedAt: true },
  });
  return f ? { id: f.id, archived: f.archivedAt !== null } : null;
}

/** RN-22: lo mismo dentro de UNA categoría (la unicidad de subcategorías es por categoría). */
export async function buscarSubcategoriaPorNombre(
  tx: Tx,
  spaceId: string,
  categoryId: string,
  nombre: string,
  exceptoId: string | null,
): Promise<Existente | null> {
  const f = await tx.subcategory.findFirst({
    where: {
      spaceId,
      categoryId,
      nameKey: claveNombre(nombre),
      ...(exceptoId ? { NOT: { id: exceptoId } } : {}),
    },
    select: { id: true, archivedAt: true },
  });
  return f ? { id: f.id, archived: f.archivedAt !== null } : null;
}

export type DatosCategoriaNueva = {
  readonly name: string;
  readonly group: GrupoCategoria;
  readonly actorId: string;
};

/** E-33: la categoría y su evento de auditoría. Devuelve el id nuevo. */
export async function insertarCategoria(
  tx: Tx,
  spaceId: string,
  d: DatosCategoriaNueva,
): Promise<string> {
  const id = randomUUID();
  await tx.category.create({
    data: {
      id,
      spaceId,
      name: d.name,
      nameKey: claveNombre(d.name),
      group: d.group,
      createdById: d.actorId,
      updatedById: d.actorId,
    },
    select: { id: true },
  });
  await auditar(tx, spaceId, d.actorId, "category", id, "create", {
    name: [null, d.name],
    group: [null, d.group],
  });
  return id;
}

export type CambiosCategoria = {
  readonly name?: string;
  readonly group?: GrupoCategoria;
  /** `true` archiva (`archived_at = ahora`), `false` desarchiva. */
  readonly archived?: boolean;
};

/**
 * Escribe los cambios con `version` como guarda (A-3) y sube la versión. `false` si no hay una categoría de
 * este espacio con esa versión: bajo el bloqueo no debería pasar y el servicio lo trata como
 * `version_conflict`. El evento guarda `[antes, después]` solo de lo que cambió.
 */
export async function actualizarCategoria(
  tx: Tx,
  spaceId: string,
  antes: FilaCategoria,
  cambios: CambiosCategoria,
  accion: Extract<AccionAuditada, "update" | "archive" | "unarchive">,
  actorId: string,
  ahora: Date,
): Promise<boolean> {
  const { count } = await tx.category.updateMany({
    where: { id: antes.id, spaceId, version: antes.version },
    data: {
      ...(cambios.name !== undefined
        ? { name: cambios.name, nameKey: claveNombre(cambios.name) }
        : {}),
      ...(cambios.group !== undefined ? { group: cambios.group } : {}),
      ...(cambios.archived !== undefined ? { archivedAt: cambios.archived ? ahora : null } : {}),
      updatedById: actorId,
      version: { increment: 1 },
    },
  });
  if (count === 0) return false;
  const changes: Record<string, [unknown, unknown]> = {
    version: [antes.version, antes.version + 1],
  };
  if (cambios.name !== undefined && cambios.name !== antes.name) {
    changes.name = [antes.name, cambios.name];
  }
  if (cambios.group !== undefined && cambios.group !== antes.group) {
    changes.group = [antes.group, cambios.group];
  }
  if (cambios.archived !== undefined) changes.archived = [antes.archived, cambios.archived];
  await auditar(tx, spaceId, actorId, "category", antes.id, accion, changes);
  return true;
}

export type DatosSubcategoriaNueva = {
  readonly categoryId: string;
  readonly name: string;
  readonly actorId: string;
};

/** E-37: la subcategoría y su evento de auditoría. Devuelve el id nuevo. */
export async function insertarSubcategoria(
  tx: Tx,
  spaceId: string,
  d: DatosSubcategoriaNueva,
): Promise<string> {
  const id = randomUUID();
  await tx.subcategory.create({
    data: {
      id,
      spaceId,
      categoryId: d.categoryId,
      name: d.name,
      nameKey: claveNombre(d.name),
      createdById: d.actorId,
      updatedById: d.actorId,
    },
    select: { id: true },
  });
  await auditar(tx, spaceId, d.actorId, "subcategory", id, "create", {
    name: [null, d.name],
    categoryId: [null, d.categoryId],
  });
  return id;
}

export type CambiosSubcategoria = {
  readonly name?: string;
  readonly archived?: boolean;
};

/** Igual que `actualizarCategoria`, para una subcategoría. */
export async function actualizarSubcategoria(
  tx: Tx,
  spaceId: string,
  antes: FilaSubcategoriaConPadre,
  cambios: CambiosSubcategoria,
  accion: Extract<AccionAuditada, "update" | "archive" | "unarchive">,
  actorId: string,
  ahora: Date,
): Promise<boolean> {
  const { count } = await tx.subcategory.updateMany({
    where: { id: antes.id, spaceId, version: antes.version },
    data: {
      ...(cambios.name !== undefined
        ? { name: cambios.name, nameKey: claveNombre(cambios.name) }
        : {}),
      ...(cambios.archived !== undefined ? { archivedAt: cambios.archived ? ahora : null } : {}),
      updatedById: actorId,
      version: { increment: 1 },
    },
  });
  if (count === 0) return false;
  const changes: Record<string, [unknown, unknown]> = {
    version: [antes.version, antes.version + 1],
  };
  if (cambios.name !== undefined && cambios.name !== antes.name) {
    changes.name = [antes.name, cambios.name];
  }
  if (cambios.archived !== undefined) changes.archived = [antes.archived, cambios.archived];
  await auditar(tx, spaceId, actorId, "subcategory", antes.id, accion, changes);
  return true;
}

/**
 * S8: la semilla de E-11, dentro de la misma transacción que crea el espacio. Una categoría por clave y
 * sus subcategorías fijas, en el orden de `semilla.ts` (no en el de la petición), con `created_by` y
 * `updated_by` = actor y un evento `create` por categoría y por subcategoría.
 */
export async function insertarSemilla(
  tx: Tx,
  spaceId: string,
  actorId: string,
  claves: readonly string[],
): Promise<void> {
  const elegidas = SEMILLA.filter((c) => claves.includes(c.clave));
  const categorias = elegidas.map((c) => ({ ...c, id: randomUUID() }));
  const subs = categorias.flatMap((c) =>
    c.subcategorias.map((nombre) => ({ id: randomUUID(), categoryId: c.id, nombre })),
  );
  await tx.category.createMany({
    data: categorias.map((c) => ({
      id: c.id,
      spaceId,
      name: c.nombre,
      nameKey: claveNombre(c.nombre),
      group: c.grupo,
      createdById: actorId,
      updatedById: actorId,
    })),
  });
  await tx.subcategory.createMany({
    data: subs.map((s) => ({
      id: s.id,
      spaceId,
      categoryId: s.categoryId,
      name: s.nombre,
      nameKey: claveNombre(s.nombre),
      createdById: actorId,
      updatedById: actorId,
    })),
  });
  await tx.auditEvent.createMany({
    data: [
      ...categorias.map((c) => ({
        spaceId,
        actorId,
        entity: "category" as const,
        entityId: c.id,
        action: "create" as const,
        changes: { name: [null, c.nombre], group: [null, c.grupo] },
      })),
      ...subs.map((s) => ({
        spaceId,
        actorId,
        entity: "subcategory" as const,
        entityId: s.id,
        action: "create" as const,
        changes: { name: [null, s.nombre], categoryId: [null, s.categoryId] },
      })),
    ],
  });
}
