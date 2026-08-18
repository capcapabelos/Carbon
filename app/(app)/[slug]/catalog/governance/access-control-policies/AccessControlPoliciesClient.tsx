// app/(app)/[slug]/catalog/governance/access-control-policies/AccessControlPoliciesClient.tsx
// Governance › Access Control Policies — define row, masking, projection
// and join policies; see what's active and what objects they're attached
// to. Same chrome as ApiTokensClient.tsx (PlatformSidebar + AppTopBar,
// catalog.module.css) and the same "visual-only for this pass" discipline
// as TagsClient.tsx — local state seeded from seedData.ts, nothing fetched
// or persisted. Wiring this to the real lib/governance/policy.ts entity is
// separate follow-up work.
'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Button,
  Tag,
  DismissibleTag,
  Modal,
  Search,
  Select,
  SelectItem,
  Tabs,
  TabList,
  Tab,
  DataTable,
  Table,
  TableContainer,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
  OverflowMenu,
  OverflowMenuItem,
} from '@carbon/react';
import { Add, Locked, ChevronRight, ApiKey } from '@carbon/icons-react';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import { platformNavHref } from '@/lib/workspace/openInWorkspaceShell';
import AppTopBar from '@/components/workspace-carbon/shared/AppTopBar';
import PlatformSidebar, { PLATFORM_SIDEBAR_WIDTH, PLATFORM_SIDEBAR_WIDTH_COLLAPSED } from '@/components/platform-shell/PlatformSidebar';
import { usePersistedSidebarExpanded } from '@/components/platform-shell/usePersistedSidebarExpanded';
import { SEED_POLICIES, SECURABLE_OPTIONS } from './seedData';
import PolicyFormModal from './PolicyFormModal';
import {
  POLICY_TYPE_LABEL,
  SECURABLE_KIND_LABEL,
  type AccessControlPolicy,
  type AccessPolicyType,
  type NewAccessControlPolicy,
} from './types';
import catalogStyles from '../../catalog.module.css';
import styles from './accessControlPolicies.module.css';

const TOPBAR_ICON_COLOR = '#0F62FE';
const TOPBAR_ICON_BG = '#EDF5FF';

const TYPE_TAG_COLOR: Record<AccessPolicyType, 'blue' | 'purple' | 'teal' | 'magenta'> = {
  row: 'blue', masking: 'purple', projection: 'teal', join: 'magenta',
};

const TYPE_FILTERS: Array<{ value: AccessPolicyType | 'all'; label: string }> = [
  { value: 'all', label: 'All types' },
  { value: 'row', label: POLICY_TYPE_LABEL.row },
  { value: 'masking', label: POLICY_TYPE_LABEL.masking },
  { value: 'projection', label: POLICY_TYPE_LABEL.projection },
  { value: 'join', label: POLICY_TYPE_LABEL.join },
];

type TabId = 'active' | 'objects';

function contentSummary(policy: AccessControlPolicy): string {
  switch (policy.type) {
    case 'row': return policy.content.predicate;
    case 'masking': return `${policy.content.column} → ${policy.content.masking}`;
    case 'projection': return `${policy.content.mode} (${policy.content.columns.length} col${policy.content.columns.length === 1 ? '' : 's'})`;
    case 'join': return `${policy.content.mode} · ${policy.content.withDataset === '*' ? 'any table' : 'specific table'}`;
  }
}

