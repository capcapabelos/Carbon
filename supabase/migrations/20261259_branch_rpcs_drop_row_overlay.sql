-- 20261259 · D·3 (cierre) — sacar el OVERLAY DE FILAS de las RPC de branch.
--
-- Contexto: docs/architecture/legacy-plane-removal.md §D·3.
--
-- Las branches y los PRs **no son una feature del plano de datos**: versionan CELDAS DE
-- NOTEBOOK y tienen UI viva (BranchSelector, PullRequestsView, el diff de celdas). Lo
-- que sí era del plano es el **overlay Lazy-COW de filas por branch**
-- (`dataset_branch_rows`, **0 filas** — nunca se llenó).
--
-- Dos funciones lo mezclaban, y por eso no se podía soltar la tabla antes: una función
-- PL/pgSQL resuelve sus tablas EN EJECUCIÓN, así que soltarla primero habría roto el PR
-- de notebooks en runtime. Se reescriben aquí quitándoles SÓLO la parte de filas.
--
-- (`create_workspace_branch` resultó estar limpia: su única mención al overlay estaba en
--  un comentario de `archive_workspace_branch`.)

-- ═══════════════════════════════════════════════════════════════════
-- compute_pr_diff — el diff de DATASETS desaparece
-- ═══════════════════════════════════════════════════════════════════
-- Su RETURNS TABLE es enteramente del plano: contaba filas del overlay de cada rama
-- (`head_row_count` / `base_row_count` / `*_has_override`) y las comparaba con
-- `dataset_rows`. Sin plano ni overlay no hay nada que contar.
--
-- Se conserva la FIRMA y devuelve un conjunto VACÍO en vez de borrarse: el endpoint del
-- diff y su UI siguen funcionando, y la respuesta —«este PR no toca ningún dataset»— es
-- literalmente cierta ahora que los datasets no se ramifican. El diff con contenido es
-- el de celdas, que se calcula por otra vía y no se toca.

CREATE OR REPLACE FUNCTION public.compute_pr_diff(
  p_pr_id uuid
)
RETURNS TABLE (
  dataset_id          uuid,
  dataset_name        text,
  head_row_count      integer,
  base_row_count      integer,
  head_has_override   boolean,
  base_has_override   boolean,
  schema_diverged     boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pr public.pull_requests;
BEGIN
  -- Se conserva la validación: pedir el diff de un PR inexistente sigue siendo un error,
  -- no un conjunto vacío.
  SELECT * INTO v_pr FROM public.pull_requests WHERE id = p_pr_id;
  IF v_pr IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('PR_NOT_FOUND: %s', p_pr_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- D·3 · Los datasets ya no se ramifican: ningún PR toca datos.
  RETURN;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- merge_pull_request — se le extirpa el paso 3
-- ═══════════════════════════════════════════════════════════════════
-- Hacía seis cosas; sólo UNA era del plano de datos:
--   1. bloquear el PR                                    ← se queda
--   2. bloquear ambas ramas y validar su estado          ← se queda
--   3. POR CADA dataset del overlay de head: acuñar txn, y volcar sus filas
--      a `dataset_rows` (si base = main) o al overlay de base                ← SE VA
--   4. mover el head pointer de la rama base             ← se queda (ya sin txns)
--   5. marcar la rama head como 'merged'                 ← se queda
--   6. marcar el PR como 'merged'                        ← se queda
--
-- Mergear un PR sigue siendo una operación real —cambia el estado de la rama y del PR—;
-- lo que ya no hace es mover filas, porque no hay filas de branch que mover.

CREATE OR REPLACE FUNCTION public.merge_pull_request(
  p_pr_id uuid,
  p_actor text DEFAULT NULL
)
RETURNS TABLE (
  ok                      boolean,
  pr_id                   uuid,
  merged_dataset_count    integer,
  merge_transaction_ids   uuid[],
  base_was_default        boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pr           public.pull_requests;
  v_head         public.workspace_branches;
  v_base         public.workspace_branches;
  v_committed_at timestamptz;
BEGIN
  -- ── 1. Lock PR ────────────────────────────────────────────────
  SELECT * INTO v_pr FROM public.pull_requests
   WHERE id = p_pr_id FOR UPDATE;

  IF v_pr IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('PR_NOT_FOUND: %s', p_pr_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_pr.state <> 'open' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('PR_NOT_OPEN: state=%s', v_pr.state),
      ERRCODE = 'P0001';
  END IF;

  -- ── 2. Lock both branches ─────────────────────────────────────
  SELECT * INTO v_head FROM public.workspace_branches
   WHERE id = v_pr.head_branch_id FOR UPDATE;
  IF v_head IS NULL OR v_head.state <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_ACTIVE: head branch state=%s', COALESCE(v_head.state, 'missing')),
      ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_base FROM public.workspace_branches
   WHERE id = v_pr.base_branch_id FOR UPDATE;
  IF v_base IS NULL OR v_base.state <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_ACTIVE: base branch state=%s', COALESCE(v_base.state, 'missing')),
      ERRCODE = 'P0001';
  END IF;

  v_committed_at := now();

  -- ── 3. (extirpado — D·3) ──────────────────────────────────────
  -- Aquí se recorrían los datasets del overlay de head y se volcaban sus filas al plano
  -- de datos (o al overlay de base), acuñando una txn por dataset. El overlay se retira
  -- con el plano, así que no queda nada que recorrer ni ninguna txn que acuñar. El head
  -- pointer de la rama base (paso 4) queda por tanto intacto: no hay transacción nueva a
  -- la que apuntar.

  -- ── 5. Mark head branch as merged ─────────────────────────────
  UPDATE public.workspace_branches
     SET state     = 'merged',
         merged_at = v_committed_at,
         merged_by = p_actor
   WHERE id = v_head.id;

  -- ── 6. Mark PR as merged ──────────────────────────────────────
  UPDATE public.pull_requests
     SET state                 = 'merged',
         merged_at             = v_committed_at,
         merged_by             = p_actor,
         merge_transaction_ids = ARRAY[]::uuid[]
   WHERE id = p_pr_id;

  RETURN QUERY SELECT
    true, v_pr.id, 0, ARRAY[]::uuid[], v_base.is_default;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- Y con eso ya se puede soltar el overlay
-- ═══════════════════════════════════════════════════════════════════
-- `dataset_branch_rows` tenía **0 filas**: el Lazy-COW nunca se llenó. Ninguna función
-- la referencia ya.

DROP TABLE IF EXISTS public.dataset_branch_rows;
