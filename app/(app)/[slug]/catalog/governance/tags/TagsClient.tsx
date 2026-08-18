// app/(app)/[slug]/catalog/governance/tags/TagsClient.tsx
// Governance › Tags — the registry home: create/edit/delete tag
// definitions (id, name, description, who can apply it) and see how many
// assets already carry each one. Color is no longer a user input — it's
// derived deterministically from the id (see pickColorForId in
// components/tagTypes.ts) so the table still reads at a glance. Same
// chrome as CatalogClient.tsx (PlatformSidebar +
// AppTopBar, catalog.module.css) and the same "visual-only for this pass"
// discipline as the rest of app/(app)/[slug]/catalog — local state seeded
// from SEED_TAGS, nothing fetched or persisted. Usage counts come from the
// same SEED_DATABASES the Data Catalog browser already uses, so the two
// screens agree on what's actually tagged.
'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Search, Tag, DataTable, Table, TableContainer, TableHead, TableRow, TableHeader, TableBody, TableCell, OverflowMenu, OverflowMenuItem, Modal } from '@carbon/react';
import { Add, Tag as TagIcon } from '@carbon/icons-react';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import { platformNavHref } from '@/lib/workspace/openInWorkspaceShell';
import AppTopBar from '@/components/workspace-carbon/shared/AppTopBar';
import PlatformSidebar, { PLATFORM_SIDEBAR_WIDTH, PLATFORM_SIDEBAR_WIDTH_COLLAPSED } from '@/components/platform-shell/PlatformSidebar';
import { usePersistedSidebarExpanded } from '@/components/platform-shell/usePersistedSidebarExpanded';
import { SEED_DATABASES, SEED_TAGS } from '../../seedData';
import { flattenScopedTables, countTagUsage } from '../../catalogOps';
import { pickColorForId } from '../../components/tagTypes';
import type { CatalogTagDef, TagAssignee } from '../../types';
import TagFormModal from './TagFormModal';
import catalogStyles from '../../catalog.module.css';
import styles from './tags.module.css';

const TOPBAR_ICON_COLOR = '#005D5D';
const TOPBAR_ICON_BG = '#D9FBFB';

