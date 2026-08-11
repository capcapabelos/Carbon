// app/(app)/[slug]/catalog/components/CatalogGallery.tsx
// The main browsing surface — a responsive card grid (CSS lifted verbatim
// from home.module.css's .appGrid/.appGridItem) or a denser sortable
// DataTable over the exact same result set, toggled by CatalogSearchBar.
'use client';

import { useMemo } from 'react';
import { Layer, Tile, DataTable, Table, TableContainer, TableHead, TableRow, TableHeader, TableBody, TableCell } from '@carbon/react';
import { Search } from '@carbon/icons-react';
import type { ScopedTable } from '../types';
import { KIND_LABEL } from './tagTypes';
import { formatDate, formatRowCount } from '../catalogOps';
import CatalogCard from './CatalogCard';
import styles from '../catalog.module.css';

const LIST_HEADERS = [
  { key: 'name', header: 'Name' },
  { key: 'kind', header: 'Kind' },
  { key: 'location', header: 'Location' },
  { key: 'owner', header: 'Owner' },
  { key: 'rowCount', header: 'Rows' },
  { key: 'updatedAt', header: 'Updated' },
  { key: 'tags', header: 'Tags' },
];

interface CatalogGalleryProps {
  tables: ScopedTable[];
  viewMode: 'grid' | 'list';
  onSelectTable: (tableId: string) => void;
  favoriteIds: Set<string>;
  onToggleFavorite: (tableId: string) => void;
}

export default function CatalogGallery({ tables, viewMode, onSelectTable, favoriteIds, onToggleFavorite }: CatalogGalleryProps) {
  const byId = useMemo(() => new Map(tables.map((t) => [t.table.id, t])), [tables]);

  const listRows = useMemo(
    () =>
      tables.map(({ table, databaseName, schemaName }) => ({
        id: table.id,
        name: table.name,
        kind: KIND_LABEL[table.kind],
        location: `${databaseName} / ${schemaName}`,
        owner: table.owner,
        rowCount: formatRowCount(table.rowCount),
        updatedAt: formatDate(table.updatedAt),
        tags: table.tags.join(', '),
      })),
    [tables],
  );

  if (tables.length === 0) {
    return (
      <Layer>
        <Tile className={styles.emptyTile}>
          <Search size={32} className={styles.emptyIcon} aria-hidden="true" />
          <p className={styles.emptyTitle}>No tables match this search</p>
          <p className={styles.emptyDesc}>Try clearing a filter or searching a different term.</p>
        </Tile>
      </Layer>
    );
  }

  if (viewMode === 'list') {
    return (
      <DataTable rows={listRows} headers={LIST_HEADERS} isSortable size="md">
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
                  // DataTable resyncs its rows from the `rows` prop via a
                  // useEffect, not synchronously during render — a filter
                  // change that swaps to a non-overlapping result set can
                  // flash one stale frame. Skip it; Carbon's effect fires
                  // immediately after with the corrected set.
                  const scoped = byId.get(row.id);
                  if (!scoped) return null;
                  return (
                    <TableRow {...getRowProps({ row })} key={row.id} onClick={() => onSelectTable(row.id)} className={styles.listRow}>
                      {row.cells.map((cell) => (
                        <TableCell key={cell.id}>{String(cell.value ?? '')}</TableCell>
                      ))}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </DataTable>
    );
  }

  return (
    <Layer>
      <ul className={styles.grid}>
        {tables.map(({ table, databaseName, schemaName }) => (
          <li key={table.id} className={styles.gridItem}>
            <CatalogCard
              table={table}
              databaseName={databaseName}
              schemaName={schemaName}
              isFavorite={favoriteIds.has(table.id)}
              onOpen={() => onSelectTable(table.id)}
              onToggleFavorite={() => onToggleFavorite(table.id)}
            />
          </li>
        ))}
      </ul>
    </Layer>
  );
}
