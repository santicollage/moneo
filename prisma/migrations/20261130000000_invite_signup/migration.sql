-- Moneo · F5-01c · Registro con invitación (E-02, F5-01-D3, casos 26–28)
--
-- Con un token de invitación VIGENTE, E-02 agrega el correo a `signup_gate.allowed_email` antes de
-- llamar a `signUp`; así el hook S-7 deja pasar el registro. Tras confirmar, la persona NO queda en
-- el espacio: vuelve a abrir el enlace y acepta con E-17 (EN-2).
--
-- Decisiones del autor (F5-01c-D1 y D2, 2026-11-29):
--   - La función recibe el token EN CLARO y calcula su SHA-256 adentro. Si recibiera el hash, quien
--     controle `moneo_app` (que tiene SELECT sobre `invitation.token_hash`) leería el hash de una
--     invitación abierta y metería en la lista el correo que quisiera. Con el token en claro, la
--     barrera es la misma que para aceptar: hay que tener el enlace.
--   - Usa `now()` de la base y no la hora de la app (se aparta de EN-27 A PROPÓSITO): la función no
--     confía en nada que le pase quien llama. Las pruebas de los casos 26–27 usan fechas relativas
--     a la base. El borde exacto de 72 h lo sigue cuidando E-17, que es quien decide la membresía.
--   - Tope de 3 correos por invitación (`invitation_id` en la lista): un enlace filtrado no abre la
--     lista sin límite. Un correo que ya estaba permitido no gasta cupo y no se toca.
--
-- Vigencia: el mismo predicado de `withInvitationLock` (EN-5) más «el espacio tiene cupo»: con el
-- espacio lleno, E-17 respondería 409 `space_full`, así que no hay razón para abrir la lista (R40:
-- es la tercera copia del predicado; `invitacion-registro.test.ts` la prueba con los mismos estados).
--
-- Por qué un esquema aparte (`signup_invite`) y no dentro de `signup_gate`: así `moneo_app` sigue
-- sin USAGE sobre `signup_gate` (lo verifican `signup-gate.test.ts` y `hook-registro.sql`) y solo
-- puede EJECUTAR esta función. Prisma no administra ninguno de los dos esquemas.
--
-- Bloqueo: la función toma `FOR UPDATE` de la fila de la invitación para que dos registros a la vez
-- no pasen los dos el tope. No es una sentencia de la app (EN-5 cuenta las de `src/`): vive en la
-- base, dura lo que dura la sentencia y la acota el `lock_timeout` del rol (5 s).

ALTER TABLE signup_gate.allowed_email
  ADD COLUMN invitation_id UUID REFERENCES public.invitation (id) ON DELETE SET NULL;
CREATE INDEX allowed_email_invitation_idx ON signup_gate.allowed_email (invitation_id)
  WHERE invitation_id IS NOT NULL;

CREATE SCHEMA signup_invite;
REVOKE ALL ON SCHEMA signup_invite FROM PUBLIC;

CREATE FUNCTION signup_invite.allow_email(p_token text, p_email text)
  RETURNS boolean
  LANGUAGE plpgsql
  VOLATILE
  SECURITY DEFINER
  SET search_path = ''
AS $$
DECLARE
  correo text := lower(normalize(btrim(coalesce(p_email, '')), NFC));
  v_invitacion uuid;
  v_usados integer;
BEGIN
  -- Mismo tope que el contrato (`invitationToken` ≤ 200) y misma forma que la tabla.
  IF p_token IS NULL OR length(p_token) = 0 OR length(p_token) > 200 THEN
    RETURN false;
  END IF;
  IF NOT (correo ~ '^[^@[:space:]]+@[^@[:space:]]+$' AND length(correo) <= 254) THEN
    RETURN false;
  END IF;

  SELECT i.id INTO v_invitacion
    FROM public.invitation i
    JOIN public.space s ON s.id = i.space_id
   WHERE i.token_hash = sha256(convert_to(p_token, 'UTF8'))
     AND i.accepted_at IS NULL
     AND i.revoked_at IS NULL
     AND i.expires_at > now()
     AND s.deleted_at IS NULL
     AND (SELECT count(*) FROM public.membership m
           WHERE m.space_id = s.id AND m.ended_at IS NULL) < 2
     FOR UPDATE OF i;
  IF v_invitacion IS NULL THEN
    RETURN false;
  END IF;

  IF EXISTS (SELECT 1 FROM signup_gate.allowed_email a WHERE a.email = correo) THEN
    RETURN true; -- ya permitido: no gasta cupo ni cambia de dónde salió
  END IF;

  SELECT count(*) INTO v_usados FROM signup_gate.allowed_email a
   WHERE a.invitation_id = v_invitacion;
  IF v_usados >= 3 THEN
    RETURN false;
  END IF;

  INSERT INTO signup_gate.allowed_email (email, invitation_id) VALUES (correo, v_invitacion)
    ON CONFLICT (email) DO NOTHING;
  RETURN true;
END
$$;

REVOKE ALL ON FUNCTION signup_invite.allow_email(text, text) FROM PUBLIC;
GRANT USAGE ON SCHEMA signup_invite TO moneo_app;
GRANT EXECUTE ON FUNCTION signup_invite.allow_email(text, text) TO moneo_app;

-- Defensa en profundidad: nadie más (tampoco Auth) la ejecuta.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'supabase_auth_admin'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA signup_invite FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION signup_invite.allow_email(text, text) FROM %I', r);
    END IF;
  END LOOP;
END
$$;
