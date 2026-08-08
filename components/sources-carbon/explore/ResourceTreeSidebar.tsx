// components/sources-carbon/explore/ResourceTreeSidebar.tsx
// The "Previewing source" resource tree — shared between ExploreSourceTab
// (left sidebar, click-to-preview) and the Connection settings tab's
// "Connection details" preview panel. Legacy had two copies of this: the
// Explore one was fully wired, the Connection-settings one was a dead
// visual clone (filter input with no onChange, Refresh button with no
// onClick, per-item "add to sync" button with no onClick at all). Extracting
// one real, working component instead of maintaining a second decorative
// copy — matching the "no half-finished implementations" bar the rest of
// this migration holds to.

'use client';

import { useMemo } from 'react';
import { Search, Button, Tag, TreeView, TreeNode } from '@carbon/react';
import { Renew, Folder } from '@carbon/icons-react';
import { RESOURCE_ICON, type SourceResource } from './ExploreSourceTab';
import styles from './exploreSource.module.css';

interface ResourceTreeSidebarProps {
  resources: SourceResource[];
  isLoading: boolean;
  filter: string;
  onFilterChange: (value: string) => void;
  onRefresh?: () => void;
  /** Omit when the tree is browse-only (no preview surface to jump to). */
  onSelectResource?: (resource: SourceResource) => void;
  /** Resource names already synced — rendered with a "Synced" tag. */
  syncedNames?: Set<string>;
  credentialsUnverified?: boolean;
  title?: string;
  description?: string;
}

export default function ResourceTreeSidebar({
  resources,
  isLoading,
  filter,
  onFilterChange,
  onRefresh,
  onSelectResource,
  syncedNames,
  credentialsUnverified = false,
  title = 'Previewing source',
  description = 'These resources are a preview of what can be synced.',
}: ResourceTreeSidebarProps) {
  const resourceTree = useMemo(() => {
    const tree: Record<string, SourceResource[]> = {};
    const q = filter.toLowerCase();
    resources.forEach(r => {
      if (q && !r.name.toLowerCase().includes(q) && !r.path.toLowerCase().includes(q)) return;
      const parts = r.path.split('.');
      const schema = parts.length > 1 ? parts[0] : 'root';
      if (!tree[schema]) tree[schema] = [];
      tree[schema].push(r);
    });
    return tree;
  }, [resources, filter]);

  const resourceById = useMemo(() => new Map(resources.map(r => [r.id, r])), [resources]);

  const handleTreeSelect = (_event: unknown, node: { id?: string }) => {
    const resource = node?.id ? resourceById.get(node.id) : undefined;
    if (resource) onSelectResource?.(resource);
  };

  return (
    <aside className={styles.sidebar}>
      <div className={styles.sidebarHeader}>
        <div className={styles.sidebarHeaderRow}>
          <span className={styles.sidebarTitle}>{title}</span>
          <Button kind="ghost" size="sm" renderIcon={Renew} onClick={() => onRefresh?.()}>Refresh</Button>
        </div>
        <p className={styles.sidebarDesc}>{description}</p>
      </div>

      <Search
        size="sm"
        labelText="Filter by name"
        placeholder="Filter by name…"
        value={filter}
        onChange={(e) => onFilterChange(e.target.value)}
        className={styles.sidebarSearch}
      />

      <div className={styles.treeScroll}>
        {isLoading ? (
          <div className={styles.treeEmpty}>Connecting to source…</div>
        ) : Object.keys(resourceTree).length === 0 ? (
          <div className={styles.treeEmpty}>
            {filter ? 'No matching resources.' : credentialsUnverified ? 'No preview — credentials required.' : 'No resources found.'}
          </div>
        ) : (
          <TreeView label="Resource tree" hideLabel onSelect={handleTreeSelect}>
            {Object.entries(resourceTree).map(([schema, items]) => (
              <TreeNode key={schema} id={schema} label={schema} renderIcon={Folder} defaultIsExpanded>
                {items.map(item => (
                  <TreeNode
                    key={item.id}
                    id={item.id}
                    label={
                      <span className={styles.treeLeafRow}>
                        <span className={styles.treeLeafName}>{item.name}</span>
                        {syncedNames?.has(item.name) && (
                          <Tag type="green" size="sm" className={styles.treeSyncedTag}>Synced</Tag>
                        )}
                      </span>
                    }
                    renderIcon={RESOURCE_ICON[item.type]}
                  />
                ))}
              </TreeNode>
            ))}
          </TreeView>
        )}
      </div>
    </aside>
  );
}