function relativeTime(iso: string): string {
  const sec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return 'Just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function AccessControlPoliciesClient() {
  const router = useRouter();
  const slug = useWorkspaceSlug();
  const [sidebarExpanded, setSidebarExpanded] = usePersistedSidebarExpanded();

  const [policies, setPolicies] = useState<AccessControlPolicy[]>(SEED_POLICIES);
  const [tab, setTab] = useState<TabId>('active');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<AccessPolicyType | 'all'>('all');
  const [objectFilterId, setObjectFilterId] = useState<string | null>(null);
  const [formState, setFormState] = useState<{ mode: 'create' | 'edit'; initial?: AccessControlPolicy } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AccessControlPolicy | null>(null);

  const pathById = useMemo(() => new Map(SECURABLE_OPTIONS.map((o) => [o.securable.id, o.path])), []);
  const objectFilterPath = objectFilterId ? pathById.get(objectFilterId) : null;

  const filteredPolicies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return policies.filter((p) => {
      if (typeFilter !== 'all' && p.type !== typeFilter) return false;
      if (objectFilterId && p.securable.id !== objectFilterId) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [policies, search, typeFilter, objectFilterId]);

  const objectsWithPolicies = useMemo(() => {
    const byObject = new Map<string, { path: string; kind: string; types: Set<AccessPolicyType>; count: number }>();
    for (const p of policies) {
      const existing = byObject.get(p.securable.id);
      const path = pathById.get(p.securable.id) ?? '(unknown object)';
      if (existing) {
        existing.count += 1;
        existing.types.add(p.type);
      } else {
        byObject.set(p.securable.id, { path, kind: p.securable.kind, types: new Set([p.type]), count: 1 });
      }
    }
    return [...byObject.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => a.path.localeCompare(b.path));
  }, [policies, pathById]);

  const existingNames = policies.filter((p) => p.id !== formState?.initial?.id).map((p) => p.name);

  const handleSubmit = (data: NewAccessControlPolicy) => {
    if (formState?.mode === 'edit' && formState.initial) {
      const id = formState.initial.id;
      setPolicies((prev) => prev.map((p) => (p.id === id ? ({ ...p, ...data } as AccessControlPolicy) : p)));
    } else {
      setPolicies((prev) => [
        { ...data, id: `pol-local-${Date.now()}`, createdBy: 'You', createdAt: new Date().toISOString() } as AccessControlPolicy,
        ...prev,
      ]);
    }
    setFormState(null);
  };

  const handleDelete = () => {
    if (!deleteTarget) return;
    setPolicies((prev) => prev.filter((p) => p.id !== deleteTarget.id));
    setDeleteTarget(null);
  };

  const TABS: Array<{ id: TabId; label: string }> = [
    { id: 'active', label: `Active policies (${policies.length})` },
    { id: 'objects', label: `Objects with policies (${objectsWithPolicies.length})` },
  ];
  const selectedTabIndex = TABS.findIndex((t) => t.id === tab);

  return (
    <>
      <PlatformSidebar
        activeId="catalog.governance.access-control-policies"
        expanded={sidebarExpanded}
        onExpandedChange={setSidebarExpanded}
        onNavigate={(id) => {
          const href = platformNavHref(id, slug);
          if (href) router.push(href);
        }}
      />
      <div
        className={catalogStyles.shell}
        style={{ marginInlineStart: sidebarExpanded ? PLATFORM_SIDEBAR_WIDTH : PLATFORM_SIDEBAR_WIDTH_COLLAPSED }}
      >
        <div className={catalogStyles.topBarTint}>
          <AppTopBar
            iconNode={<ApiKey size={24} style={{ color: TOPBAR_ICON_COLOR }} />}
            iconColor={TOPBAR_ICON_COLOR}
            iconBg={TOPBAR_ICON_BG}
            onIconClick={() => router.push(buildWorkspacePath(slug, '/catalog'))}
            content={<span className={catalogStyles.breadcrumb}>Governance / Access Control Policies</span>}
          />
        </div>

        <div className={catalogStyles.body}>
          <div className={catalogStyles.content}>
            <div className={styles.sections}>
              <div className={styles.header}>
                <div>
                  <div className={styles.titleRow}>
                    <h1 className={styles.title}>Access Control Policies</h1>
                    <span className={styles.catalogKicker}>
                      <img src="/logos/emerald.svg" alt="" width={24} height={24} className={styles.catalogIcon} />
                      Emerald Catalog
                    </span>
                  </div>
                  <p className={styles.subtitle}>
                    Define row policies, masking policies, projection policies and join policies —
                    what rows, columns, and cross-table joins are visible, and to whom.
                  </p>
                </div>
                <Button kind="primary" size="sm" renderIcon={Add} onClick={() => setFormState({ mode: 'create' })}>
                  Create policy
                </Button>
              </div>

              <div className={styles.tabsBar}>
                <Tabs selectedIndex={selectedTabIndex} onChange={({ selectedIndex }: { selectedIndex: number }) => setTab(TABS[selectedIndex].id)}>
                  <TabList aria-label="Access Control Policies sections">
                    {TABS.map((t) => (
                      <Tab key={t.id}>{t.label}</Tab>
                    ))}
                  </TabList>
                </Tabs>
              </div>

              {tab === 'active' ? (
                <>
                  <div className={styles.toolbar}>
                    <div className={styles.toolbarLeft}>
                      <Search
                        size="sm"
                        className={styles.search}
                        labelText="Search policies"
                        placeholder="Search by name or description"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                      <Select
                        id="policy-type-filter"
                        size="sm"
                        hideLabel
                        labelText="Filter by type"
                        className={styles.typeFilter}
                        value={typeFilter}
                        onChange={(e) => setTypeFilter(e.target.value as AccessPolicyType | 'all')}
                      >
                        {TYPE_FILTERS.map((f) => (
                          <SelectItem key={f.value} value={f.value} text={f.label} />
                        ))}
                      </Select>
                      {objectFilterId && (
                        <DismissibleTag type="blue" size="sm" text={objectFilterPath} onClose={() => setObjectFilterId(null)} />
                      )}
                    </div>
                    <span className={styles.countLabel}>
                      {filteredPolicies.length} of {policies.length} polic{policies.length === 1 ? 'y' : 'ies'}
                    </span>
                  </div>

                  {filteredPolicies.length === 0 ? (
                    policies.length === 0 ? (
                      <div className={styles.emptyState}>
                        <Locked size={32} className={styles.emptyStateIcon} />
                        <h3 className={styles.emptyStateTitle}>No policies yet</h3>
                        <p className={styles.emptyStateDesc}>
                          Create a row, masking, projection or join policy to control what a query can see.
                        </p>
                        <Button kind="primary" size="sm" renderIcon={Add} onClick={() => setFormState({ mode: 'create' })}>
                          Create policy
                        </Button>
                      </div>
                    ) : (
                      <p className={styles.noResults}>No policies match the current filters.</p>
                    )
                  ) : (
                    <DataTable
                      rows={filteredPolicies.map((p) => ({
                        id: p.id, name: '', type: '', target: '', summary: '', status: '', roles: '', created: '', actions: '',
                      }))}
                      headers={[
                        { key: 'name', header: 'Policy' },
                        { key: 'type', header: 'Type' },
                        { key: 'target', header: 'Applies to' },
                        { key: 'summary', header: 'Rule' },
                        { key: 'status', header: 'Status' },
                        { key: 'created', header: 'Created' },
                        { key: 'actions', header: '' },
                      ]}
                      size="lg"
                      useZebraStyles
                      isSortable={false}
                    >
                      {({ rows, headers, getHeaderProps, getRowProps, getTableProps }) => (
                        <TableContainer>
                          <Table {...getTableProps()}>
                            <TableHead>
                              <TableRow>
                                {headers.map((header) => (
                                  <TableHeader {...getHeaderProps({ header })} key={header.key}>
                                    {header.header}
                                  </TableHeader>
                                ))}
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {rows.map((row) => {
                                const p = filteredPolicies.find((x) => x.id === row.id);
                                if (!p) return null;
                                return (
                                  <TableRow {...getRowProps({ row })} key={row.id}>
                                    <TableCell key={`${row.id}-name`}>
                                      <div className={styles.nameCell}>
                                        <span className={styles.policyName}>{p.name}</span>
                                        {p.description && <span className={styles.policyDesc}>{p.description}</span>}
                                      </div>
                                    </TableCell>
                                    <TableCell key={`${row.id}-type`}>
                                      <Tag type={TYPE_TAG_COLOR[p.type]} size="sm">{POLICY_TYPE_LABEL[p.type]}</Tag>
                                    </TableCell>
                                    <TableCell key={`${row.id}-target`} className={styles.pathCell}>
                                      {pathById.get(p.securable.id) ?? '(unknown object)'}
                                    </TableCell>
                                    <TableCell key={`${row.id}-summary`} className={styles.summaryCell} title={contentSummary(p)}>
                                      {contentSummary(p)}
                                    </TableCell>
                                    <TableCell key={`${row.id}-status`}>
                                      <Tag type={p.enabled ? 'green' : 'gray'} size="sm">{p.enabled ? 'Enabled' : 'Disabled'}</Tag>
                                    </TableCell>
                                    <TableCell key={`${row.id}-created`} className={styles.metaCell}>
                                      {relativeTime(p.createdAt)}
                                    </TableCell>
                                    <TableCell key={`${row.id}-actions`}>
                                      <OverflowMenu size="sm" aria-label={`Actions for ${p.name}`} flipped>
                                        <OverflowMenuItem itemText="Edit" onClick={() => setFormState({ mode: 'edit', initial: p })} />
                                        <OverflowMenuItem itemText="Delete" isDelete hasDivider onClick={() => setDeleteTarget(p)} />
                                      </OverflowMenu>
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      )}
                    </DataTable>
                  )}
                </>
              ) : (
                <>
                  <div className={styles.toolbar}>
                    <span className={styles.countLabel}>
                      {objectsWithPolicies.length} object{objectsWithPolicies.length === 1 ? '' : 's'} with at least one policy
                    </span>
                  </div>

                  {objectsWithPolicies.length === 0 ? (
                    <div className={styles.emptyState}>
                      <Locked size={32} className={styles.emptyStateIcon} />
                      <h3 className={styles.emptyStateTitle}>No governed objects yet</h3>
                      <p className={styles.emptyStateDesc}>Objects show up here once a policy is attached to them.</p>
                    </div>
                  ) : (
                    <DataTable
                      rows={objectsWithPolicies.map((o) => ({ id: o.id, object: '', kind: '', policies: '', types: '', actions: '' }))}
                      headers={[
                        { key: 'object', header: 'Object' },
                        { key: 'kind', header: 'Kind' },
                        { key: 'policies', header: 'Policies' },
                        { key: 'types', header: 'Types' },
                        { key: 'actions', header: '' },
                      ]}
                      size="lg"
                      useZebraStyles
                      isSortable={false}
                    >
                      {({ rows, headers, getHeaderProps, getRowProps, getTableProps }) => (
                        <TableContainer>
                          <Table {...getTableProps()}>
                            <TableHead>
                              <TableRow>
                                {headers.map((header) => (
                                  <TableHeader {...getHeaderProps({ header })} key={header.key}>
                                    {header.header}
                                  </TableHeader>
                                ))}
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {rows.map((row) => {
                                const o = objectsWithPolicies.find((x) => x.id === row.id);
                                if (!o) return null;
                                return (
                                  <TableRow {...getRowProps({ row })} key={row.id}>
                                    <TableCell key={`${row.id}-object`} className={`${styles.pathCell} ${styles.pathCellMono}`}>
                                      {o.path}
                                    </TableCell>
                                    <TableCell key={`${row.id}-kind`}>
                                      <Tag type="gray" size="sm">{SECURABLE_KIND_LABEL[o.kind as keyof typeof SECURABLE_KIND_LABEL] ?? o.kind}</Tag>
                                    </TableCell>
                                    <TableCell key={`${row.id}-policies`} className={styles.metaCell}>
                                      {o.count}
                                    </TableCell>
                                    <TableCell key={`${row.id}-types`}>
                                      <div className={styles.typeTagList}>
                                        {[...o.types].map((t) => (
                                          <Tag key={t} type={TYPE_TAG_COLOR[t]} size="sm">{POLICY_TYPE_LABEL[t]}</Tag>
                                        ))}
                                      </div>
                                    </TableCell>
                                    <TableCell key={`${row.id}-actions`}>
                                      <Button
                                        kind="ghost"
                                        size="sm"
                                        renderIcon={ChevronRight}
                                        onClick={() => { setObjectFilterId(o.id); setTab('active'); }}
                                      >
                                        View policies
                                      </Button>
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      )}
                    </DataTable>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {formState && (
        <PolicyFormModal
          open
          mode={formState.mode}
          initial={formState.initial ?? null}
          existingNames={existingNames}
          onCancel={() => setFormState(null)}
          onSubmit={handleSubmit}
        />
      )}

      {deleteTarget && (
        <Modal
          open
          danger
          modalHeading={`Delete "${deleteTarget.name}"?`}
          primaryButtonText="Delete"
          secondaryButtonText="Cancel"
          onRequestClose={() => setDeleteTarget(null)}
          onRequestSubmit={handleDelete}
          onSecondarySubmit={() => setDeleteTarget(null)}
        >
          <p>
            This removes the policy from <strong>{pathById.get(deleteTarget.securable.id) ?? 'its object'}</strong>.
            This can&apos;t be undone.
          </p>
        </Modal>
      )}
    </>
  );
}
