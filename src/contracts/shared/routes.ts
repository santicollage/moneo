/**
 * Registro de rutas (ADR-007, `12-diseno-api.md` §1.9, T-3, F4-04b).
 *
 * Es la ÚNICA fuente de verdad de qué endpoints existen y quién puede llamarlos. De aquí salen:
 *   1. `withPolicy(id, …)` de cada `route.ts` (perfil de acceso y acción),
 *   2. la prueba que falla si un `route.ts` no está aquí o no usa `withPolicy` (D-14),
 *   3. las pruebas de autorización generadas: cada ruta × 5 sujetos (`tests/autorizacion/`),
 *   4. `openapi.json` (F4-04c).
 * Una ruta nueva se agrega aquí PRIMERO; sin `access` no compila.
 *
 * Perfiles de acceso (T-3): el resultado de cada sujeto sale del perfil. `recovery_session` (T-12,
 * EN-10) se quitó en F5-01 (condición de G4, G4-H6): E-09 es `public` desde EN-16.
 *
 *   perfil            An   SE   Pr   Co   Ot
 *   public            ok   ok   ok   ok   ok
 *   session           401  ok   ok   ok   ok
 *   no_space          401  ok   409  409  409
 *   member            401  404  ok   ok   404
 *   owner             401  404  ok   403  404
 *   invitation_token  401  ok   ok   ok   ok      (el resto lo decide el manejador con el token: E-16, E-17)
 *
 * «ok» = pasó la autorización (T-4): el manejador puede responder aún 409 o 422 por reglas de negocio.
 * Si una ruta necesita otra cosa, se crea un perfil nuevo (con su ADR), no una excepción por ruta.
 */
import { z } from "zod";
import {
  Confirmacion,
  Login,
  Registro,
  Restablecimiento,
  RespuestaRegistro,
  SoloCorreo,
} from "../auth";
import {
  CuerpoVacio,
  EntradaToken,
  EstadoInvitacion,
  InvitacionAceptada,
  InvitacionCreada,
  VistaPrevia,
} from "../invitations";
import {
  AjusteCreado,
  AjusteSinCambio,
  AjustarSaldo,
  CrearCuenta,
  Cuenta,
  EditarCuenta,
  ListaCuentas,
  SoloVersion,
} from "../accounts";
import {
  Categoria,
  CategoriaArchivada,
  CrearCategoria,
  CrearSubcategoria,
  EditarCategoria,
  ListaCategorias,
  RenombrarSubcategoria,
  Subcategoria,
} from "../categories";
import {
  CabecerasIdempotencia,
  ConsultaMovimientos,
  EditarMovimiento,
  EntryContext,
  ListaMovimientos,
  Movimiento,
  MovimientoAnulado,
  MovimientoCreado,
  MovimientoEditado,
  NuevoMovimiento,
} from "../movements";
import {
  AsignacionMovida,
  CeldaFijada,
  FijarCelda,
  MesRepetido,
  MoverAsignacion,
  Plan,
  RepetirMes,
  VistaPreviaRepetir,
} from "../plan";
import { CrearEspacio, Espacio, EspacioCreado } from "../spaces";
import { ConsultaStats, Stats } from "../stats";

const ESPACIO_EJEMPLO = "11111111-1111-4111-8111-111111111111";
const CUENTA_EJEMPLO = "44444444-4444-4444-8444-444444444444";
const CATEGORIA_EJEMPLO = "55555555-5555-4555-8555-555555555555";
const SUBCATEGORIA_EJEMPLO = "66666666-6666-4666-8666-666666666666";
const MOVIMIENTO_EJEMPLO = "77777777-7777-4777-8777-777777777777";

/** Ejemplo de contraseña en una constante: un texto entre comillas tras `password` lo marca gitleaks. */
const FRASE_EJEMPLO = ["una", "frase", "larga", "de", "ejemplo"].join("-");

export const PERFILES = [
  "public",
  "session",
  "no_space",
  "member",
  "owner",
  "invitation_token",
] as const;
export type Perfil = (typeof PERFILES)[number];

/** An sin sesión · SE con sesión y sin espacio · Pr propietario · Co colaborador · Ot miembro de otro espacio. */
export const SUJETOS = ["An", "SE", "Pr", "Co", "Ot"] as const;
export type Sujeto = (typeof SUJETOS)[number];

