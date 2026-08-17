// app/(app)/[slug]/catalog/governance/access-control-policies/types.ts
// Local, visual-only vocabulary for the Access Control Policies screen —
// NOT imported from lib/governance/policy.ts on purpose, same isolation as
// the rest of app/(app)/[slug]/catalog (Tags, this screen's sibling, keeps
// its own CatalogTagDef rather than reading a DB type). Nothing here is
// persisted; see seedData.ts for the local state this screen starts from.

export type AccessPolicyType = 'row' | 'masking' | 'projection' | 'join';

export const POLICY_TYPE_LABEL: Record<AccessPolicyType, string> = {
  row: 'Row policy',
  masking: 'Masking policy',
  projection: 'Projection policy',
  join: 'Join policy',
};

export const POLICY_TYPE_DESCRIPTION: Record<AccessPolicyType, string> = {
  row: 'Restricts which rows a query can see, with a boolean predicate.',
  masking: 'Hides or transforms a specific column’s values.',
  projection: 'Restricts which columns a query is allowed to select at all.',
  join: 'Restricts or flags joins between this object and another, to prevent re-identification.',
};

export type SecurableKind = 'catalog' | 'schema' | 'dataset';

export const SECURABLE_KIND_LABEL: Record<SecurableKind, string> = {
  catalog: 'Catalog',
  schema: 'Schema',
  dataset: 'Table / view',
};

export interface SecurableRef {
  kind: SecurableKind;
  id: string;
}

// ── Per-type content shapes ─────────────────────────────────────────────

export interface RowPolicyContent {
  /** Boolean predicate, e.g. `country = 'US'`. */
  predicate: string;
  exceptRoles: string[];
}

export type MaskingMode = 'null' | 'redact' | 'hash' | 'expression';

export interface MaskingPolicyContent {
  column: string;
  masking: MaskingMode;
  expression: string;
  exceptRoles: string[];
}

export interface ProjectionPolicyContent {
  mode: 'allow' | 'deny';
  columns: string[];
  exceptRoles: string[];
}

export type JoinMode = 'deny' | 'require_approval';

export interface JoinPolicyContent {
  mode: JoinMode;
  /** `'*'` = any other object. Otherwise the id of the other dataset. */
  withDataset: string;
  onColumns: string[];
  reason: string;
  exceptRoles: string[];
}

export type PolicyContentByType = {
  row: RowPolicyContent;
  masking: MaskingPolicyContent;
  projection: ProjectionPolicyContent;
  join: JoinPolicyContent;
};

interface AccessControlPolicyBase {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  securable: SecurableRef;
  /** Roles this policy is scoped to. Empty = every role is subject to it
   *  (the common case) — non-empty narrows enforcement to just these roles,
   *  independent of the per-type `content.exceptRoles` (which instead
   *  carves out roles that are EXEMPT). The two lists answer different
   *  questions: "who does this apply to" vs. "who is let off the hook". */
  targetRoles: string[];
  createdBy: string;
  createdAt: string;
}

// A real discriminated union (not a generic interface) — checking
// `policy.type === 'row'` needs to narrow `policy.content` to
// `RowPolicyContent` for both PolicyFormModal's initial-value destructuring
// and AccessControlPoliciesClient's contentSummary(); a generic
// `AccessControlPolicy<T>` doesn't give TS enough to narrow on.
export type AccessControlPolicy =
  | (AccessControlPolicyBase & { type: 'row'; content: RowPolicyContent })
  | (AccessControlPolicyBase & { type: 'masking'; content: MaskingPolicyContent })
  | (AccessControlPolicyBase & { type: 'projection'; content: ProjectionPolicyContent })
  | (AccessControlPolicyBase & { type: 'join'; content: JoinPolicyContent });

// Plain `Omit<AccessControlPolicy, K>` collapses the union — `Pick`/`Omit`
// index into `keyof T` over the whole union, so `type` and `content` widen
// to the full union each, decoupled from each other. `T extends any ? … :
// never` forces the conditional to distribute member-by-member instead, so
// the (type, content) pairing survives. Needed for PolicyFormModal's
// onSubmit payload — a fresh policy has no id/createdBy/createdAt yet.
type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;
export type NewAccessControlPolicy = DistributiveOmit<AccessControlPolicy, 'id' | 'createdBy' | 'createdAt'>;

/** A flattened, pickable object from the seed catalog — the "attach to" target. */
export interface SecurableOption {
  securable: SecurableRef;
  /** Own name only — "customers". */
  label: string;
  /** Breadcrumb — "ecommerce_prod / customers / customers". */
  path: string;
  /** Column names, only populated for `dataset` — what the masking/projection
   *  column pickers offer. */
  columns: string[];
}
