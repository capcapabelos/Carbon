-- 20261256 · D·3 — soltar las RPC que sólo existen para el plano de datos de Postgres.
--
-- Contexto: docs/architecture/legacy-plane-removal.md §D·3.
--
-- El trinquete `check:dataset-rows-seam` NO ve estas funciones: viven DENTRO de
-- Postgres, así que ningún fichero del repo las delata. Son el último sitio donde el
-- plano legacy se escribe sin que el seam se entere.
--
-- Se sueltan dos familias, las dos con uso nulo o anecdótico:
--
--   ① SDK v1 TRANSACCIONAL (`sdk_dataset_transactions` = 5 filas)
--      El protocolo open/append/commit metía lotes en `dataset_rows` y asignaba el
--      `row_index` atómicamente. Su equivalente nativo necesita staging-append
--      (bufferizar lotes → UN snapshot al commit), igual que `ingest.stream`: es de la
--      spec del plano Iceberg. Los endpoints Node ya responden 410.
--
--   ② EL OVERLAY DE BRANCHES (`dataset_branch_rows` = 0 filas)
--      El Lazy-COW de filas por branch NUNCA se llenó. `reap_archived_branch_overlays`
--      no tiene nada que segar.
--
-- ⚠️ LO QUE **NO** SE TOCA, y es el matiz que importa: **branches y PRs no son una
-- feature del plano de datos.** Versionan CELDAS DE NOTEBOOK y tienen UI viva (el tab
-- de Jupyter: BranchSelector, PullRequestsView, el diff de celdas…). `open_pull_request`,
-- `close_pull_request`, `reopen_pull_request`, `archive_workspace_branch` y
-- `reap_old_closed_prs` no mencionan el plano y SE QUEDAN.
--
-- Quedan para un paso posterior las TRES funciones MIXTAS —`create_workspace_branch`,
-- `compute_pr_diff` y `merge_pull_request`—, que mezclan celdas de notebook (se quedan)
-- con el overlay de filas (se va). Hay que reescribirlas quitándoles sólo la parte de
-- filas ANTES de poder soltar `dataset_branch_rows`: una función PL/pgSQL resuelve sus
-- tablas en ejecución, así que soltar la tabla primero rompería el PR de notebooks.

-- ① SDK v1 transaccional sobre el plano de datos
DROP FUNCTION IF EXISTS public.sdk_append_dataset_rows(uuid, uuid, jsonb);
DROP FUNCTION IF EXISTS public.sdk_commit_dataset_transaction(uuid, uuid);
DROP FUNCTION IF EXISTS public.sdk_commit_dataset_transaction_v2(uuid, uuid, jsonb);
DROP FUNCTION IF EXISTS public.sdk_abort_dataset_transaction(uuid, uuid);
DROP FUNCTION IF EXISTS public.sdk_open_branch_transaction(uuid, uuid, uuid, text);
DROP FUNCTION IF EXISTS public.sdk_commit_branch_transaction(uuid, uuid);

-- ② El segador del overlay de branches (0 filas que segar)
DROP FUNCTION IF EXISTS public.reap_archived_branch_overlays(integer);
DROP FUNCTION IF EXISTS public.reap_archived_branch_overlays();

COMMENT ON TABLE public.dataset_branch_rows IS
  'EN RETIRADA (D·3) — overlay Lazy-COW de filas por branch. Nunca se llenó (0 filas). '
  'Se suelta en cuanto create_workspace_branch / compute_pr_diff / merge_pull_request '
  'dejen de referenciarla; hasta entonces soltarla rompería el PR de notebooks.';
