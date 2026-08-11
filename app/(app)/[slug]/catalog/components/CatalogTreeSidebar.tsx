// app/(app)/[slug]/catalog/components/CatalogTreeSidebar.tsx
// Left rail — a shallow 2-level Database → Schema tree (tables never
// appear here; they only ever surface in the gallery/search, so the tree
// stays scannable no matter how many tables a schema holds). A synthetic
// "All databases" root node resets the scope, same idea as clicking a
// breadcrumb root.
'use client';

import { useMemo } from 'react';
import { Tag, TreeView, TreeNode } from '@carbon/react';
import { Db2Database, DataViewAlt, Search } from '@carbon/icons-react';
import type { CatalogDatabase, CatalogScope } from '../types';
import { GOVERNANCE_LABEL, GOVERNANCE_TAG_TYPE } from './tagTypes';
import styles from '../catalog.module.css';

const ALL_NODE_ID = '__all__';

interface CatalogTreeSidebarProps {
  databases: CatalogDatabase[];
  scope: CatalogScope;
  onSelectScope: (scope: CatalogScope) => void;
}

export default function CatalogTreeSidebar({ databases, scope, onSelectScope }: CatalogTreeSidebarProps) {
  const scopeByNodeId = useMemo(() => {
    const map = new Map<string, CatalogScope>();
    map.set(ALL_NODE_ID, { level: 'all' });
    for (const database of databases) {
      map.set(database.id, { level: 'database', databaseId: database.id });
      for (const schema of database.schemas) {
        map.set(schema.id, { level: 'schema', databaseId: database.id, schemaId: schema.id });
      }
    }
    return map;
  }, [databases]);

  const activeNodeId =
    scope.level === 'all' ? ALL_NODE_ID : scope.level === 'database' ? scope.databaseId : scope.schemaId;

  const handleSelect = (_event: unknown, node: { id?: string | number }) => {
    const next = node?.id != null ? scopeByNodeId.get(String(node.id)) : undefined;
    if (next) onSelectScope(next);
  };

  return (
    <div className={styles.treeSidebar}>
      <TreeView label="Databases" hideLabel active={activeNodeId} selected={[activeNodeId]} onSelect={handleSelect}>
        <TreeNode id={ALL_NODE_ID} label="All databases" renderIcon={Search} />
        {databases.map((database) => (
          <TreeNode key={database.id} id={database.id} label={database.name} renderIcon={Db2Database} isExpanded>
            {database.schemas.map((schema) => (
              <TreeNode key={schema.id} id={schema.id} label={schema.name} renderIcon={DataViewAlt} />
            ))}
          </TreeNode>
        ))}
      </TreeView>

      <div className={styles.governanceLegend}>
        <span className={styles.governanceLegendTitle}>Governance</span>
        <div className={styles.governanceLegendRow}>
          {(Object.keys(GOVERNANCE_LABEL) as Array<keyof typeof GOVERNANCE_LABEL>).map((status) => (
            <Tag key={status} type={GOVERNANCE_TAG_TYPE[status]} size="sm">
              {GOVERNANCE_LABEL[status]}
            </Tag>
          ))}
        </div>
      </div>
    </div>
  );
}
