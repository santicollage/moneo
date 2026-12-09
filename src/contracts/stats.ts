/**
 * Contratos de Estadísticas (ADR-007, `12-diseno-api.md` §2.7 y §3.4, EN-30, F5-06a).
 *
 * - E-46 (`GET …/stats`): la consulta es un `strictObject` con todo opcional. `from` y `to` usan el mismo esquema `Mes` de E-26
 *   (compartido, no copiado); `from > to` es 400 `from_after_to` con `field: from`. Los ids ajenos o inventados no son un
 *   error (D7): el resultado sale en 0.
 * - Salida `Stats`: `income` y `discrepancy` son `null` con `group`, `categoryId` o `subcategoryId` (EN-30); `expenses` nunca.
 *   Todo `Dinero` lleva signo (un reembolso mayor deja un gasto negativo, RN-09).
 */
import { z } from "zod";
import { Dinero, TitularSalida } from "./accounts";
import { Grupo } from "./categories";
import { Mes } from "./movements";

/** Parámetros de consulta de E-46 (todos opcionales, de un solo valor y combinados con AND). */
export const ConsultaStats = z
  .strictObject({
    from: Mes.optional().meta({ description: "Primer mes del rango (por defecto, `to`)." }),
    to: Mes.optional().meta({
      description: "Último mes del rango (por defecto, el periodo actual).",
    }),
    accountId: z.uuid().optional().meta({ description: "Solo las cuentas de este id." }),
    group: Grupo.optional(),
    categoryId: z.uuid().optional(),
    subcategoryId: z.uuid().optional(),
    holder: z
      .union([z.literal("shared"), z.uuid()])
      .optional()
      .meta({ description: "`shared` o el profileId de un titular." }),
    trendCategoryId: z
      .uuid()
      .optional()
      .meta({ description: "Pide la serie mensual de esta categoría (`trend`)." }),
  })
  .refine((v) => v.from === undefined || v.to === undefined || v.from <= v.to, {
    path: ["from"],
    error: "from_after_to",
  });
export type EntradaConsultaStats = z.output<typeof ConsultaStats>;

const PeriodoStats = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const Stats = z.strictObject({
  range: z.strictObject({ from: PeriodoStats, to: PeriodoStats }),
  totals: z.strictObject({
    income: Dinero.nullable(),
    expenses: Dinero,
    discrepancy: Dinero.nullable(),
  }),
  byCategory: z.array(
    z.strictObject({
      categoryId: z.uuid(),
      name: z.string(),
      group: Grupo,
      archived: z.boolean(),
      expenses: Dinero,
    }),
  ),
  byGroup: z.array(z.strictObject({ group: Grupo, expenses: Dinero })),
  byHolder: z.array(z.strictObject({ holder: TitularSalida, expenses: Dinero })),
  trend: z
    .strictObject({
      categoryId: z.uuid(),
      series: z.array(z.strictObject({ period: PeriodoStats, expenses: Dinero })),
    })
    .nullable(),
});
export type SalidaStats = z.output<typeof Stats>;
