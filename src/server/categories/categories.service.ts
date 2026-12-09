/**
 * Servicio de categorías y subcategorías (F5-03, UC-18, RN-21, RN-22, EN-6, EN-27, A-3, M-4, M-9).
 *
 * Recibe `actor` (nunca la petición ni la sesión). El periodo actual sale del reloj de la app ANTES de
 * abrir la transacción (EN-6, EN-27). Toda escritura va con `withSpaceLock`, comprueba `version` (A-3),
 * escribe `updated_by`, la versión siguiente y `audit_event`. Orden de validación bajo el bloqueo (M-4):
 * recurso no encontrado → 404 canónico → `version` distinta → `version_conflict` → estado sin cambio
 * (archivar lo archivado, desarchivar lo activo) → 200 SIN escribir → archivado (`resource_archived`) →
 * nombre (`name_taken`) → regla propia (`negative_available`). La unicidad del nombre se valida AQUÍ, bajo
 * el bloqueo: si un choque llegara al índice sería un 500 (no se traduce).
 * Las reglas viven en `src/domain/categorias`; D(c, p) en `plan.repo.ts`. Nada de esto registra nombres ni montos.
 */
import {
  decidirArchivoCategoria,
  puedeEditarCategoria,
  puedeEscribirSubcategoria,
  puedeRenombrarSubcategoria,
  transicionArchivo,
} from "@/domain/categorias";
import type {
  EntradaCrearCategoria,
  EntradaCrearSubcategoria,
  EntradaEditarCategoria,
  EntradaRenombrarSubcategoria,
  SalidaCategoria,
  SalidaCategoriaArchivada,
  SalidaListaCategorias,
  SalidaSubcategoria,
} from "@/contracts/categories";
import type { EntradaSoloVersion } from "@/contracts/accounts";
import { formatCents, MAX_AMOUNT_CENTS } from "@/contracts/shared/money";
import { disponibleCategoria, escribirCelda, leerCelda } from "../plan/plan.repo";
import type { Actor } from "../shared/auth/politica";
import { withSpaceLock, withSpaceRead, type Tx } from "../shared/db/locks";
import { ErrorApi } from "../shared/http/errores";
import { ahora as relojApp, fechaBogota } from "../shared/reloj";
import * as repo from "./categories.repo";

export type Dependencias = {
  ahora: () => Date;
  withSpaceLock: typeof withSpaceLock;
  withSpaceRead: typeof withSpaceRead;
};
const porDefecto: Dependencias = { ahora: relojApp, withSpaceLock, withSpaceRead };

function espacioDe(actor: Actor): string {
  if (actor.spaceId === null) throw new Error("ruta de categorías sin spaceId: no es `member`");
  return actor.spaceId;
}

const aSubcategoria = (s: repo.FilaSubcategoria): SalidaSubcategoria => ({
  id: s.id,
  name: s.name,
  archived: s.archived,
  version: s.version,
});

const aCategoria = (c: repo.FilaCategoria): SalidaCategoria => ({
  id: c.id,
  name: c.name,
  group: c.group,
  archived: c.archived,
  version: c.version,
  subcategories: c.subcategories.map(aSubcategoria),
});

/** RN-22: 409 `name_taken`; con `archivedId` solo si la que ocupa el nombre está archivada. */
function sinChoque(existente: repo.Existente | null): void {
  if (existente) {
    throw new ErrorApi("name_taken", existente.archived ? { archivedId: existente.id } : undefined);
  }
}

/** Bajo el bloqueo: la categoría de ESTE espacio y, si hay `version`, la comprobación de A-3. */
async function cargarCategoria(
  tx: Tx,
  spaceId: string,
  categoryId: string,
  version?: number,
): Promise<repo.FilaCategoria> {
  const categoria = await repo.leerCategoria(tx, spaceId, categoryId);
  if (!categoria) throw new ErrorApi("not_found");
  if (version !== undefined && categoria.version !== version)
    throw new ErrorApi("version_conflict");
  return categoria;
}

async function cargarSubcategoria(
  tx: Tx,
  spaceId: string,
  subcategoryId: string,
  version: number,
): Promise<repo.FilaSubcategoriaConPadre> {
  const sub = await repo.leerSubcategoria(tx, spaceId, subcategoryId);
  if (!sub) throw new ErrorApi("not_found");
  if (sub.version !== version) throw new ErrorApi("version_conflict");
  return sub;
}

/** Escribe la categoría y devuelve la fila releída (con la versión nueva y sus subcategorías). */
async function escribirCategoria(
  tx: Tx,
  actor: Actor,
  antes: repo.FilaCategoria,
  cambios: repo.CambiosCategoria,
  accion: "update" | "archive" | "unarchive",
  ahora: Date,
): Promise<repo.FilaCategoria> {
  const spaceId = espacioDe(actor);
  if (
    !(await repo.actualizarCategoria(tx, spaceId, antes, cambios, accion, actor.profileId, ahora))
  ) {
    throw new ErrorApi("version_conflict");
  }
  return cargarCategoria(tx, spaceId, antes.id);
}

