// app/(app)/[slug]/warehouse/components/CatalogDetail.tsx
// Catalog detail — breadcrumb, title + Share/more stubs + "Create schema",
// Overview/Permissions/ACP/Details tabs, "About this catalog" rail. Manual
// tab index, no TabPanels (matches the one real in-repo precedent).
'use client';

import { useRef, useState } from 'react';
import { Button, DataTable, Table, TableContainer, TableHead, TableRow, TableHeader, TableBody, TableCell, Tabs, TabList, Tab, IconButton } from '@carbon/react';
import { Db2Database, DataViewAlt, OverflowMenuVertical, UserAvatar } from '@carbon/icons-react';
import type { CatalogNode } from '../types';
import { WarehouseBreadcrumb, EditableDescription, fmtDate } from './shared';
import ItemStubTab from './ItemStubTab';
import AcpSection from './AcpSection';
import { useSlidingTabIndicator } from '@/lib/hooks/useSlidingTabIndicator';
import styles from '../warehouse.module.css';

const HEADERS = [
  { key: 'name', header: 'Name' },
  { key: 'owner', header: 'Owner' },
  { key: 'created', header: 'Created' },
];

interface CatalogDetailProps {
  catalog: CatalogNode;
  onSaveComment: (comment: string | null) => Promise<void>;
  onCreateSchema: () => void;
  onOpenSchema: (schemaId: string) => void;
  onNavigateHome: () => void;
}

export default function CatalogDetail({ catalog, onSaveComment, onCreateSchema, onOpenSchema, onNavigateHome }: CatalogDetailProps) {
  const [tab, setTab] = useState(0);
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabIndicator = useSlidingTabIndicator(tabsRef, tab);

  const rows = catalog.schemas.map((s) => ({
    id: s.id,
    name: s.name,
    count: s.datasets.length + s.volumes.length + s.unstructuredDatasets.length + s.views.length,
    owner: s.owner || '—',
    created: fmtDate(s.created_at),
  }));
  const byId = new Map(catalog.schemas.map((s) => [s.id, s]));

  return (
    <div className={styles.detailHeader}>
      <WarehouseBreadcrumb items={[{ label: 'Catalog', onClick: onNavigateHome }, { label: catalog.name }]} />

      <div className={styles.detailTitleRow}>
        <Db2Database size={24} aria-hidden="true" />
        <div className={styles.detailTitleGroup}>
          <h1 className={styles.detailTitle}>{catalog.name}</h1>
          <span className={styles.detailTypeLabel}>Database</span>
        </div>
        <div className={styles.detailActions}>
          <IconButton kind="ghost" size="sm" label="More actions" disabled>
            <OverflowMenuVertical size={16} />
          </IconButton>
          <Button kind="ghost" size="sm" renderIcon={UserAvatar} disabled title="Coming soon">
            Share
          </Button>
          <Button kind="primary" size="sm" onClick={onCreateSchema}>
            Create schema
          </Button>
        </div>
      </div>

      <div ref={tabsRef} className={styles.tabBarSlide}>
        <Tabs selectedIndex={tab} onChange={({ selectedIndex }) => setTab(selectedIndex)}>
          <TabList aria-label="Database detail sections">
            <Tab>Overview</Tab>
            <Tab>Permissions</Tab>
            <Tab>ACP</Tab>
            <Tab>Details</Tab>
          </TabList>
        </Tabs>
        <span className={styles.tabIndicator} style={{ left: tabIndicator.left, width: tabIndicator.width }} />
      </div>

      <div className={styles.detailBody}>
        <div className={styles.detailContent}>
          {tab === 0 && (
            <>
              <p className={styles.sectionLabel}>Description</p>
              <EditableDescription value={catalog.comment} onSave={onSaveComment} />

              <p className={styles.sectionLabel}>Schemas ({catalog.schemas.length})</p>
              {rows.length === 0 ? (
                <p className={styles.emptyHint}>No schemas. Create one with &quot;Create schema&quot;.</p>
              ) : (
                <DataTable rows={rows} headers={HEADERS} isSortable size="md">
                  {({ rows: tRows, headers, getHeaderProps, getRowProps, getTableProps }) => (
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
                          {tRows.map((row) => {
                            const schema = byId.get(row.id);
                            if (!schema) return null;
                            return (
                              <TableRow
                                {...getRowProps({ row })}
                                key={row.id}
                                className={styles.listRow}
                                onClick={() => onOpenSchema(schema.id)}
                              >
                                <TableCell key={`${row.id}-name`}>
                                  <span className={styles.columnNameCell}>
                                    <DataViewAlt size={14} aria-hidden="true" />
                                    {schema.name}
                                    <span className={styles.countBadge}>
                                      {schema.datasets.length + schema.volumes.length + schema.unstructuredDatasets.length}
                                    </span>
                                  </span>
                                </TableCell>
                                <TableCell key={`${row.id}-owner`}>{schema.owner || '—'}</TableCell>
                                <TableCell key={`${row.id}-created`}>{fmtDate(schema.created_at)}</TableCell>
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
          {tab === 1 && <ItemStubTab title="Permissions" />}
          {tab === 2 && <AcpSection entityKind="catalog" entityName={catalog.name} />}
          {tab === 3 && <ItemStubTab title="Details" />}
        </div>

        <aside className={styles.aboutRail}>
          <p className={styles.aboutTitle}>About this database</p>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Owner</span>
            <span className={styles.aboutValue}>{catalog.owner || '—'}</span>
          </div>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Type</span>
            <span className={styles.aboutValue}>Database</span>
          </div>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Schemas</span>
            <span className={styles.aboutValue}>{catalog.schemas.length}</span>
          </div>
          {catalog.created_at && (
            <div className={styles.aboutRow}>
              <span className={styles.aboutKey}>Created</span>
              <span className={styles.aboutValue}>{fmtDate(catalog.created_at)}</span>
            </div>
          )}
          <p className={styles.aboutTitle}>Tags</p>
          <p className={styles.aboutValue}>—</p>
          <p className={styles.aboutTitle}>Data Classification</p>
          <p className={styles.aboutValue}>Disabled</p>
        </aside>
      </div>
    </div>
  );
}
