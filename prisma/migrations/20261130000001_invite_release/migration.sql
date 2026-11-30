-- Moneo · F5-01c · H8 (revisor sin contexto): los correos de una invitación cerrada dejan la lista
--
-- `allow_email` agrega correos a `signup_gate.allowed_email` colgados de una invitación. Si esa
-- invitación se cierra (revocada, reemplazada por otra o aceptada), un enlace filtrado no debe dejar
-- correos permitidos para siempre. Decisión del autor (F5-01c-D4): al cerrarse, se borran.
--
--   - Se llama desde la MISMA transacción que cierra la invitación (E-14 al reemplazar, E-15 y E-17,
--     incluida la revocación por `space_full`), después del UPDATE.
--   - Solo borra filas de invitaciones que YA están cerradas (`accepted_at` o `revoked_at` no nulos):
--     no sirve para vaciar la lista de una invitación abierta ni de una que no existe.
--   - Los correos cargados a mano (`invitation_id` NULL) no se tocan nunca.
--   - Una persona que ya se registró no pierde nada: el hook S-7 solo corre al CREAR el usuario.
--   - Carrera con `allow_email`: este cierre toma el bloqueo de fila de la invitación al hacer el
--     UPDATE; `allow_email` espera con `FOR UPDATE OF i` y, al soltarse, ve la invitación cerrada y
--     devuelve false. No puede resucitar un correo ya borrado.
--   - Lo que NO cubre: una invitación que VENCE sin que nadie la toque conserva sus correos hasta que
--     alguien la reemplace o la revoque (no hay proceso programado en v1). Se registra como R80.

CREATE FUNCTION signup_invite.release_emails(p_invitations uuid[])
  RETURNS integer
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  v_borrados integer;
BEGIN
  DELETE FROM signup_gate.allowed_email a
   USING public.invitation i
   WHERE a.invitation_id = i.id
     AND i.id = ANY (p_invitations)
     AND (i.accepted_at IS NOT NULL OR i.revoked_at IS NOT NULL);
  GET DIAGNOSTICS v_borrados = ROW_COUNT;
  RETURN v_borrados;
END
$$;

REVOKE ALL ON FUNCTION signup_invite.release_emails(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION signup_invite.release_emails(uuid[]) TO moneo_app;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'supabase_auth_admin'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION signup_invite.release_emails(uuid[]) FROM %I', r);
    END IF;
  END LOOP;
END
$$;
