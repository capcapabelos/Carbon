// app/(app)/[slug]/catalog/components/PreviewTable.tsx
// "Preview" tab — a fixed set of invented sample rows, no toolbar or
// filtering (unlike ColumnsTable, this isn't a real filterable result
// set). The caption makes the mock nature explicit rather than letting a
// user assume it's a live query.
'use client';

import { DataTable, Table, TableContainer, TableHead, TableRow, TableHeader, TableBody, TableCell } from '@carbon/react';
import type { CatalogColumn, CatalogSampleRow } from '../types';
import styles from '../catalog.module.css';

interface PreviewTableProps {
  columns: CatalogColumn[];
  sampleRows: CatalogSampleRow[];
}

export default function PreviewTable({ columns, sampleRows }: PreviewTableProps) {
  const headers = columns.map((c) => ({ key: c.name, header: c.name }));
  const rows = sampleRows.map((row, index) => ({ id: String(index), ...row }));

  return (
    <div>
      <p className={styles.previewCaption}>Preview shows a static sample — no query is executed.</p>
      <DataTable rows={rows} headers={headers} size="sm" useZebraStyles>
        {({ rows: tRows, headers: tHeaders, getHeaderProps, getRowProps, getTableProps }) => (
          <TableContainer>
            <Table {...getTableProps()}>
              <TableHead>
                <TableRow>
                  {tHeaders.map((header) => (
                    <TableHeader {...getHeaderProps({ header })} key={header.key}>
                      {header.header}
                    </TableHeader>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {tRows.map((row) => (
                  <TableRow {...getRowProps({ row })} key={row.id}>
                    {row.cells.map((cell) => (
                      <TableCell key={cell.id}>{cell.value === null ? '—' : String(cell.value)}</TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </DataTable>
    </div>
  );
}
