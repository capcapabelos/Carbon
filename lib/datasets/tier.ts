// ─────────────────────────────────────────────────────────────────
// lib/datasets/tier.ts
// ─────────────────────────────────────────────────────────────────
// Single source of truth for a dataset's MEDALLION TIER — the axis of
// QUALITY / MATURITY (bronze → silver → gold). Orthogonal to
// `WarehouseKind` (lib/datasets/warehouse-kind.ts), which is the axis of
// SHAPE (table / volume / unstructured).
//
// A dataset can be UNTIERED (tier = null): that is the NORMAL state of a
// freshly ingested dataset (green in the Warehouse). The medallion only
// applies once the USER opts a table in — by naming it `bronze_*` /
// `silver_*` / `gold_*` via SQL (ALTER TABLE … RENAME / CREATE TABLE AS).
// The name prefix is the user's GESTURE; the parsed value is stamped onto
// the `datasets.tier` column, which stays the SSOT everything consumes
// (badge, color, policy, inheritance) — so we never re-parse names at read
// time and the naming convention can't drift from what's governed.
//
// Key distinction from WarehouseKind: `kind` is DERIVED (never stored,
// never changes). `tier` is STORED (column `datasets.tier`, nullable)
// because it is MUTABLE STATE — promotion IS the change of this field.
//
//   null    — untiered / normal. Raw ingested dataset. Green.
//   bronze  — raw copy opted into the medallion. Append-only, reproducible.
//   silver  — cleaned, validated, conformed. Enterprise view of the entity.
//   gold    — curated, business-ready. Consumed by apps, ML, BI.
// ─────────────────────────────────────────────────────────────────

export type DatasetTier = 'bronze' | 'silver' | 'gold';

/** Ascending maturity order — index doubles as the promotion rank. */
export const TIER_ORDER: readonly DatasetTier[] = ['bronze', 'silver', 'gold'] as const;

export interface TierMeta {
  /** Human label, e.g. "Bronze". */
  label: string;
  /** Brand color of the tier. For `kind='table'` items this colors the
   *  table icon in the Warehouse tree (untiered tables keep the default
   *  green). Provisional — tuned against the dark surface canon. */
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
    description: 'Copia cruda del origen dentro del medallion. Append-only, reproducible.',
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

/** Prefijos de nombre que marcan la capa medallion (convención Databricks). */
const TIER_NAME_PREFIX: Record<DatasetTier, RegExp> = {
  bronze: /^bronze_/i,
  silver: /^silver_/i,
  gold: /^gold_/i,
};

/** Type guard for a concrete tier (the DB/wire string). Excludes null. */
export function isTier(v: unknown): v is DatasetTier {
  return v === 'bronze' || v === 'silver' || v === 'gold';
}

/** Normalize a DB/wire value to a tier OR null (untiered/normal). Anything
 *  unrecognized (null, empty, legacy, typo) is treated as UNTIERED — the
 *  normal state, NOT a silent bronze. This is the primary accessor. */
export function tierOrNull(v: unknown): DatasetTier | null {
  return isTier(v) ? v : null;
}

/** Derive the tier a table name implies by its prefix, or null when it
 *  carries no recognized prefix (→ untiered/normal). This is how the SQL
 *  gesture (`… RENAME TO bronze_x`) becomes the stamped tier. */
export function tierFromName(name: string | null | undefined): DatasetTier | null {
  if (!name) return null;
  for (const t of TIER_ORDER) {
    if (TIER_NAME_PREFIX[t].test(name)) return t;
  }
  return null;
}

/** Maturity rank of a tier (0 = bronze … 2 = gold). Untiered is below all. */
export function tierRank(t: DatasetTier): number {
  return TIER_META[t].rank;
}

/** Rank that orders untiered (null) below bronze. For gating comparisons. */
export function tierRankOrBase(t: DatasetTier | null): number {
  return t ? TIER_META[t].rank : -1;
}

/** The next tier up the ladder. Untiered (null) promotes into bronze;
 *  gold is the top (→ null, nothing above). */
export function nextTier(t: DatasetTier | null): DatasetTier | null {
  if (t === null) return 'bronze';
  return TIER_ORDER[tierRank(t) + 1] ?? null;
}

/** Canonical promotion rule — only a single step up the ladder (untiered→
 *  bronze→silver→gold). Skipping a layer is disallowed by the medallion
 *  canon: data must pass through silver before gold. */
export function canPromote(from: DatasetTier | null, to: DatasetTier): boolean {
  return tierRank(to) === tierRankOrBase(from) + 1;
}

/** Inheritance default for a derived dataset (pipeline output): the highest
 *  tier among its inputs, or null (untiered) if none carry a tier — a
 *  derivation of normal data stays normal; it doesn't invent bronze. The
 *  pipeline can override explicitly. */
export function inheritedTier(inputs: readonly (DatasetTier | null)[]): DatasetTier | null {
  let hi: DatasetTier | null = null;
  for (const t of inputs) {
    if (t && tierRankOrBase(t) > tierRankOrBase(hi)) hi = t;
  }
  return hi;
}
