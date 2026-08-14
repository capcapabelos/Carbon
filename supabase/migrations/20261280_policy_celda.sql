-- ═══════════════════════════════════════════════════════════════════
-- F·2 · POLÍTICA DE CELDA — `row_filter` y `column_mask`
--
-- Los siete tipos que había gobiernan el CICLO DE VIDA y la SALIDA del dato
-- (retención, expiración, compactación, huérfanos, egress, tier). Ninguno decide
-- **qué ve un principal dentro de una tabla**. Estos dos sí, y son el vocabulario
-- que usa la industria: un predicado que restringe FILAS y una máscara que tapa
-- COLUMNAS.
--
-- ⚠️ Sin esta migración el modelo de TS **compila y falla en runtime**:
-- `policies_type_check` sella los siete valores viejos, así que insertar una
-- política de celda revienta al escribir, no al construir. Por eso el test
-- `policy.test.ts › los tipos del CHECK de la migración están declarados` existe:
-- es lo que ata los dos vocabularios.
--
-- ── Lo que esta migración NO hace, a propósito ──────────────────────
-- No crea ninguna política. Un `row_filter` mal escrito **cierra** (el aplicador
-- falla cerrado), así que sembrar ejemplos aquí sería sembrar denegaciones en un
-- sistema donde nadie las espera todavía. Las políticas las creará quien tenga
-- `POLICY_CREATE` cuando exista la superficie (F·5).
--
-- Reversible: el `DOWN` restaura el CHECK anterior. Sólo puede fallar si ya hay
-- filas de los tipos nuevos — y entonces DEBE fallar, en vez de borrarlas.
-- ═══════════════════════════════════════════════════════════════════

alter table policies drop constraint if exists policies_type_check;

alter table policies add constraint policies_type_check check (
  type = any (array[
    -- ciclo de vida y salida (los de siempre)
    'retention'::text,
    'snapshot_expiry'::text,
    'compaction'::text,
    'orphan_cleanup'::text,
    'egress'::text,
    'tier_expectation'::text,
    'custom'::text,
    -- ⭐ F·2 · acceso a celda
    'row_filter'::text,
    'column_mask'::text
  ])
);

-- `policy_attachments.policy_type` se copia del padre y no lleva CHECK propio
-- (se comprobó el 2026-08-14: sus únicas restricciones son la PK, las FK y el
-- `securable_kind`). Si algún día lo lleva, hay que ampliarlo aquí también — y
-- este comentario es el aviso.

comment on constraint policies_type_check on policies is
  'Vocabulario de políticas. Ampliado en F·2 con row_filter y column_mask (acceso a celda). Debe coincidir con POLICY_TYPES de lib/governance/policy.ts.';
