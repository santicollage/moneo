/** Parámetro `:movementId` de las rutas de movimientos (F5-04b). Un id mal formado es el mismo 404 que uno ajeno (S-5). */
import { z } from "zod";
import { ConsultaMovimientos } from "@/contracts/movements";
import { decodificarCursor, leerLimite } from "../shared/http/cursor";
import { ErrorApi } from "../shared/http/errores";
import type { ConsultaListaMovimientos } from "./movements.service";

const IdMovimiento = z.uuid();

export function idMovimiento(crudo: string | undefined): string {
  const id = IdMovimiento.safeParse(crudo);
  if (!id.success) throw new ErrorApi("not_found");
  return id.data.toLowerCase();
}

// ───────────────────────────── E-26: la consulta de la lista ─────────────────────────────

/** `YYYY-MM` → primer día del mes siguiente (`YYYY-MM-01`), para el `occurred_on <` de `to` inclusivo. */
function primerDiaDelMesSiguiente(mes: string): string {
  const [anio = 0, m = 1] = mes.split("-").map(Number);
  return m === 12 ? `${anio + 1}-01-01` : `${anio}-${String(m + 1).padStart(2, "0")}-01`;
}

/**
 * E-26: la URL → la consulta validada (A-6, EN-28.6). Orden de los errores, todos 400: un parámetro desconocido o repetido
 * (salvo `kind`) → `rule: unrecognized_keys` con el nombre del parámetro como `field`; la forma de cada valor, `from > to`
 * (`field: from`, `rule: from_after_to`); `limit` fuera de 1..100; y por último el cursor (`invalid_cursor`). `includeVoided`
 * vale `true` si no viene. Nunca se devuelve el valor recibido.
 */
export function leerConsultaMovimientos(url: URL): ConsultaListaMovimientos {
  const permitidos = new Set(Object.keys(ConsultaMovimientos.shape));
  const crudo: Record<string, unknown> = {};
  const errores: { field: string; rule: string }[] = [];
  for (const clave of new Set(url.searchParams.keys())) {
    const valores = url.searchParams.getAll(clave);
    if (!permitidos.has(clave) || (clave !== "kind" && valores.length > 1)) {
      errores.push({ field: clave.slice(0, 40), rule: "unrecognized_keys" });
    } else {
      crudo[clave] = clave === "kind" ? valores : valores[0];
    }
  }
  if (errores.length > 0) throw new ErrorApi("invalid_request", { errors: errores.slice(0, 20) });
  const r = ConsultaMovimientos.safeParse(crudo);
  if (!r.success) {
    const REGLA = /^[a-z_]{1,40}$/;
    throw new ErrorApi("invalid_request", {
      errors: r.error.issues.slice(0, 20).map((i) => ({
        field: String(i.path[0] ?? "query"),
        rule: REGLA.test(i.message) ? i.message : i.code,
      })),
    });
  }
  const q = r.data;
  const limit = leerLimite(q.limit ?? null);
  const cursor = q.cursor === undefined ? undefined : decodificarCursor(q.cursor);
  return {
    ...(cursor ? { cursor } : {}),
    limit,
    ...(q.from ? { desde: `${q.from}-01` } : {}),
    ...(q.to ? { hasta: primerDiaDelMesSiguiente(q.to) } : {}),
    ...(q.accountId ? { accountId: q.accountId.toLowerCase() } : {}),
    ...(q.categoryId ? { categoryId: q.categoryId.toLowerCase() } : {}),
    ...(q.subcategoryId ? { subcategoryId: q.subcategoryId.toLowerCase() } : {}),
    ...(q.holder ? { holder: q.holder === "shared" ? "shared" : q.holder.toLowerCase() } : {}),
    ...(q.kind ? { kinds: q.kind } : {}),
    includeVoided: q.includeVoided !== "false",
  };
}