/** `"ok"` = pasó la autorización; un número es el rechazo exacto (401, 403, 404, 409 `already_in_space`). */
export type Resultado = "ok" | 401 | 403 | 404 | 409;

/** Resultado esperado de cada perfil para cada sujeto (T-3). */
export const MATRIZ: Readonly<Record<Perfil, Readonly<Record<Sujeto, Resultado>>>> = {
  public: { An: "ok", SE: "ok", Pr: "ok", Co: "ok", Ot: "ok" },
  session: { An: 401, SE: "ok", Pr: "ok", Co: "ok", Ot: "ok" },
  no_space: { An: 401, SE: "ok", Pr: 409, Co: 409, Ot: 409 },
  member: { An: 401, SE: 404, Pr: "ok", Co: "ok", Ot: 404 },
  owner: { An: 401, SE: 404, Pr: "ok", Co: 403, Ot: 404 },
  invitation_token: { An: 401, SE: "ok", Pr: "ok", Co: "ok", Ot: "ok" },
};

export type MetodoRuta = "GET" | "POST" | "PATCH" | "PUT";

export type DefinicionRuta = {
  /** `E-01` … `E-46` de `12-diseno-api.md`. Igual a su clave en `RUTAS`. */
  readonly id: string;
  readonly method: MetodoRuta;
  /** Patrón con parámetros `:nombre`. Toda ruta `member` u `owner` lleva `:spaceId`. */
  readonly path: `/api/v1${string}`;
  /** Acción de la matriz de `seguridad.md` §5 (con EN-1). */
  readonly action: string;
  readonly access: Perfil;
  /** Entrada de ejemplo: la usan las pruebas generadas y `openapi.json`. */
  readonly example: {
    readonly params?: Readonly<Record<string, string>>;
    readonly query?: Readonly<Record<string, string>>;
    readonly body?: unknown;
  };
  /** Esquema del cuerpo JSON (F4-05b). El manejador lo valida con `validar`; OpenAPI lo documenta. */
  readonly input?: z.ZodType;
  /**
   * Cabeceras de la petición (objeto Zod con una clave por cabecera). Solo E-29 (`Idempotency-Key`, F5-04b).
   * No cambia la forma de `input`, que sigue siendo el cuerpo.
   */
  readonly headers?: z.ZodType;
  /**
   * Parámetros de consulta (objeto Zod con una clave por parámetro; `kind` de E-26 es un arreglo que se repite). Solo E-26
   * (F5-04c). OpenAPI los publica como `in: query`; no cambia la forma de `input`.
   */
  readonly query?: z.ZodType;
  /** El cuerpo puede faltar (vale como `{}`). Solo E-14 y E-15, que no reciben datos (F5-01b). */
  readonly bodyOptional?: true;
  /** Códigos de error propios de la ruta (§1.6), además de los de la política y los de infraestructura. */
  readonly errors: readonly string[];
  /** Esquema de salida por estado (F4-04c los usa para OpenAPI). `null` = sin cuerpo (204). */
  readonly output: Readonly<Record<number, z.ZodType | null>>;
};

