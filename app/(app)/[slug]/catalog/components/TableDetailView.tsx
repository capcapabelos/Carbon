// app/(app)/[slug]/catalog/components/TableDetailView.tsx
// Breadcrumb → title row → Tabs shell. Manual `selectedIndex` state with
// conditionally-rendered panels, not Tabs/TabPanels — the one real
// in-repo precedent (CarbonSqlEditor.tsx) doesn't use TabPanels either.
'use client';

import { useState } from 'react';
import { Breadcrumb, BreadcrumbItem, Button, IconButton, Tabs, TabList, Tab, Tag } from '@carbon/react';
import { StarFilled, Star, Share, Column, DataTable as DataTableIcon, Information, Table as TableIcon, View } from '@carbon/icons-react';
import type { CatalogSampleRow, CatalogTable } from '../types';
import { GOVERNANCE_LABEL, GOVERNANCE_TAG_TYPE, KIND_LABEL, KIND_TAG_TYPE } from './tagTypes';
import ColumnsTable from './ColumnsTable';
import PreviewTable from './PreviewTable';
import TableDetailsPanel from './TableDetailsPanel';
import styles from '../catalog.module.css';

interface TableDetailViewProps {
  table: CatalogTable;
  databaseName: string;
  schemaName: string;
  sampleRows: CatalogSampleRow[];
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onNavigateToRoot: () => void;
  onNavigateToDatabase: () => void;
  onNavigateToSchema: () => void;
}

export default function TableDetailView({
  table,
  databaseName,
  schemaName,
  sampleRows,
  isFavorite,
  onToggleFavorite,
  onNavigateToRoot,
  onNavigateToDatabase,
  onNavigateToSchema,
}: TableDetailViewProps) {
  const [tab, setTab] = useState(0);
  const KindGlyph = table.kind === 'view' ? View : TableIcon;

  return (
    <div className={styles.detailHeader}>
      <Breadcrumb noTrailingSlash className={styles.detailBreadcrumb}>
        <BreadcrumbItem href="#" onClick={(e) => { e.preventDefault(); onNavigateToRoot(); }}>
          Data Catalog
        </BreadcrumbItem>
        <BreadcrumbItem href="#" onClick={(e) => { e.preventDefault(); onNavigateToDatabase(); }}>
          {databaseName}
        </BreadcrumbItem>
        <BreadcrumbItem href="#" onClick={(e) => { e.preventDefault(); onNavigateToSchema(); }}>
          {schemaName}
        </BreadcrumbItem>
      </Breadcrumb>

      <div className={styles.detailTitleRow}>
        <KindGlyph size={24} aria-hidden="true" />
        <h1 className={styles.detailTitle}>{table.name}</h1>
        <div className={styles.detailTags}>
          <Tag type={GOVERNANCE_TAG_TYPE[table.governanceStatus]} size="sm">
            {GOVERNANCE_LABEL[table.governanceStatus]}
          </Tag>
          <Tag type={KIND_TAG_TYPE[table.kind]} size="sm">
            {KIND_LABEL[table.kind]}
          </Tag>
        </div>
        <div className={styles.detailActions}>
          <IconButton kind="ghost" size="sm" label={isFavorite ? 'Remove from favorites' : 'Add to favorites'} onClick={onToggleFavorite}>
            {isFavorite ? <StarFilled size={16} /> : <Star size={16} />}
          </IconButton>
          <Button kind="secondary" size="sm" renderIcon={Share}>
            Share
          </Button>
        </div>
      </div>

      <Tabs selectedIndex={tab} onChange={({ selectedIndex }) => setTab(selectedIndex)}>
        <TabList aria-label="Table detail sections">
          <Tab renderIcon={Column}>Schema</Tab>
          <Tab renderIcon={DataTableIcon}>Preview</Tab>
          <Tab renderIcon={Information}>Details</Tab>
        </TabList>
      </Tabs>

      <div className={styles.tabsWrap}>
        {tab === 0 && <ColumnsTable columns={table.columns} />}
        {tab === 1 && <PreviewTable columns={table.columns} sampleRows={sampleRows} />}
        {tab === 2 && <TableDetailsPanel table={table} databaseName={databaseName} schemaName={schemaName} />}
      </div>
    </div>
  );
}
