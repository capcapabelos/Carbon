// app/(app)/[slug]/catalog/components/tagTypes.ts
// Local status→Tag-color maps, same convention as the rest of the repo
// (e.g. BuildView.tsx's STATUS_TAG_TYPE) — colocated per-concern rather
// than a shared enum. No "governed"/"deprecated" pair existed anywhere in
// the repo yet; this establishes one consistent with the palette already
// in use elsewhere (green=healthy, red=error/destructive, cool-gray=neutral).
import type { GovernanceStatus, TableKind } from '../types';

type CarbonTagType = 'green' | 'red' | 'cool-gray' | 'blue' | 'cyan' | 'purple' | 'teal' | 'gray';

export const GOVERNANCE_TAG_TYPE: Record<GovernanceStatus, CarbonTagType> = {
  governed: 'green',
  unclassified: 'cool-gray',
  deprecated: 'red',
};

export const GOVERNANCE_LABEL: Record<GovernanceStatus, string> = {
  governed: 'Governed',
  unclassified: 'Unclassified',
  deprecated: 'Deprecated',
};

export const KIND_TAG_TYPE: Record<TableKind, CarbonTagType> = {
  table: 'blue',
  view: 'purple',
};

export const KIND_LABEL: Record<TableKind, string> = {
  table: 'Table',
  view: 'View',
};
