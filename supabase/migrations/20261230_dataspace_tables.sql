-- ═══════════════════════════════════════════════════════════════════
-- 20261230_dataspace_tables.sql
--
-- Dataspaces (Gaia-X/IDSA sobre EDC) — Fase 3 Iteración 2.
-- Estado workspace-scoped del módulo conector: mapea ids de EDC ↔ datasets
-- de Carbon. El endpoint del conector va por env; el partner por credencial
-- (user_credentials service_type 'edc'). Estas tablas guardan QUÉ publicó y
-- QUÉ consume cada workspace.
--
--   dataspace_assets     — datasets publicados como Asset EDC (provider side)
--   dataspace_transfers  — negociaciones/transferencias en curso (consumer side)
--
-- RLS: tenancy por workspace vía user_workspace_ids() (mirrors cdc_syncs).
-- Idempotente (IF [NOT] EXISTS / DROP IF EXISTS).
-- Rollback: DROP TABLE IF EXISTS public.dataspace_transfers, public.dataspace_assets CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- dataspace_assets — lo que este workspace ofrece al dataspace
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.dataspace_assets (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  dataset_id           text,                                   -- dataset Carbon origen (opcional)
  edc_asset_id         text        NOT NULL,                   -- @id del Asset en el conector
  edc_policy_id        text,
  edc_contract_def_id  text,
  name                 text,

  config               jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_by           text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dataspace_assets_workspace_recent
  ON public.dataspace_assets(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dataspace_assets_edc_asset
  ON public.dataspace_assets(edc_asset_id);

DROP TRIGGER IF EXISTS dataspace_assets_set_updated_at ON public.dataspace_assets;
CREATE TRIGGER dataspace_assets_set_updated_at
  BEFORE UPDATE ON public.dataspace_assets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ──────────────────────────────────────────────────────────────────
-- dataspace_transfers — lo que este workspace consume (o empuja)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.dataspace_transfers (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  direction            text        NOT NULL DEFAULT 'in'
                       CHECK (direction IN ('in','out')),
  counterparty         text,                                   -- counterPartyAddress (DSP del partner)
  asset_id             text,                                   -- asset negociado

  edc_negotiation_id   text,
  edc_agreement_id     text,
  edc_transfer_id      text,

  -- Espejo del estado EDC (avanzado por el edc-sync-worker, Iteración 3).
  -- NEGOTIATING → (agreement) → TRANSFERRING → COMPLETED / TERMINATED.
  state                text        NOT NULL DEFAULT 'NEGOTIATING',
  target_dataset_id    text,                                   -- dónde aterriza (Fase 4)
  error                text,

  -- Lo que el worker necesita para avanzar sin re-pedirlo:
  -- { counterPartyId, protocol, offerId, transferType, dataDestination }
  config               jsonb       NOT NULL DEFAULT '{}'::jsonb,

  created_by           text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dataspace_transfers_workspace_recent
  ON public.dataspace_transfers(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dataspace_transfers_workspace_state
  ON public.dataspace_transfers(workspace_id, state);

DROP TRIGGER IF EXISTS dataspace_transfers_set_updated_at ON public.dataspace_transfers;
CREATE TRIGGER dataspace_transfers_set_updated_at
  BEFORE UPDATE ON public.dataspace_transfers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ──────────────────────────────────────────────────────────────────
-- RLS — workspace tenancy (mirrors cdc_syncs)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.dataspace_assets    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dataspace_transfers ENABLE ROW LEVEL SECURITY;

-- dataspace_assets
DROP POLICY IF EXISTS dataspace_assets_select ON public.dataspace_assets;
CREATE POLICY dataspace_assets_select ON public.dataspace_assets FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS dataspace_assets_insert ON public.dataspace_assets;
CREATE POLICY dataspace_assets_insert ON public.dataspace_assets FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS dataspace_assets_update ON public.dataspace_assets;
CREATE POLICY dataspace_assets_update ON public.dataspace_assets FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS dataspace_assets_delete ON public.dataspace_assets;
CREATE POLICY dataspace_assets_delete ON public.dataspace_assets FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- dataspace_transfers
DROP POLICY IF EXISTS dataspace_transfers_select ON public.dataspace_transfers;
CREATE POLICY dataspace_transfers_select ON public.dataspace_transfers FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS dataspace_transfers_insert ON public.dataspace_transfers;
CREATE POLICY dataspace_transfers_insert ON public.dataspace_transfers FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS dataspace_transfers_update ON public.dataspace_transfers;
CREATE POLICY dataspace_transfers_update ON public.dataspace_transfers FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS dataspace_transfers_delete ON public.dataspace_transfers;
CREATE POLICY dataspace_transfers_delete ON public.dataspace_transfers FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 2 tablas: dataspace_assets (publicados) + dataspace_transfers (consumos).
-- Workspace scoping directo (FK) + RLS vía user_workspace_ids() (4 policies c/u).
-- El worker (Iteración 3) avanza dataspace_transfers.state con los ids EDC.
-- Idempotente. Rollback en el header.
-- ═══════════════════════════════════════════════════════════════════
