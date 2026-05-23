-- ═══════════════════════════════════════════════════════════════════
-- Migration: Twin Native Engine
-- ═══════════════════════════════════════════════════════════════════
--
-- v12.0: Neo4j has been removed from the data pipeline.
-- Only adds the columns/functions that are ACTUALLY USED by the
-- native Supabase twin engine.
--
-- Run in Supabase SQL Editor (or via CLI: supabase db push)
-- ═══════════════════════════════════════════════════════════════════

-- ============================================================================
-- 1. twin_sync_config on object_types
--    Used by TwinSyncConfig UI to persist excluded properties/links.
--    Stores: { excludedPropertyIds: [], excludedLinkTypeIds: [] }
-- ============================================================================

ALTER TABLE object_types ADD COLUMN IF NOT EXISTS twin_sync_config JSONB DEFAULT NULL;

COMMENT ON COLUMN object_types.twin_sync_config IS 'JSON config: {excludedPropertyIds: [], excludedLinkTypeIds: []}';

-- ============================================================================
-- 2. RPC: Cross-type link stats (used by join-schema action)
--    Aggregates object_links by source/target ObjectType
-- ============================================================================

CREATE OR REPLACE FUNCTION twin_cross_type_links(p_user_id TEXT)
RETURNS TABLE (
  src_type_id UUID,
  tgt_type_id UUID,
  link_count BIGINT,
  link_type_names TEXT,
  avg_confidence REAL
)
LANGUAGE sql STABLE
AS $$
  SELECT
    src.object_type_id AS src_type_id,
    tgt.object_type_id AS tgt_type_id,
    count(ol.id) AS link_count,
    string_agg(DISTINCT lt.display_name, ', ') AS link_type_names,
    avg(COALESCE(ol.confidence, 1.0))::REAL AS avg_confidence
  FROM object_links ol
  JOIN objects src ON src.id = ol.source_object_id
  JOIN objects tgt ON tgt.id = ol.target_object_id
  LEFT JOIN link_types lt ON lt.id = ol.link_type_id
  WHERE ol.user_id = p_user_id
    AND src.object_type_id <> tgt.object_type_id
  GROUP BY src.object_type_id, tgt.object_type_id
  ORDER BY link_count DESC;
$$;

-- ============================================================================
-- DONE — That's it. No computed metric columns needed.
-- The twin engine reads structural data (object_types, objects,
-- link_types, object_links) directly. No duplication..
-- ============================================================================