export const RUTAS = {
  "E-01": {
    id: "E-01",
    method: "GET",
    path: "/api/v1/health",
    action: "system.health",
    access: "public",
    example: {},
    errors: ["unavailable"],
    output: { 200: z.strictObject({ status: z.literal("ok") }) },
  },
  "E-02": {
    id: "E-02",
    method: "POST",
    path: "/api/v1/auth/register",
    action: "auth.register",
    access: "public",
    example: { body: { email: "ana@moneo.test" } },
    input: Registro,
    errors: ["too_many_attempts"],
    output: { 202: RespuestaRegistro },
  },
  "E-03": {
    id: "E-03",
    method: "POST",
    path: "/api/v1/auth/resend-confirmation",
    action: "auth.resend_confirmation",
    access: "public",
    example: { body: { email: "ana@moneo.test" } },
    input: SoloCorreo,
    errors: ["too_many_attempts"],
    output: { 202: RespuestaRegistro },
  },
  "E-04": {
    id: "E-04",
    method: "POST",
    path: "/api/v1/auth/confirm",
    action: "auth.confirm",
    access: "public",
    example: {
      body: { tokenHash: "abc123", type: "email", displayName: "Ana", password: FRASE_EJEMPLO },
    },
    input: Confirmacion,
    errors: ["link_invalid", "too_many_attempts"],
    output: { 204: null },
  },
  "E-05": {
    id: "E-05",
    method: "POST",
    path: "/api/v1/auth/login",
    action: "auth.login",
    access: "public",
    example: { body: { email: "ana@moneo.test", password: FRASE_EJEMPLO } },
    input: Login,
    errors: ["invalid_credentials", "email_not_confirmed", "too_many_attempts"],
    output: { 204: null },
  },
  "E-06": {
    id: "E-06",
    method: "POST",
    path: "/api/v1/auth/logout",
    action: "auth.logout",
    access: "session",
    example: {},
    errors: [],
    output: { 204: null },
  },
  "E-07": {
    id: "E-07",
    method: "POST",
    path: "/api/v1/auth/logout-all",
    action: "auth.logout_all",
    access: "session",
    example: {},
    errors: [],
    output: { 204: null },
  },
  "E-08": {
    id: "E-08",
    method: "POST",
    path: "/api/v1/auth/recover",
    action: "auth.recover",
    access: "public",
    example: { body: { email: "ana@moneo.test" } },
    input: SoloCorreo,
    errors: ["too_many_attempts"],
    output: { 202: RespuestaRegistro },
  },
  "E-09": {
    id: "E-09",
    method: "POST",
    path: "/api/v1/auth/reset-password",
    action: "auth.reset_password",
    // F4-05b-D4: la autorización es el `token_hash` de un solo uso que verifica Supabase.
    access: "public",
    example: { body: { tokenHash: "abc123", password: FRASE_EJEMPLO } },
    input: Restablecimiento,
    errors: ["link_invalid", "too_many_attempts"],
    output: { 204: null },
  },
  "E-10": {
    id: "E-10",
    method: "GET",
    path: "/api/v1/me",
    action: "me.read",
    access: "session",
    example: {},
    errors: [],
    output: {
      200: z.strictObject({
        profile: z.strictObject({ id: z.uuid(), displayName: z.string(), email: z.string() }),
        memberships: z.array(
          z.strictObject({
            spaceId: z.uuid(),
            spaceName: z.string(),
            role: z.enum(["owner", "collaborator"]),
          }),
        ),
      }),
    },
  },
  "E-11": {
    id: "E-11",
    method: "POST",
    path: "/api/v1/spaces",
    action: "space.create",
    access: "no_space",
    example: { body: { name: "Casa", seedCategories: [] } },
    input: CrearEspacio,
    // `already_in_space` también por la carrera del doble toque (M-18), no solo por la política.
    errors: ["already_in_space"],
    output: { 201: EspacioCreado },
  },
  "E-12": {
    id: "E-12",
    method: "GET",
    path: "/api/v1/spaces/:spaceId",
    action: "space.read",
    access: "member",
    example: { params: { spaceId: "11111111-1111-4111-8111-111111111111" } },
    errors: [],
    output: { 200: Espacio },
  },
  "E-13": {
    id: "E-13",
    method: "GET",
    path: "/api/v1/spaces/:spaceId/invitation",
    action: "invitation.read",
    access: "owner",
    example: { params: { spaceId: "11111111-1111-4111-8111-111111111111" } },
    errors: [],
    output: { 200: EstadoInvitacion },
  },
  "E-14": {
    id: "E-14",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/invitations",
    action: "invitation.create",
    access: "owner",
    example: { params: { spaceId: "11111111-1111-4111-8111-111111111111" }, body: {} },
    input: CuerpoVacio,
    bodyOptional: true,
    errors: ["space_full"],
    output: { 201: InvitacionCreada },
  },
  "E-15": {
    id: "E-15",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/invitations/:invitationId/revoke",
    action: "invitation.revoke",
    access: "owner",
    example: {
      params: {
        spaceId: "11111111-1111-4111-8111-111111111111",
        invitationId: "33333333-3333-4333-8333-333333333333",
      },
      body: {},
    },
    input: CuerpoVacio,
    bodyOptional: true,
    errors: [],
    output: { 204: null },
  },
  "E-16": {
    id: "E-16",
    method: "POST",
    path: "/api/v1/invitations/preview",
    action: "invitation.preview",
    access: "invitation_token",
    example: { body: { token: "token-de-ejemplo" } },
    input: EntradaToken,
    // 404 genérico si el token no vale (UC-05 A1); 429 compartido con E-17 (F5-01-D5).
    errors: ["not_found", "already_member", "too_many_attempts"],
    output: { 200: VistaPrevia },
  },
  "E-17": {
    id: "E-17",
    method: "POST",
    path: "/api/v1/invitations/accept",
    action: "invitation.accept",
    access: "invitation_token",
    example: { body: { token: "token-de-ejemplo" } },
    input: EntradaToken,
    errors: ["not_found", "already_in_space", "already_member", "space_full", "too_many_attempts"],
    output: { 200: InvitacionAceptada },
  },
  "E-18": {
    id: "E-18",
    method: "GET",
    path: "/api/v1/spaces/:spaceId/accounts",
    action: "account.list",
    access: "member",
    example: { params: { spaceId: ESPACIO_EJEMPLO } },
    errors: [],
    output: { 200: ListaCuentas },
  },
  "E-19": {
    id: "E-19",
    method: "GET",
    path: "/api/v1/spaces/:spaceId/accounts/:accountId",
    action: "account.read",
    access: "member",
    example: { params: { spaceId: ESPACIO_EJEMPLO, accountId: CUENTA_EJEMPLO } },
    errors: [],
    output: { 200: Cuenta },
  },
  "E-20": {
    id: "E-20",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/accounts",
    action: "account.create",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO },
      body: {
        name: "Nu",
        type: "wallet",
        holder: { kind: "shared" },
        openedOn: "2026-12-01",
        openingBalance: "800.00",
      },
    },
    input: CrearCuenta,
    errors: ["date_out_of_range", "invalid_reference"],
    output: { 201: Cuenta },
  },
  "E-21": {
    id: "E-21",
    method: "PATCH",
    path: "/api/v1/spaces/:spaceId/accounts/:accountId",
    action: "account.update",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, accountId: CUENTA_EJEMPLO },
      body: { name: "Nu Ahorros", version: 1 },
    },
    input: EditarCuenta,
    errors: ["version_conflict", "resource_archived"],
    output: { 200: Cuenta },
  },
  "E-22": {
    id: "E-22",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/accounts/:accountId/archive",
    action: "account.archive",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, accountId: CUENTA_EJEMPLO },
      body: { version: 1 },
    },
    input: SoloVersion,
    errors: ["version_conflict", "has_balance"],
    output: { 200: Cuenta },
  },
  "E-23": {
    id: "E-23",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/accounts/:accountId/unarchive",
    action: "account.unarchive",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, accountId: CUENTA_EJEMPLO },
      body: { version: 1 },
    },
    input: SoloVersion,
    errors: ["version_conflict", "holder_inactive"],
    output: { 200: Cuenta },
  },
  "E-24": {
    id: "E-24",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/accounts/:accountId/delete",
    action: "account.delete",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, accountId: CUENTA_EJEMPLO },
      body: { version: 1 },
    },
    input: SoloVersion,
    errors: ["version_conflict", "has_movements"],
    output: { 204: null },
  },
  "E-25": {
    id: "E-25",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/accounts/:accountId/balance-adjustments",
    action: "account.adjust_balance",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, accountId: CUENTA_EJEMPLO },
      body: { targetBalance: "500.00", expectedBalance: "480.00" },
    },
    input: AjustarSaldo,
    errors: ["resource_archived", "balance_changed", "amount_out_of_range"],
    output: { 200: AjusteSinCambio, 201: AjusteCreado },
  },
  "E-28": {
    id: "E-28",
    method: "GET",
    path: "/api/v1/spaces/:spaceId/movement-entry-context",
    action: "movement.entry_context",
    access: "member",
    example: { params: { spaceId: ESPACIO_EJEMPLO } },
    errors: [],
    output: { 200: EntryContext },
  },
  "E-29": {
    id: "E-29",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/movements",
    action: "movement.create",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO },
      body: {
        kind: "expense",
        amount: "23500.00",
        accountId: CUENTA_EJEMPLO,
        categoryId: CATEGORIA_EJEMPLO,
        occurredOn: "2026-12-01",
      },
    },
    input: NuevoMovimiento,
    // La cabecera `Idempotency-Key` (UUID) es obligatoria; 201 la primera vez y 200 (con `Idempotent-Replayed: true`) si se repite.
    headers: CabecerasIdempotencia,
    errors: [
      "idempotency_key_missing",
      "invalid_reference",
      "date_out_of_range",
      "idempotency_key_reused",
    ],
    output: { 200: MovimientoCreado, 201: MovimientoCreado },
  },
  "E-26": {
    id: "E-26",
    method: "GET",
    path: "/api/v1/spaces/:spaceId/movements",
    action: "movement.list",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO },
      query: { limit: "50", from: "2026-10", to: "2026-11", includeVoided: "false" },
    },
    query: ConsultaMovimientos,
    errors: ["invalid_cursor", "invalid_request"],
    output: { 200: ListaMovimientos },
  },
  "E-27": {
    id: "E-27",
    method: "GET",
    path: "/api/v1/spaces/:spaceId/movements/:movementId",
    action: "movement.read",
    access: "member",
    example: { params: { spaceId: ESPACIO_EJEMPLO, movementId: MOVIMIENTO_EJEMPLO } },
    errors: [],
    output: { 200: Movimiento },
  },
  "E-30": {
    id: "E-30",
    method: "PATCH",
    path: "/api/v1/spaces/:spaceId/movements/:movementId",
    action: "movement.update",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, movementId: MOVIMIENTO_EJEMPLO },
      body: { version: 1, amount: "150.00" },
    },
    input: EditarMovimiento,
    errors: [
      "version_conflict",
      "resource_archived",
      "not_editable",
      "already_voided",
      "invalid_reference",
      "date_out_of_range",
    ],
    output: { 200: MovimientoEditado },
  },
  "E-31": {
    id: "E-31",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/movements/:movementId/void",
    action: "movement.void",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, movementId: MOVIMIENTO_EJEMPLO },
      body: { version: 1 },
    },
    input: SoloVersion,
    errors: ["already_voided", "resource_archived", "version_conflict"],
    output: { 200: MovimientoAnulado },
  },
  "E-32": {
    id: "E-32",
    method: "GET",
    path: "/api/v1/spaces/:spaceId/categories",
    action: "category.list",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO },
    },
    errors: [],
    output: { 200: ListaCategorias },
  },
  "E-33": {
    id: "E-33",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/categories",
    action: "category.create",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO },
      body: { name: "Salud", group: "needs" },
    },
    input: CrearCategoria,
    errors: ["name_taken"],
    output: { 201: Categoria },
  },
  "E-34": {
    id: "E-34",
    method: "PATCH",
    path: "/api/v1/spaces/:spaceId/categories/:categoryId",
    action: "category.update",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, categoryId: CATEGORIA_EJEMPLO },
      body: { name: "Salud y bienestar", version: 1 },
    },
    input: EditarCategoria,
    errors: ["name_taken", "version_conflict", "resource_archived"],
    output: { 200: Categoria },
  },
  "E-35": {
    id: "E-35",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/categories/:categoryId/archive",
    action: "category.archive",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, categoryId: CATEGORIA_EJEMPLO },
      body: { version: 1 },
    },
    input: SoloVersion,
    errors: ["negative_available", "version_conflict", "amount_out_of_range"],
    output: { 200: CategoriaArchivada },
  },
  "E-36": {
    id: "E-36",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/categories/:categoryId/unarchive",
    action: "category.unarchive",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, categoryId: CATEGORIA_EJEMPLO },
      body: { version: 1 },
    },
    input: SoloVersion,
    errors: ["version_conflict"],
    output: { 200: Categoria },
  },
  "E-37": {
    id: "E-37",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/categories/:categoryId/subcategories",
    action: "subcategory.create",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, categoryId: CATEGORIA_EJEMPLO },
      body: { name: "Frutas" },
    },
    input: CrearSubcategoria,
    errors: ["name_taken", "resource_archived"],
    output: { 201: Subcategoria },
  },
  "E-38": {
    id: "E-38",
    method: "PATCH",
    path: "/api/v1/spaces/:spaceId/subcategories/:subcategoryId",
    action: "subcategory.update",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, subcategoryId: SUBCATEGORIA_EJEMPLO },
      body: { name: "Carnes", version: 1 },
    },
    input: RenombrarSubcategoria,
    errors: ["name_taken", "version_conflict", "resource_archived"],
    output: { 200: Subcategoria },
  },
  "E-39": {
    id: "E-39",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/subcategories/:subcategoryId/archive",
    action: "subcategory.archive",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, subcategoryId: SUBCATEGORIA_EJEMPLO },
      body: { version: 1 },
    },
    input: SoloVersion,
    errors: ["version_conflict", "resource_archived"],
    output: { 200: Subcategoria },
  },
  "E-40": {
    id: "E-40",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/subcategories/:subcategoryId/unarchive",
    action: "subcategory.unarchive",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, subcategoryId: SUBCATEGORIA_EJEMPLO },
      body: { version: 1 },
    },
    input: SoloVersion,
    errors: ["version_conflict", "resource_archived"],
    output: { 200: Subcategoria },
  },
  "E-41": {
    id: "E-41",
    method: "GET",
    path: "/api/v1/spaces/:spaceId/plan/:period",
    action: "plan.read",
    access: "member",
    example: { params: { spaceId: ESPACIO_EJEMPLO, period: "2026-11" } },
    errors: ["invalid_request", "period_out_of_range"],
    output: { 200: Plan },
  },
  "E-42": {
    id: "E-42",
    method: "PUT",
    path: "/api/v1/spaces/:spaceId/plan/:period/allocations/:categoryId",
    action: "plan.allocate",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, period: "2026-11", categoryId: CATEGORIA_EJEMPLO },
      body: { amount: "600.00", version: null },
    },
    input: FijarCelda,
    errors: [
      "invalid_request",
      "period_out_of_range",
      "insufficient_unassigned",
      "version_conflict",
      "resource_archived",
    ],
    output: { 200: CeldaFijada },
  },
  "E-43": {
    id: "E-43",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/plan/:period/allocation-moves",
    action: "plan.move",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, period: "2026-11" },
      body: {
        fromCategoryId: CATEGORIA_EJEMPLO,
        toCategoryId: "88888888-8888-4888-8888-888888888888",
        amount: "100.00",
        fromVersion: 1,
        toVersion: null,
      },
    },
    input: MoverAsignacion,
    errors: [
      "invalid_request",
      "period_out_of_range",
      "invalid_reference",
      "amount_out_of_range",
      "resource_archived",
      "version_conflict",
    ],
    output: { 200: AsignacionMovida },
  },
  // La acción es la misma en los dos métodos (texto del diseño, §3.3): `RUTAS` no exige una acción distinta por método.
  "E-44": {
    id: "E-44",
    method: "GET",
    path: "/api/v1/spaces/:spaceId/plan/:period/repeat-previous",
    action: "plan.repeat_previous",
    access: "member",
    example: { params: { spaceId: ESPACIO_EJEMPLO, period: "2026-11" } },
    errors: ["invalid_request", "period_out_of_range"],
    output: { 200: VistaPreviaRepetir },
  },
  "E-45": {
    id: "E-45",
    method: "POST",
    path: "/api/v1/spaces/:spaceId/plan/:period/repeat-previous",
    action: "plan.repeat_previous",
    access: "member",
    example: {
      params: { spaceId: ESPACIO_EJEMPLO, period: "2026-11" },
      body: { fingerprint: "0123456789abcdef".repeat(4) },
    },
    input: RepetirMes,
    errors: ["invalid_request", "period_out_of_range", "preview_stale", "insufficient_unassigned"],
    output: { 200: MesRepetido },
  },
  "E-46": {
    id: "E-46",
    method: "GET",
    path: "/api/v1/spaces/:spaceId/stats",
    action: "stats.read",
    access: "member",
    example: { params: { spaceId: ESPACIO_EJEMPLO }, query: { from: "2026-10", to: "2026-11" } },
    query: ConsultaStats,
    errors: ["invalid_request", "period_out_of_range", "range_too_large"],
    output: { 200: Stats },
  },
} as const satisfies Record<string, DefinicionRuta>;

export type IdRuta = keyof typeof RUTAS;
