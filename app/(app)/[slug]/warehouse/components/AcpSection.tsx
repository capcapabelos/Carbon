// app/(app)/[slug]/warehouse/components/AcpSection.tsx
// "ACP" (Access Control Policies) section — reused as a tab in ItemDetail,
// SchemaDetail and CatalogDetail: which row/masking/projection/join
// policies apply to THIS entity, what they specify, which roles they're
// dedicated to, and which are excluded. Read-only here on purpose — the
// real editing surface is Governance → Access Control Policies
// (app/(app)/[slug]/catalog/governance/access-control-policies/), which
// "New policy" links straight to; this section exists so a policy is
// visible from the object it governs, not just from the central registry.
//
// Same "visual-only for this pass" discipline as the rest of this session's
// governance work — the entity ids in Warehouse are real (Supabase-backed),
// but Access Control Policies is still a local-state screen with its own
// fictional securable catalog, so there's no real id to match against.
// Seed rows here are per-entity-KIND examples (labelled generically, not
// tied to this item's actual columns) rather than a lookup by real id — the
// same posture as ItemPermissionsTab.tsx's grants. Reuses the governance
// screen's own type vocabulary (POLICY_TYPE_LABEL, AccessPolicyType) so the
// two surfaces never drift into describing "row policy" differently.
'use client';

import { useRouter } from 'next/navigation';
import { Button } from '@carbon/react';
import { Add } from '@carbon/icons-react';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import { POLICY_TYPE_LABEL, type AccessPolicyType } from '@/app/(app)/[slug]/catalog/governance/access-control-policies/types';
import styles from '../warehouse.module.css';

export type AcpEntityKind = 'dataset' | 'schema' | 'catalog' | 'connection';

const ENTITY_KIND_LABEL: Record<AcpEntityKind, string> = {
  dataset: 'table',
  schema: 'schema',
  catalog: 'database',
  connection: 'connection',
};

const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner', admin: 'Admin', editor: 'Editor', viewer: 'Viewer', guest: 'Guest',
};

function roleList(keys: string[]): string {
  if (keys.length === 0) return 'Everyone';
  return keys.map((k) => ROLE_LABEL[k] ?? k).join(', ');
}

interface AcpPolicyRow {
  id: string;
  name: string;
  type: AccessPolicyType;
  specification: string;
  targetRoles: string[];
  exceptRoles: string[];
}

function seedForEntity(kind: AcpEntityKind): AcpPolicyRow[] {
  if (kind === 'dataset') {
    return [
      { id: 'acp-ds-1', name: 'Regional access', type: 'row', specification: "region = current_region()", targetRoles: ['viewer', 'guest'], exceptRoles: ['owner', 'admin'] },
      { id: 'acp-ds-2', name: 'Mask contact info', type: 'masking', specification: 'email → redact', targetRoles: [], exceptRoles: ['owner', 'admin'] },
    ];
  }
  if (kind === 'schema') {
    return [
      { id: 'acp-sc-1', name: 'Exclude archived records', type: 'row', specification: "status <> 'archived' — applies to every table in this schema", targetRoles: [], exceptRoles: ['owner', 'admin'] },
      { id: 'acp-sc-2', name: 'No cross-schema joins', type: 'join', specification: 'deny · any table outside this schema', targetRoles: ['guest'], exceptRoles: [] },
    ];
  }
  if (kind === 'connection') {
    return [
      { id: 'acp-conn-1', name: 'Restrict credential access', type: 'row', specification: 'only Owner/Admin may view or rotate this connection\'s credentials', targetRoles: ['owner', 'admin'], exceptRoles: [] },
    ];
  }
  return [
    { id: 'acp-cat-1', name: 'Catalog-wide masking baseline', type: 'masking', specification: 'email / ssn / phone → hash — inherited by every schema and table', targetRoles: [], exceptRoles: ['owner', 'admin'] },
    { id: 'acp-cat-2', name: 'External sharing review', type: 'join', specification: 'require_approval · any join leaving this database', targetRoles: [], exceptRoles: [] },
  ];
}

interface AcpSectionProps {
  entityKind: AcpEntityKind;
  entityName: string;
}

export default function AcpSection({ entityKind, entityName }: AcpSectionProps) {
  const router = useRouter();
  const slug = useWorkspaceSlug();
  const policies = seedForEntity(entityKind);

  return (
    <div className={styles.permWrap}>
      <div className={styles.permHeaderRow}>
        <p className={styles.sectionLabel}>
          {policies.length} polic{policies.length === 1 ? 'y' : 'ies'} · Access Control Policies (ACP)
        </p>
        <Button
          kind="primary"
          size="sm"
          renderIcon={Add}
          onClick={() => router.push(buildWorkspacePath(slug, '/catalog/governance/access-control-policies'))}
        >
          New policy
        </Button>
      </div>

      {policies.length === 0 ? (
        <p className={styles.emptyHint}>No access control policies target this {ENTITY_KIND_LABEL[entityKind]} yet.</p>
      ) : (
        <div className={styles.plainTableWrap}>
          <table className={styles.plainTable}>
            <thead>
              <tr>
                <th>Policy</th>
                <th>Type</th>
                <th>Specification</th>
                <th>Dedicated roles</th>
                <th>Excluded roles</th>
              </tr>
            </thead>
            <tbody>
              {policies.map((p) => (
                <tr key={p.id}>
                  <td className={styles.plainTableEmph}>{p.name}</td>
                  <td>{POLICY_TYPE_LABEL[p.type]}</td>
                  <td className={styles.plainTableMuted}>{p.specification}</td>
                  <td className={styles.plainTableMuted}>{roleList(p.targetRoles)}</td>
                  <td className={styles.plainTableMuted}>{p.exceptRoles.length ? roleList(p.exceptRoles) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className={styles.emptyHint}>
        Named &quot;{entityName}&quot; — manage or add policies for it from Governance → Access Control Policies.
      </p>
    </div>
  );
}
