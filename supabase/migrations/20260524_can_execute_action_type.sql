-- ═══════════════════════════════════════════════════════════════════
-- 20260524_can_execute_action_type.sql
--
-- Fase 4.3.3 — SQL function como **single source of truth** para la
-- evaluación de submission config. El guard en TypeScript
-- (lib/auth/action-type-guard.ts) llama a esta función vía RPC cuando
-- necesita eval canónica; también puede usarse desde RLS policies
-- futuras y desde dashboards SQL sin duplicar lógica.
--
-- Retorna `jsonb`:
--   {
--     allowed:     boolean,
--     reason:      text,     -- enum: ADMIN_BYPASS | ORGANIZATION_MEMBER |
--                            --       ROLE_MATCH | USER_LISTED |
--                            --       NO_SUBMISSION_CONFIG | ROLE_MISMATCH |
--                            --       USER_NOT_LISTED | NOT_WORKSPACE_MEMBER |
--                            --       UNKNOWN_MODE
--     matchedRule: text,     -- identifica qué branch evaluó
--     details?:    jsonb     -- {userRole, requiredRoles, ...} para UI
--   }
--
-- Alcance evaluado en esta función:
--   - mode ∈ {organization, roles, users}
--   - workspace admin/owner bypass
--   - default-deny si submission es null / inválida
--
-- Alcance DIFERIDO a la capa TypeScript (Fase 4.5+):
--   - `conditions[]` → expresiones sobre contexto runtime
--                      (valores de params, hora, estado objeto, ...)
--   - `requireApproval` → approval flow async
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.can_execute_action_type(
  p_user_id              text,
  p_user_workspace_role  text,
  p_submission           jsonb
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_mode     text;
  v_roles    jsonb;
  v_user_ids jsonb;
BEGIN
  -- ─── Null / empty submission → default-deny (admin-only) ─────────
  IF p_submission IS NULL OR jsonb_typeof(p_submission) <> 'object' THEN
    IF p_user_workspace_role IN ('owner', 'admin') THEN
      RETURN jsonb_build_object(
        'allowed',     true,
        'reason',      'ADMIN_BYPASS',
        'matchedRule', 'no_submission_config'
      );
    END IF;
    RETURN jsonb_build_object(
      'allowed',     false,
      'reason',      'NO_SUBMISSION_CONFIG',
      'matchedRule', 'default_deny'
    );
  END IF;

  v_mode     := p_submission->>'mode';
  v_roles    := COALESCE(p_submission->'roles',    '[]'::jsonb);
  v_user_ids := COALESCE(p_submission->'userIds',  '[]'::jsonb);

  -- ─── Workspace admins/owners siempre pasan ───────────────────────
  IF p_user_workspace_role IN ('owner', 'admin') THEN
    RETURN jsonb_build_object(
      'allowed',     true,
      'reason',      'ADMIN_BYPASS',
      'matchedRule', 'workspace_admin'
    );
  END IF;

  -- ─── mode = organization → cualquier miembro del workspace ───────
  IF v_mode = 'organization' THEN
    IF p_user_workspace_role IN ('editor', 'viewer', 'guest') THEN
      RETURN jsonb_build_object(
        'allowed',     true,
        'reason',      'ORGANIZATION_MEMBER',
        'matchedRule', 'mode_organization',
        'details',     jsonb_build_object('userRole', p_user_workspace_role)
      );
    END IF;
    RETURN jsonb_build_object(
      'allowed',     false,
      'reason',      'NOT_WORKSPACE_MEMBER',
      'matchedRule', 'mode_organization'
    );
  END IF;

  -- ─── mode = roles → role del user debe estar en la lista ─────────
  IF v_mode = 'roles' THEN
    IF v_roles @> to_jsonb(p_user_workspace_role) THEN
      RETURN jsonb_build_object(
        'allowed',     true,
        'reason',      'ROLE_MATCH',
        'matchedRule', 'mode_roles',
        'details',     jsonb_build_object('userRole', p_user_workspace_role)
      );
    END IF;
    RETURN jsonb_build_object(
      'allowed',     false,
      'reason',      'ROLE_MISMATCH',
      'matchedRule', 'mode_roles',
      'details',     jsonb_build_object(
        'userRole',      p_user_workspace_role,
        'requiredRoles', v_roles
      )
    );
  END IF;

  -- ─── mode = users → userId debe estar en la lista explícita ──────
  IF v_mode = 'users' THEN
    IF v_user_ids @> to_jsonb(p_user_id) THEN
      RETURN jsonb_build_object(
        'allowed',     true,
        'reason',      'USER_LISTED',
        'matchedRule', 'mode_users'
      );
    END IF;
    RETURN jsonb_build_object(
      'allowed',     false,
      'reason',      'USER_NOT_LISTED',
      'matchedRule', 'mode_users',
      'details',     jsonb_build_object('subjectUserId', p_user_id)
    );
  END IF;

  -- ─── Fallback defensivo (CHECK constraint lo previene) ───────────
  RETURN jsonb_build_object(
    'allowed',     false,
    'reason',      'UNKNOWN_MODE',
    'matchedRule', 'fallback',
    'details',     jsonb_build_object('mode', v_mode)
  );
END;
$$;

COMMENT ON FUNCTION public.can_execute_action_type(text, text, jsonb) IS
  'Fase 4 — Canonical submission evaluation. Returns {allowed, reason, matchedRule, details}. Evaluates mode/roles/userIds + admin bypass + default-deny. Conditions & approval flows evaluated in app layer.';

GRANT EXECUTE ON FUNCTION public.can_execute_action_type(text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_execute_action_type(text, text, jsonb) TO service_role;
