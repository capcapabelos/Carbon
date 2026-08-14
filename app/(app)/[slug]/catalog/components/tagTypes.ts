// app/(app)/[slug]/catalog/components/tagTypes.ts
// Local status→Tag-color maps, same convention as the rest of the repo
// (e.g. BuildView.tsx's STATUS_TAG_TYPE) — colocated per-concern rather
// than a shared enum. No "governed"/"deprecated" pair existed anywhere in
// the repo yet; this establishes one consistent with the palette already
// in use elsewhere (green=healthy, red=error/destructive, cool-gray=neutral).
import type { CarbonTagType, GovernanceStatus, TableKind, TagAssignee } from '../types';
import type { WorkspaceRole } from '@/lib/hooks/useWorkspaceRole';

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

/** Carbon's own palette — no custom hex. The tag creation modal no longer
 *  exposes color as an input (see TagFormModal.tsx); `pickColorForId`
 *  assigns one deterministically so the Tags table still reads at a
 *  glance without asking the user to pick one. */
export const TAG_COLOR_OPTIONS: CarbonTagType[] = [
  'gray',
  'cool-gray',
  'blue',
  'cyan',
  'teal',
  'green',
  'purple',
  'red',
];

/** Same id → same color, every time — a stable hash over TAG_COLOR_OPTIONS,
 *  not a random pick, so a tag's color doesn't change across renders/edits
 *  that don't touch the name. */
export function pickColorForId(id: string): CarbonTagType {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return TAG_COLOR_OPTIONS[hash % TAG_COLOR_OPTIONS.length];
}

/** The role half of TagFormModal's combined "roles or groups" picker —
 *  same workspace roles as everywhere else (lib/hooks/useWorkspaceRole.ts),
 *  not a parallel enum invented for this feature. */
const ROLE_LABEL: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  editor: 'Editor',
  viewer: 'Viewer',
  guest: 'Guest',
};

export const ASSIGNABLE_ROLES: TagAssignee[] = (Object.keys(ROLE_LABEL) as WorkspaceRole[]).map((role) => ({
  id: `role:${role}`,
  label: ROLE_LABEL[role],
  kind: 'role',
}));
