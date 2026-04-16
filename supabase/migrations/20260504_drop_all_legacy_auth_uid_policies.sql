-- ═══════════════════════════════════════════════════════════════════
-- Drop all remaining legacy `auth.uid()` policies.
-- ═══════════════════════════════════════════════════════════════════
--
-- Context:
--   These policies predate the Clerk migration and compare
--   `auth.uid()` (Supabase-native, returns uuid) against user_id text.
--   Under Clerk the JWT `sub` is `user_XXXXXXXXXXXXXXX` — not a valid
--   uuid — so the implicit cast fails with SQLSTATE 22P02. Because
--   Postgres short-circuits the ENTIRE query on ANY policy error, this
--   blocks even reads that a later workspace-based policy would allow.
--
-- Strategy:
--   Drop every legacy policy. Tables split into two buckets:
--
--   A. Tables that ALREADY have a `_workspace` (or workspace-equivalent)
--      policy → dropping legacy leaves the workspace-scoped policy as
--      the single source of truth. Fully transparent to the app.
--
--   B. Tables without a workspace replacement → dropping legacy leaves
--      NO policy for the `authenticated` role. Workers continue to work
--      because they use `service_role` (bypasses RLS). User-facing
--      reads via `supabaseRLS` return empty rows (fail-closed).
--
--      If any app surface depended on the legacy policy via the RLS
--      client, it will start returning empty — add a workspace policy
--      for that specific table and redeploy. That is the correct
--      security posture (default-deny beats "fails with 22P02").
-- ═══════════════════════════════════════════════════════════════════

-- ── GROUP A — has `_workspace` replacement ─────────────────────────
DROP POLICY IF EXISTS "ciro_conv_insert"                ON ciro_conversations;
DROP POLICY IF EXISTS "ciro_conv_select"                ON ciro_conversations;
DROP POLICY IF EXISTS "dataset_rows_delete_own"         ON dataset_rows;
DROP POLICY IF EXISTS "dataset_rows_insert_own"         ON dataset_rows;
DROP POLICY IF EXISTS "dataset_rows_select_own"         ON dataset_rows;
DROP POLICY IF EXISTS "dataset_rows_update_own"         ON dataset_rows;
DROP POLICY IF EXISTS "dataset_rows_owner_access"       ON dataset_rows;
DROP POLICY IF EXISTS "dataset_transactions_delete_own" ON dataset_transactions;
DROP POLICY IF EXISTS "dataset_transactions_insert_own" ON dataset_transactions;
DROP POLICY IF EXISTS "dataset_transactions_select_own" ON dataset_transactions;
DROP POLICY IF EXISTS "dataset_transactions_update_own" ON dataset_transactions;
DROP POLICY IF EXISTS "graph_explorer_insert"           ON graph_explorer;
DROP POLICY IF EXISTS "graph_explorer_select"           ON graph_explorer;
DROP POLICY IF EXISTS "graph_explorer_update"           ON graph_explorer;
DROP POLICY IF EXISTS "graph_import_runs_insert"        ON graph_import_runs;
DROP POLICY IF EXISTS "graph_import_runs_select"        ON graph_import_runs;
DROP POLICY IF EXISTS "graph_import_runs_update"        ON graph_import_runs;

-- ── GROUP B — no workspace replacement (default-deny after drop) ───
DROP POLICY IF EXISTS "Users can view their own business profile summary" ON business_profiles_summary;
DROP POLICY IF EXISTS "Users can view own action logs"                    ON canvas_action_log;
DROP POLICY IF EXISTS "Users can view own intents"                        ON canvas_intents;
DROP POLICY IF EXISTS "Users can create their own chat sessions."         ON chat_sessions;
DROP POLICY IF EXISTS "Users can view their own chat sessions."           ON chat_sessions;
DROP POLICY IF EXISTS "ciro_sessions_delete"                              ON ciro_chat_sessions;
DROP POLICY IF EXISTS "ciro_sessions_insert"                              ON ciro_chat_sessions;
DROP POLICY IF EXISTS "ciro_sessions_select"                              ON ciro_chat_sessions;
DROP POLICY IF EXISTS "ciro_sessions_update"                              ON ciro_chat_sessions;
DROP POLICY IF EXISTS "Users can manage their own chats"                  ON ciro_chats;
DROP POLICY IF EXISTS "Users can view own proactive messages"             ON ciro_proactive_messages;
DROP POLICY IF EXISTS "Users can view their own data_signals"             ON data_signals;
DROP POLICY IF EXISTS "Users can view their own insights"                 ON discovered_insights;
DROP POLICY IF EXISTS "Users can update their own insights"               ON discovered_insights;
DROP POLICY IF EXISTS "Users can view their own entity_graph"             ON entity_graph;
DROP POLICY IF EXISTS "Users can insert own mutations"                    ON net_mutations;
DROP POLICY IF EXISTS "Users can read own mutations"                      ON net_mutations;
DROP POLICY IF EXISTS "Los usuarios pueden ver sus propios workflows"     ON proposed_workflows;
DROP POLICY IF EXISTS "Usuarios ven sus propios workflows"                ON proposed_workflows;
DROP POLICY IF EXISTS "Ver todo temporal"                                 ON proposed_workflows;
DROP POLICY IF EXISTS "Permitir crear workflows"                          ON proposed_workflows;
