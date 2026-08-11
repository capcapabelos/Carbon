// app/(app)/[slug]/warehouse/components/ItemDetail.tsx
// Item detail — breadcrumb, title + TierBadge + Actions menu, 8 tabs
// (Overview/Sample Data/Details/History/Lineage/Permissions/Insights/
// Quality). The Actions menu is 1:1 with legacy's (Preview, SQL Console,
// Analyze in Jupyter, Download CSV, Create object type [datasets only],
// Create pipeline, See in lineage [datasets/unstructured only]), plus one
// addition: a "Promote to {tier}" item — legacy had a fully working
// promote handler (usePatchDataset here) with literally no UI trigger
// anywhere to invoke it; adding the missing button is exactly the kind of
// polish asked for, not new scope.
'use client';

import { useState } from 'react';
import { MenuButton, MenuItem, MenuItemDivider, Tabs, TabList, Tab } from '@carbon/react';
import {
  View,
  Terminal,
  Notebook,
  Download,
  DataBase,
  FlowData,
  ChartRelationship,
  ArrowUp,
  Column,
  DataTable as DataTableIcon,
  Information,
  Time as TimeIcon,
} from '@carbon/icons-react';
import type { DatasetDescriptor, DatasetTransaction, DatasetTier, WarehouseItemKind, WarehouseItemRow } from '../types';
import { TIER_META, tierOrNull, canPromote, TIER_ORDER } from '@/lib/datasets/tier';
import { iconForItemKind } from './itemIcons';
import { WarehouseBreadcrumb } from './shared';
import TierBadge from './TierBadge';
import ItemOverviewTab from './ItemOverviewTab';
import ItemSampleDataTab from './ItemSampleDataTab';
import ItemDetailsTab from './ItemDetailsTab';
import ItemHistoryTab from './ItemHistoryTab';
import ItemStubTab from './ItemStubTab';
import styles from '../warehouse.module.css';

interface ItemDetailProps {
  item: WarehouseItemRow;
  itemKind: WarehouseItemKind;
  catalogName: string;
  schemaName: string;
  descriptor: DatasetDescriptor | undefined;
  history: DatasetTransaction[];
  onSaveDescription: (v: string | null) => Promise<void>;
  onPromote: (to: DatasetTier) => void;
  onNavigateHome: () => void;
  onNavigateCatalog: () => void;
  onNavigateSchema: () => void;
  onOpenPreview: () => void;
  onOpenSqlConsole: () => void;
  onOpenJupyter: () => void;
  onDownloadCsv: () => void;
  onCreateObjectType: () => void;
  onCreatePipeline: () => void;
  onSeeInLineage: () => void;
}

export default function ItemDetail({
  item,
  itemKind,
  catalogName,
  schemaName,
  descriptor,
  history,
  onSaveDescription,
  onPromote,
  onNavigateHome,
  onNavigateCatalog,
  onNavigateSchema,
  onOpenPreview,
  onOpenSqlConsole,
  onOpenJupyter,
  onDownloadCsv,
  onCreateObjectType,
  onCreatePipeline,
  onSeeInLineage,
}: ItemDetailProps) {
  const [tab, setTab] = useState(0);
  const Icon = iconForItemKind(itemKind);
  const name = item.display_name || item.name;
  const fqn = `${catalogName}.${schemaName}.${name}`;

  const currentTier = itemKind === 'table' ? tierOrNull(item.tier) : null;
  const nextTier: DatasetTier | undefined = currentTier
    ? TIER_ORDER[TIER_ORDER.indexOf(currentTier) + 1]
    : TIER_ORDER[0];
  const canShowPromote = itemKind === 'table' && !!nextTier && canPromote(currentTier, nextTier);

  const isDataset = itemKind === 'table';
  const showLineage = itemKind === 'table' || itemKind === 'unstructured';

  return (
    <div className={styles.detailHeader}>
      <WarehouseBreadcrumb
        items={[
          { label: 'Data Warehouse', onClick: onNavigateHome },
          { label: catalogName, onClick: onNavigateCatalog },
          { label: schemaName, onClick: onNavigateSchema },
        ]}
      />

      <div className={styles.detailTitleRow}>
        <Icon size={24} aria-hidden="true" />
        <h1 className={styles.detailTitle}>{name}</h1>
        <TierBadge tier={item.tier} kind={itemKind} />
        <div className={styles.detailActions}>
          <MenuButton label="Actions" kind="tertiary" size="sm">
            <MenuItem label="Preview" renderIcon={View} onClick={onOpenPreview} />
            <MenuItem label="SQL Console" renderIcon={Terminal} onClick={onOpenSqlConsole} />
            <MenuItem label="Analyze in Jupyter" renderIcon={Notebook} onClick={onOpenJupyter} />
            <MenuItem label="Download as CSV" renderIcon={Download} onClick={onDownloadCsv} />
            {isDataset && <MenuItem label="Create object type" renderIcon={DataBase} onClick={onCreateObjectType} />}
            <MenuItem label="Create new pipeline" renderIcon={FlowData} onClick={onCreatePipeline} />
            {showLineage && <MenuItem label="See in lineage" renderIcon={ChartRelationship} onClick={onSeeInLineage} />}
            {canShowPromote && (
              <>
                <MenuItemDivider />
                <MenuItem label={`Promote to ${TIER_META[nextTier].label}`} renderIcon={ArrowUp} onClick={() => onPromote(nextTier)} />
              </>
            )}
          </MenuButton>
        </div>
      </div>

      <Tabs selectedIndex={tab} onChange={({ selectedIndex }) => setTab(selectedIndex)}>
        <TabList aria-label="Item detail sections">
          <Tab renderIcon={Column}>Overview</Tab>
          <Tab renderIcon={DataTableIcon}>Sample Data</Tab>
          <Tab renderIcon={Information}>Details</Tab>
          <Tab renderIcon={TimeIcon}>History</Tab>
          <Tab renderIcon={ChartRelationship}>Lineage</Tab>
          <Tab>Permissions</Tab>
          <Tab>Insights</Tab>
          <Tab>Quality</Tab>
        </TabList>
      </Tabs>

      <div className={styles.tabsWrap}>
        {tab === 0 && (
          <ItemOverviewTab description={item.description} onSaveDescription={onSaveDescription} columns={descriptor?.schema ?? []} />
        )}
        {tab === 1 && <ItemSampleDataTab datasetId={item.id} fqn={fqn} />}
        {tab === 2 && (descriptor ? <ItemDetailsTab item={item} descriptor={descriptor} fqn={fqn} /> : <p className={styles.emptyHint}>Loading…</p>)}
        {tab === 3 && <ItemHistoryTab history={history} />}
        {tab === 4 && (
          <ItemStubTab title="Lineage" description="Inter-item lineage lives in the Lineage app — use “See in lineage” from Actions." />
        )}
        {tab === 5 && <ItemStubTab title="Permissions" />}
        {tab === 6 && <ItemStubTab title="Insights" />}
        {tab === 7 && <ItemStubTab title="Quality" />}
      </div>
    </div>
  );
}