export default function TagsClient() {
  const router = useRouter();
  const slug = useWorkspaceSlug();
  const [sidebarExpanded, setSidebarExpanded] = usePersistedSidebarExpanded();

  const [tags, setTags] = useState<CatalogTagDef[]>(SEED_TAGS);
  const [query, setQuery] = useState('');
  const [formState, setFormState] = useState<{ mode: 'create' | 'edit'; initial?: CatalogTagDef } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CatalogTagDef | null>(null);

  const usageCounts = useMemo(() => countTagUsage(flattenScopedTables(SEED_DATABASES)), []);

  const q = query.trim().toLowerCase();
  const filteredTags = useMemo(
    () =>
      !q
        ? tags
        : tags.filter((t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)),
    [tags, q],
  );

  const handleSubmit = (data: { id: string; name: string; description: string; assignees: TagAssignee[] }) => {
    if (formState?.mode === 'edit' && formState.initial) {
      const originalId = formState.initial.id;
      setTags((prev) => prev.map((t) => (t.id === originalId ? { ...data, color: pickColorForId(data.id) } : t)));
    } else {
      setTags((prev) => [...prev, { ...data, color: pickColorForId(data.id) }]);
    }
    setFormState(null);
  };

  const assigneeSummary = (assignees: TagAssignee[]) => (assignees.length === 0 ? 'Everyone' : assignees.map((a) => a.label).join(', '));

  const handleDelete = () => {
    if (!deleteTarget) return;
    setTags((prev) => prev.filter((t) => t.id !== deleteTarget.id));
    setDeleteTarget(null);
  };

  return (
    <>
      <PlatformSidebar
        activeId="catalog.governance.tags"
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
            iconNode={<TagIcon size={24} style={{ color: TOPBAR_ICON_COLOR }} />}
            iconColor={TOPBAR_ICON_COLOR}
            iconBg={TOPBAR_ICON_BG}
            onIconClick={() => router.push(buildWorkspacePath(slug, '/catalog'))}
            content={<span className={catalogStyles.breadcrumb}>Governance / Tags</span>}
          />
        </div>

        <div className={catalogStyles.body}>
          <div className={catalogStyles.content}>
            <div className={styles.sections}>
            <div className={styles.header}>
              <div>
                <div className={styles.titleRow}>
                  <h1 className={styles.title}>Tags</h1>
                  <span className={styles.catalogKicker}>
                    <img src="/logos/emerald.svg" alt="" width={24} height={24} className={styles.catalogIcon} />
                    Emerald Catalog
                  </span>
                </div>
                <p className={styles.subtitle}>Define the tags people can apply to tables, views and volumes across the catalog.</p>
              </div>
              <Button kind="primary" size="sm" renderIcon={Add} onClick={() => setFormState({ mode: 'create' })}>
                Create tag
              </Button>
            </div>

            <Search
              size="lg"
              labelText="Search tags"
              placeholder="Search tags…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={styles.search}
            />

            {tags.length === 0 ? (
              <div className={styles.emptyState}>
                <TagIcon size={32} className={styles.emptyStateIcon} />
                <h3 className={styles.emptyStateTitle}>No tags yet</h3>
                <p className={styles.emptyStateDesc}>Create your first tag to start classifying data assets.</p>
                <Button kind="primary" size="sm" renderIcon={Add} onClick={() => setFormState({ mode: 'create' })}>
                  Create tag
                </Button>
              </div>
            ) : (
              <DataTable
                rows={filteredTags.map((t) => ({ id: t.id, name: t.name, description: t.description, usage: '', access: '', actions: '' }))}
                headers={[
                  { key: 'name', header: 'Tag' },
                  { key: 'description', header: 'Description' },
                  { key: 'usage', header: 'Used by' },
                  { key: 'access', header: 'Access' },
                  { key: 'actions', header: '' },
                ]}
                size="lg"
                useZebraStyles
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
                          const tag = tags.find((t) => t.id === row.id);
                          if (!tag) return null;
                          const count = usageCounts[tag.name] ?? 0;
                          return (
                            <TableRow {...getRowProps({ row })} key={row.id}>
                              <TableCell key={`${row.id}-name`}>
                                <Tag type={tag.color} size="md">
                                  {tag.name}
                                </Tag>
                              </TableCell>
                              <TableCell key={`${row.id}-description`} className={styles.descriptionCell}>
                                {tag.description || '—'}
                              </TableCell>
                              <TableCell key={`${row.id}-usage`}>
                                {count === 0 ? 'Not used' : `${count} asset${count === 1 ? '' : 's'}`}
                              </TableCell>
                              <TableCell key={`${row.id}-access`} className={styles.descriptionCell}>
                                {assigneeSummary(tag.assignees)}
                              </TableCell>
                              <TableCell key={`${row.id}-actions`}>
                                <OverflowMenu size="sm" aria-label="Tag actions" flipped>
                                  <OverflowMenuItem itemText="Edit" onClick={() => setFormState({ mode: 'edit', initial: tag })} />
                                  <OverflowMenuItem itemText="Delete" isDelete hasDivider onClick={() => setDeleteTarget(tag)} />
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

            {filteredTags.length === 0 && tags.length > 0 && <p className={styles.noResults}>No tags match &quot;{query}&quot;.</p>}
            </div>
          </div>
        </div>
      </div>

      {formState && (
        <TagFormModal
          open
          mode={formState.mode}
          initial={formState.initial ?? null}
          existingIds={tags.filter((t) => t.id !== formState.initial?.id).map((t) => t.id)}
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
            This removes the tag definition. Assets already tagged &quot;{deleteTarget.name}&quot; keep the tag on their record — the
            registry entry just won&apos;t be findable or reusable anymore.
          </p>
        </Modal>
      )}
    </>
  );
}
