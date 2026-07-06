// ─────────────────────────────────────────────────────────────────
// lib/datasets/tier.ts
// ─────────────────────────────────────────────────────────────────
// Single source of truth for a dataset's MEDALLION TIER — the axis of
// QUALITY / MATURITY (bronze → silver → gold). Orthogonal to
// `WarehouseKind` (lib/datasets/warehouse-kind.ts), which is the axis of
// SHAPE (table / volume / unstructured).
//
// Key distinction from WarehouseKind: `kind` is DERIVED (never stored,
// never changes — it's a function of the data's shape). `tier` is STORED
// (column `datasets.tier`) because it is MUTABLE STATE — promotion
// bronze→silver→gold IS the change of this field.
//
//   bronze  — raw from the source. Append-only, reproducible. Not cleaned.
//   silver  — cleaned, validated, conformed. Enterprise view of the entity.
//   gold    — curated, business-ready. Consumed by apps, ML, BI.
//
// Promotion between tiers is a PIPELINE (with quality gates), not an
// arbitrary manual flag. This module only defines the type, its visual
// identity (color) and its ordering — the semantics of "how you promote"
// live in the pipeline layer.
// ─────────────────────────────────────────────────────────────────

export type DatasetTier = 'bronze' | 'silver' | 'gold';

/** Ascending maturity order — index doubles as the promotion rank. */
export const TIER_ORDER: readonly DatasetTier[] = ['bronze', 'silver', 'gold'] as const;

export interface TierMeta {
  /** Human label, e.g. "Bronze". */
  label: string;
  /** Brand color of the tier. For `kind='table'` items this colors the
   *  table icon in the Warehouse tree (see WarehouseTab). Provisional —
   *  tuned against the dark surface canon at render time. */
  color: string;
  /** 0,1,2 — maturity rank, used by promotion gates. */
  rank: number;
  /** Tooltip / one-line semantics. */
  description: string;
}

export const TIER_META: Record<DatasetTier, TierMeta> = {
  bronze: {
    label: 'Bronze',
    color: '#B87333',
    rank: 0,
    description: 'Datos crudos del origen, sin limpiar. Append-only, reproducibles.',
  },
  silver: {
    label: 'Silver',
    color: '#AAB4BE',
    rank: 1,
    description: 'Limpio, validado, conformado. Vista empresarial de la entidad.',
  },
  gold: {
    label: 'Gold',
    color: '#D4AF37',
    rank: 2,
    description: 'Curado y listo para consumo: apps, ML, BI.',
  },
};

/** Every dataset lands here on ingestion — the source of all reprocessing. */
export const DEFAULT_TIER: DatasetTier = 'bronze';

/** Type guard for the DB/wire string. */
export function isTier(v: unknown): v is DatasetTier {
  return v === 'bronze' || v === 'silver' || v === 'gold';
}

/** Defensive normalizer for values read from the DB or wire — anything
 *  unrecognized (null, legacy rows, typo) falls back to bronze. */
export function asTier(v: unknown): DatasetTier {
  return isTier(v) ? v : DEFAULT_TIER;
}

/** Maturity rank of a tier (0 = bronze … 2 = gold). */
export function tierRank(t: DatasetTier): number {
  return TIER_META[t].rank;
}

/** The next tier up, or null if already gold. */
export function nextTier(t: DatasetTier): DatasetTier | null {
  return TIER_ORDER[tierRank(t) + 1] ?? null;
}

/** Canonical promotion rule — only a single step up the ladder.
 *  Skipping a layer (bronze→gold) is disallowed by the medallion canon:
 *  data must pass through silver (cleaned) before gold (curated). */
export function canPromote(from: DatasetTier, to: DatasetTier): boolean {
  return tierRank(to) === tierRank(from) + 1;
}

/** Inheritance default for a derived dataset (pipeline output): the
 *  highest tier among its inputs. An output is only as trustworthy as
 *  its least-processed input… but we keep the *max* so a join of a gold
 *  and a silver doesn't silently demote to bronze — the pipeline can
 *  override explicitly. Empty inputs → bronze. */
export function inheritedTier(inputs: readonly DatasetTier[]): DatasetTier {
  if (inputs.length === 0) return DEFAULT_TIER;
  return inputs.reduce((hi, t) => (tierRank(t) > tierRank(hi) ? t : hi), DEFAULT_TIER);
}