async function escribirSubcategoria(
  tx: Tx,
  actor: Actor,
  antes: repo.FilaSubcategoriaConPadre,
  cambios: repo.CambiosSubcategoria,
  accion: "update" | "archive" | "unarchive",
  ahora: Date,
): Promise<SalidaSubcategoria> {
  const spaceId = espacioDe(actor);
  if (
    !(await repo.actualizarSubcategoria(
      tx,
      spaceId,
      antes,
      cambios,
      accion,
      actor.profileId,
      ahora,
    ))
  ) {
    throw new ErrorApi("version_conflict");
  }
  const despues = await repo.leerSubcategoria(tx, spaceId, antes.id);
  if (!despues) throw new ErrorApi("not_found");
  return aSubcategoria(despues);
}

/** E-32. Activas y archivadas, cada una con sus subcategorías. */
export async function listarCategorias(
  actor: Actor,
  d: Dependencias = porDefecto,
): Promise<SalidaListaCategorias> {
  const filas = await d.withSpaceRead(espacioDe(actor), (tx, spaceId) =>
    repo.listarCategorias(tx, spaceId),
  );
  return { categories: filas.map(aCategoria) };
}

/** E-33 (UC-18, RN-22). */
export async function crearCategoria(
  actor: Actor,
  entrada: EntradaCrearCategoria,
  d: Dependencias = porDefecto,
): Promise<SalidaCategoria> {
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    sinChoque(await repo.buscarCategoriaPorNombre(tx, spaceId, entrada.name, null));
    const id = await repo.insertarCategoria(tx, spaceId, {
      name: entrada.name,
      group: entrada.group,
      actorId: actor.profileId,
    });
    return aCategoria(await cargarCategoria(tx, spaceId, id));
  });
}

/**
 * E-34. Renombrar o mover de grupo cambia el historial pero solo se actualiza `category` (RN-22): ninguna
 * fila de `movement` cambia. Lo archivado no se edita (RN-21).
 */
export async function editarCategoria(
  actor: Actor,
  categoryId: string,
  entrada: EntradaEditarCategoria,
  d: Dependencias = porDefecto,
): Promise<SalidaCategoria> {
  const ahora = d.ahora();
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const categoria = await cargarCategoria(tx, spaceId, categoryId, entrada.version);
    const motivo = puedeEditarCategoria(categoria.archived);
    if (motivo) throw new ErrorApi(motivo);
    if (entrada.name !== undefined) {
      sinChoque(await repo.buscarCategoriaPorNombre(tx, spaceId, entrada.name, categoria.id));
    }
    return aCategoria(
      await escribirCategoria(
        tx,
        actor,
        categoria,
        { name: entrada.name, group: entrada.group },
        "update",
        ahora,
      ),
    );
  });
}

/**
 * E-35 (RN-21). D(c, actual) se lee DESPUÉS de tomar el bloqueo y de comprobar la versión, con el periodo
 * calculado antes (EN-6): D < 0 → 409 `negative_available`; D = 0 → archiva sin asignación; D > 0 → ese
 * monto vuelve a Por asignar con una asignación NEGATIVA en el periodo actual (EN-8) si la celda nueva no baja de −MAX
 * (si baja: 422 `amount_out_of_range` sin escribir, A-1, misma función pura que el dominio). Ya archivada → 200
 * sin escribir (`returnedToUnassigned` «0.00»).
 */
export async function archivarCategoria(
  actor: Actor,
  categoryId: string,
  entrada: EntradaSoloVersion,
  d: Dependencias = porDefecto,
): Promise<SalidaCategoriaArchivada> {
  const ahora = d.ahora();
  const periodo = `${fechaBogota(ahora).slice(0, 7)}-01`;
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const categoria = await cargarCategoria(tx, spaceId, categoryId, entrada.version);
    if (transicionArchivo(categoria.archived, "archivar") === "sin_cambio") {
      return { ...aCategoria(categoria), returnedToUnassigned: formatCents(0n) };
    }
    const disponible = await disponibleCategoria(tx, spaceId, categoria.id, periodo);
    const celda = await leerCelda(tx, spaceId, categoria.id, periodo);
    const decision = decidirArchivoCategoria(
      disponible,
      celda?.amountCents ?? 0n,
      MAX_AMOUNT_CENTS,
    );
    if (decision.tipo === "negativo") throw new ErrorApi("negative_available");
    if (decision.tipo === "fuera_de_rango") throw new ErrorApi("amount_out_of_range");
    if (decision.tipo === "devolver") {
      await escribirCelda(
        tx,
        spaceId,
        categoria.id,
        periodo,
        (celda?.amountCents ?? 0n) - decision.centavos,
        celda,
        actor.profileId,
      );
    }
    const archivada = await escribirCategoria(
      tx,
      actor,
      categoria,
      { archived: true },
      "archive",
      ahora,
    );
    return {
      ...aCategoria(archivada),
      returnedToUnassigned: formatCents(decision.tipo === "devolver" ? decision.centavos : 0n),
    };
  });
}

