// app/(app)/[slug]/catalog/components/ColumnsTable.tsx
// "Schema" tab — a real sortable + filterable DataTable of a table's
// columns, copying CarbonSqlEditor.tsx's query-results idiom verbatim
// (sortRow, filterRows, TableToolbarSearch) since it's the one proven
// in-repo pattern for a filterable Carbon DataTable.
'use client';

import { useCallback } from 'react';
import {
  DataTable,
  Table,
  TableContainer,
  TableToolbar,
  TableToolbarContent,
  TableToolbarSearch,
  TableHead,
  TableRow,
  TableHeader,
  TableBody,
  TableCell,
} from '@carbon/react';
import { Key } from '@carbon/icons-react';
import type { CatalogColumn } from '../types';
import styles from '../catalog.module.css';

const HEADERS = [
  { key: 'name', header: 'Name' },
  { key: 'dataType', header: 'Type' },
  { key: 'nullable', header: 'Nullable' },
  { key: 'description', header: 'Description' },
];

interface ColumnsTableProps {
  columns: CatalogColumn[];
}

export default function ColumnsTable({ columns }: ColumnsTableProps) {
  const byId = new Map(columns.map((c) => [c.id, c]));

  const rows = columns.map((c) => ({
    id: c.id,
    name: c.name,
    dataType: c.dataType,
    nullable: c.nullable ? 'Yes' : 'No',
    description: c.description,
  }));

  const sortRowCompare = useCallback((cellA: unknown, cellB: unknown, { sortDirection }: { sortDirection: string }) => {
    if (cellA == null && cellB == null) return 0;
    if (cellA == null) return 1;
    if (cellB == null) return -1;
    if (typeof cellA === 'number' && typeof cellB === 'number') {
      return sortDirection === 'DESC' ? cellB - cellA : cellA - cellB;
    }
    const cmp = String(cellA).localeCompare(String(cellB));
    return sortDirection === 'DESC' ? -cmp : cmp;
  }, []);

  const filterColumnRows = useCallback(
    ({
      rowIds,
      headers,
      cellsById,
      inputValue,
      getCellId,
    }: {
      rowIds: string[];
      headers: { key: string }[];
      cellsById: Record<string, { value: unknown }>;
      inputValue: string;
      getCellId: (rowId: string, key: string) => string;
    }) => {
      const q = inputValue.trim().toLowerCase();
      if (!q) return rowIds;
      return rowIds.filter((rowId) =>
        headers.some((h) => {
          const v = cellsById[getCellId(rowId, h.key)]?.value;
          return v != null && String(v).toLowerCase().includes(q);
        }),
      );
    },
    [],
  );

  return (
    <DataTable rows={rows} headers={HEADERS} isSortable sortRow={sortRowCompare} filterRows={filterColumnRows} size="sm" useZebraStyles>
      {({ rows: tRows, headers, getHeaderProps, getRowProps, getTableProps, getToolbarProps, onInputChange }) => (
        <TableContainer>
          <TableToolbar {...getToolbarProps()}>
            <TableToolbarContent>
              <TableToolbarSearch persistent onChange={onInputChange} placeholder="Filter columns…" />
            </TableToolbarContent>
          </TableToolbar>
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
                // See ColumnsTable's sibling views (CatalogGallery.tsx) for
                // why this guard exists: DataTable resyncs rows from props
                // via a useEffect, one render after a filter change.
                const column = byId.get(row.id);
                if (!column) return null;
                return (
                  <TableRow {...getRowProps({ row })} key={row.id}>
                    {row.cells.map((cell) => {
                      if (cell.info.header === 'name') {
                        return (
                          <TableCell key={cell.id}>
                            <span className={styles.columnNameCell}>
                              {column.isPrimaryKey && <Key size={14} aria-hidden="true" />}
                              <span className={column.isPrimaryKey ? styles.columnNamePk : undefined}>{column.name}</span>
                            </span>
                          </TableCell>
                        );
                      }
                      return <TableCell key={cell.id}>{String(cell.value ?? '')}</TableCell>;
                    })}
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
