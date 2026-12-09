/** Parámetros de consulta de E-46 (A-7, EN-28.6, D1, D7). Las mismas reglas de forma que E-26 (`movements.params.ts`). */
import { ConsultaStats } from "@/contracts/stats";
import { ErrorApi } from "../shared/http/errores";
import type { ConsultaStats as ConsultaDelServicio } from "./stats.service";

/**
 * La URL → la consulta validada. Todos los errores son 400 `invalid_request` y salen en este orden: un parámetro desconocido o
 * repetido (`rule: unrecognized_keys`, con el nombre del parámetro como `field`); la forma de cada valor (`Mes`, uuid, `Grupo`,
 * `holder`); `from > to` con los dos presentes (`field: from`, `rule: from_after_to`). Nunca se devuelve el valor recibido. El
 * rango (≥ `2000-01`, ≤ el periodo actual, ≤ 24 periodos) es 422 y lo decide el servicio con el reloj de la app.
 */
export function leerConsultaStats(url: URL): ConsultaDelServicio {
  const permitidos = new Set(Object.keys(ConsultaStats.shape));
  const crudo: Record<string, unknown> = {};
  const errores: { field: string; rule: string }[] = [];
  for (const clave of new Set(url.searchParams.keys())) {
    const valores = url.searchParams.getAll(clave);
    if (!permitidos.has(clave) || valores.length > 1) {
      errores.push({ field: clave.slice(0, 40), rule: "unrecognized_keys" });
    } else {
      crudo[clave] = valores[0];
    }
  }
  if (errores.length > 0) throw new ErrorApi("invalid_request", { errors: errores.slice(0, 20) });
  const r = ConsultaStats.safeParse(crudo);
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
  const id = (v: string) => v.toLowerCase();
  return {
    ...(q.from ? { from: q.from } : {}),
    ...(q.to ? { to: q.to } : {}),
    ...(q.accountId ? { accountId: id(q.accountId) } : {}),
    ...(q.group ? { group: q.group } : {}),
    ...(q.categoryId ? { categoryId: id(q.categoryId) } : {}),
    ...(q.subcategoryId ? { subcategoryId: id(q.subcategoryId) } : {}),
    ...(q.holder ? { holder: q.holder === "shared" ? "shared" : id(q.holder) } : {}),
    ...(q.trendCategoryId ? { trendCategoryId: id(q.trendCategoryId) } : {}),
  };
}