/** E-36 (RN-21). Vuelve con D = 0: no se toca nada más. Ya activa → 200 sin escribir. */
export async function desarchivarCategoria(
  actor: Actor,
  categoryId: string,
  entrada: EntradaSoloVersion,
  d: Dependencias = porDefecto,
): Promise<SalidaCategoria> {
  const ahora = d.ahora();
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const categoria = await cargarCategoria(tx, spaceId, categoryId, entrada.version);
    if (transicionArchivo(categoria.archived, "desarchivar") === "sin_cambio") {
      return aCategoria(categoria);
    }
    return aCategoria(
      await escribirCategoria(tx, actor, categoria, { archived: false }, "unarchive", ahora),
    );
  });
}

/** E-37 (UC-18, RN-22). La categoría debe ser de este espacio (404) y no estar archivada (409). */
export async function crearSubcategoria(
  actor: Actor,
  categoryId: string,
  entrada: EntradaCrearSubcategoria,
  d: Dependencias = porDefecto,
): Promise<SalidaSubcategoria> {
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const categoria = await cargarCategoria(tx, spaceId, categoryId);
    const motivo = puedeEscribirSubcategoria(categoria.archived);
    if (motivo) throw new ErrorApi(motivo);
    sinChoque(
      await repo.buscarSubcategoriaPorNombre(tx, spaceId, categoria.id, entrada.name, null),
    );
    const id = await repo.insertarSubcategoria(tx, spaceId, {
      categoryId: categoria.id,
      name: entrada.name,
      actorId: actor.profileId,
    });
    const creada = await repo.leerSubcategoria(tx, spaceId, id);
    if (!creada) throw new ErrorApi("not_found");
    return aSubcategoria(creada);
  });
}

/** E-38. Ni una subcategoría archivada ni una de categoría archivada se renombran. */
export async function renombrarSubcategoria(
  actor: Actor,
  subcategoryId: string,
  entrada: EntradaRenombrarSubcategoria,
  d: Dependencias = porDefecto,
): Promise<SalidaSubcategoria> {
  const ahora = d.ahora();
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const sub = await cargarSubcategoria(tx, spaceId, subcategoryId, entrada.version);
    const motivo = puedeRenombrarSubcategoria(sub.categoriaArchivada, sub.archived);
    if (motivo) throw new ErrorApi(motivo);
    sinChoque(
      await repo.buscarSubcategoriaPorNombre(tx, spaceId, sub.categoryId, entrada.name, sub.id),
    );
    return escribirSubcategoria(tx, actor, sub, { name: entrada.name }, "update", ahora);
  });
}

/** E-39. Ya archivada → 200 sin escribir; bajo una categoría archivada → 409 `resource_archived`. */
export async function archivarSubcategoria(
  actor: Actor,
  subcategoryId: string,
  entrada: EntradaSoloVersion,
  d: Dependencias = porDefecto,
): Promise<SalidaSubcategoria> {
  const ahora = d.ahora();
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const sub = await cargarSubcategoria(tx, spaceId, subcategoryId, entrada.version);
    if (transicionArchivo(sub.archived, "archivar") === "sin_cambio") return aSubcategoria(sub);
    const motivo = puedeEscribirSubcategoria(sub.categoriaArchivada);
    if (motivo) throw new ErrorApi(motivo);
    return escribirSubcategoria(tx, actor, sub, { archived: true }, "archive", ahora);
  });
}

/** E-40. Ya activa → 200 sin escribir; con la categoría archivada → 409 `resource_archived`. */
export async function desarchivarSubcategoria(
  actor: Actor,
  subcategoryId: string,
  entrada: EntradaSoloVersion,
  d: Dependencias = porDefecto,
): Promise<SalidaSubcategoria> {
  const ahora = d.ahora();
  const spaceId = espacioDe(actor);
  return d.withSpaceLock(actor, spaceId, async (tx) => {
    const sub = await cargarSubcategoria(tx, spaceId, subcategoryId, entrada.version);
    if (transicionArchivo(sub.archived, "desarchivar") === "sin_cambio") return aSubcategoria(sub);
    const motivo = puedeEscribirSubcategoria(sub.categoriaArchivada);
    if (motivo) throw new ErrorApi(motivo);
    return escribirSubcategoria(tx, actor, sub, { archived: false }, "unarchive", ahora);
  });
}
