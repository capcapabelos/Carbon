// app/(app)/[slug]/catalog/governance/api-tokens/ApiTokensClient.tsx
// Governance › API Tokens — generate and revoke tokens that authenticate
// requests to the platform API on behalf of this workspace. Same chrome as
// TagsClient.tsx (PlatformSidebar + AppTopBar, catalog.module.css), but
// this one is wired to REAL data: lib/query/apiKeys.ts's React Query hooks
// over the already-shipped app/api/api-keys/* routes and public.api_keys
// table (workspace-scoped, RLS-enforced, admin-only). No seed data, no
// local-only state — create/revoke here does the real thing.
'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Button,
  Tag,
  Toggle,
  Modal,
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
import { Add, Password as ApiKeyIcon } from '@carbon/icons-react';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import AppTopBar from '@/components/workspace-carbon/shared/AppTopBar';
import PlatformSidebar, { PLATFORM_SIDEBAR_WIDTH, PLATFORM_SIDEBAR_WIDTH_COLLAPSED } from '@/components/platform-shell/PlatformSidebar';
import { usePersistedSidebarExpanded } from '@/components/platform-shell/usePersistedSidebarExpanded';
import { platformNavHref } from '@/lib/workspace/openInWorkspaceShell';
import { useApiKeys, useRevokeApiKey } from '@/lib/query/apiKeys';
import { API_KEYS_PER_WORKSPACE_MAX } from '@/lib/api-keys';
import { formatApiKeyDisplay, type ApiKey } from '@/lib/api-keys/types';
import CreateApiTokenModal from './CreateApiTokenModal';
import catalogStyles from '../../catalog.module.css';
import styles from './apiTokens.module.css';

const TOPBAR_ICON_COLOR = '#0043CE';
const TOPBAR_ICON_BG = '#EDF5FF';

function relativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const sec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (sec < 60) return 'Just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export default function ApiTokensClient() {
  const router = useRouter();
  const slug = useWorkspaceSlug();
  const [sidebarExpanded, setSidebarExpanded] = usePersistedSidebarExpanded();

  const [includeRevoked, setIncludeRevoked] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ApiKey | null>(null);

  const keysQuery = useApiKeys({ includeRevoked });
  const revokeMut = useRevokeApiKey();

  const tokens = useMemo(() => keysQuery.data ?? [], [keysQuery.data]);
  const activeCount = useMemo(() => tokens.filter((k) => k.revokedAt === null).length, [tokens]);
  const capReached = activeCount >= API_KEYS_PER_WORKSPACE_MAX;
  const capWarn = activeCount >= API_KEYS_PER_WORKSPACE_MAX - 3;

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    const target = revokeTarget;
    setRevokeTarget(null);
    try {
      await revokeMut.mutateAsync(target.id);
      toast.success(`Token "${target.name}" revoked`, {
        description: 'Requests using this token will get 401 immediately.',
        duration: 3500,
      });
    } catch (err) {
      toast.error('Revoke failed', {
        description: err instanceof Error ? err.message : String(err),
        duration: 5000,
      });
    }
  };

  return (
    <>
      <PlatformSidebar
        activeId="catalog.governance.api-tokens"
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
            iconNode={<ApiKeyIcon size={24} style={{ color: TOPBAR_ICON_COLOR }} />}
            iconColor={TOPBAR_ICON_COLOR}
            iconBg={TOPBAR_ICON_BG}
            onIconClick={() => router.push(buildWorkspacePath(slug, '/catalog'))}
            content={<span className={catalogStyles.breadcrumb}>Governance / API Tokens</span>}
          />
        </div>

        <div className={catalogStyles.body}>
          <div className={catalogStyles.content}>
            <div className={styles.sections}>
              <div className={styles.header}>
                <div>
                  <div className={styles.titleRow}>
                    <h1 className={styles.title}>API Tokens</h1>
                    <span className={styles.catalogKicker}>
                      <img src="/logos/emerald.svg" alt="" width={24} height={24} className={styles.catalogIcon} />
                      Emerald Catalog
                    </span>
                  </div>
                  <p className={styles.subtitle}>
                    Generate tokens to authenticate requests to the platform API on behalf of
                    this workspace. Each token acts with this workspace&apos;s permissions until
                    it&apos;s revoked.
                  </p>
                </div>
                <Button
                  kind="primary"
                  size="sm"
                  renderIcon={Add}
                  onClick={() => setCreateOpen(true)}
                  disabled={capReached}
                  title={capReached ? `Active token cap reached (${API_KEYS_PER_WORKSPACE_MAX}). Revoke one to create another.` : undefined}
                >
                  Create token
                </Button>
              </div>

              <div className={styles.toolbar}>
                <span className={styles.capLabel}>
                  <Tag type={capWarn ? 'red' : 'gray'} size="sm">
                    {activeCount} / {API_KEYS_PER_WORKSPACE_MAX}
                  </Tag>
                  active tokens
                </span>
                <Toggle
                  id="api-tokens-show-revoked"
                  size="sm"
                  hideLabel
                  labelText="Show revoked tokens"
                  toggled={includeRevoked}
                  onToggle={setIncludeRevoked}
                />
                <span className={styles.capLabel}>Show revoked</span>
              </div>

              {!keysQuery.isLoading && tokens.length === 0 ? (
                <div className={styles.emptyState}>
                  <ApiKeyIcon size={32} className={styles.emptyStateIcon} />
                  <h3 className={styles.emptyStateTitle}>No API tokens yet</h3>
                  <p className={styles.emptyStateDesc}>
                    Create your first token to start calling the platform API from outside the
                    dashboard.
                  </p>
                  <Button kind="primary" size="sm" renderIcon={Add} onClick={() => setCreateOpen(true)}>
                    Create token
                  </Button>
                </div>
              ) : (
                <DataTable
                  rows={tokens.map((t) => ({ id: t.id, name: '', token: '', used: '', created: '', actions: '' }))}
                  headers={[
                    { key: 'name', header: 'Name' },
                    { key: 'token', header: 'Token' },
                    { key: 'used', header: 'Last used' },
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
                            const t = tokens.find((k) => k.id === row.id);
                            if (!t) return null;
                            const isRevoked = t.revokedAt !== null;
                            return (
                              <TableRow {...getRowProps({ row })} key={row.id}>
                                <TableCell key={`${row.id}-name`}>{t.name}</TableCell>
                                <TableCell key={`${row.id}-token`} className={styles.tokenCell}>
                                  {formatApiKeyDisplay(t)}
                                </TableCell>
                                <TableCell
                                  key={`${row.id}-used`}
                                  className={t.lastUsedAt ? styles.metaCell : styles.metaCellNever}
                                >
                                  {relativeTime(t.lastUsedAt)}
                                </TableCell>
                                <TableCell key={`${row.id}-created`} className={styles.metaCell}>
                                  {relativeTime(t.createdAt)}
                                </TableCell>
                                <TableCell key={`${row.id}-actions`}>
                                  {isRevoked ? (
                                    <Tag type="gray" size="sm">Revoked</Tag>
                                  ) : (
                                    <OverflowMenu size="sm" aria-label="Token actions" flipped>
                                      <OverflowMenuItem itemText="Revoke" isDelete hasDivider onClick={() => setRevokeTarget(t)} />
                                    </OverflowMenu>
                                  )}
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
            </div>
          </div>
        </div>
      </div>

      {createOpen && <CreateApiTokenModal onClose={() => setCreateOpen(false)} />}

      {revokeTarget && (
        <Modal
          open
          danger
          modalHeading={`Revoke "${revokeTarget.name}"?`}
          primaryButtonText="Revoke"
          secondaryButtonText="Cancel"
          onRequestClose={() => setRevokeTarget(null)}
          onRequestSubmit={handleRevoke}
          onSecondarySubmit={() => setRevokeTarget(null)}
        >
          <p>
            Any integration using <strong>{formatApiKeyDisplay(revokeTarget)}</strong> will start
            getting 401 responses immediately. This can&apos;t be undone — you&apos;d need to
            create a new token.
          </p>
        </Modal>
      )}
    </>
  );
}
