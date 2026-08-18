// app/(app)/[slug]/warehouse/components/ItemDetail.tsx
// Item detail — breadcrumb, title + TierBadge + Actions menu, 7 tabs
// (Overview/Details/History/Permissions/ACP/Data quality/Charts). The
// Actions menu is 1:1 with legacy's (Detailed view, SQL Console, Analyze in
// code workspaces, Download CSV, Create new flow, See in lineage
// [datasets/unstructured only]).
'use client';

import { useRef, useState } from 'react';
import { MenuButton, MenuItem, Tabs, TabList, Tab } from '@carbon/react';
import {
  View,
  Terminal,
  Notebook,
  Download,
  FlowData,
  ChartRelationship,
  Column,
  Information,
  Time as TimeIcon,
} from '@carbon/icons-react';
import type { DatasetDescriptor, DatasetTransaction, WarehouseItemKind, WarehouseItemRow } from '../types';
import { iconForItemKind, itemKindLabel } from './itemIcons';
import { WarehouseBreadcrumb } from './shared';
import TierBadge from './TierBadge';
import ItemOverviewTab from './ItemOverviewTab';
import ItemDetailsTab from './ItemDetailsTab';
import ItemHistoryTab from './ItemHistoryTab';
import ItemStubTab from './ItemStubTab';
import ItemPermissionsTab from './ItemPermissionsTab';
import AcpSection from './AcpSection';
import { useSlidingTabIndicator } from '@/lib/hooks/useSlidingTabIndicator';
import styles from '../warehouse.module.css';

interface ItemDetailProps {
  item: WarehouseItemRow;
  itemKind: WarehouseItemKind;
  catalogName: string;
  schemaName: string;
  descriptor: DatasetDescriptor | undefined;
  history: DatasetTransaction[];
  onSaveDescription: (v: string | null) => Promise<void>;
  onNavigateHome: () => void;
  onNavigateCatalog: () => void;
  onNavigateSchema: () => void;
  onOpenPreview: () => void;
  onOpenSqlConsole: () => void;
  onOpenJupyter: () => void;
  onDownloadCsv: () => void;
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
  onNavigateHome,
  onNavigateCatalog,
  onNavigateSchema,
  onOpenPreview,
  onOpenSqlConsole,
  onOpenJupyter,
  onDownloadCsv,
  onCreatePipeline,
  onSeeInLineage,
}: ItemDetailProps) {
  const [tab, setTab] = useState(0);
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabIndicator = useSlidingTabIndicator(tabsRef, tab);
  const Icon = iconForItemKind(itemKind);
  const name = item.display_name || item.name;
  const fqn = `${catalogName}.${schemaName}.${name}`;

  const showLineage = itemKind === 'table' || itemKind === 'unstructured';

  return (
    <div className={styles.detailHeader}>
      <WarehouseBreadcrumb
        items={[
          { label: 'Catalog', onClick: onNavigateHome },
          { label: catalogName, onClick: onNavigateCatalog },
          { label: schemaName, onClick: onNavigateSchema },
          { label: name },
        ]}
      />

      <div className={styles.detailTitleRow}>
        <Icon size={24} aria-hidden="true" />
        <div className={styles.detailTitleGroup}>
          <h1 className={styles.detailTitle}>{name}</h1>
          <span className={styles.detailTypeLabel}>{itemKindLabel(itemKind)}</span>
        </div>
        <TierBadge tier={item.tier} kind={itemKind} />
        <div className={styles.detailActions}>
          <MenuButton label="Actions" kind="tertiary" size="sm">
            <MenuItem label="Detailed view" renderIcon={View} onClick={onOpenPreview} />
            <MenuItem label="SQL Console" renderIcon={Terminal} onClick={onOpenSqlConsole} />
            <MenuItem label="Analyze in code workspaces" renderIcon={Notebook} onClick={onOpenJupyter} />
            <MenuItem label="Download as CSV" renderIcon={Download} onClick={onDownloadCsv} />
            <MenuItem label="Create new flow" renderIcon={FlowData} onClick={onCreatePipeline} />
            {showLineage && <MenuItem label="See in lineage" renderIcon={ChartRelationship} onClick={onSeeInLineage} />}
          </MenuButton>
        </div>
      </div>

      <div ref={tabsRef} className={styles.tabBarSlide}>
        <Tabs selectedIndex={tab} onChange={({ selectedIndex }) => setTab(selectedIndex)}>
          <TabList aria-label="Item detail sections">
            <Tab renderIcon={Column}>Overview</Tab>
            <Tab renderIcon={Information}>Details</Tab>
            <Tab renderIcon={TimeIcon}>History</Tab>
            <Tab>Permissions</Tab>
            <Tab>ACP</Tab>
            <Tab>Data quality</Tab>
            <Tab>Charts</Tab>
          </TabList>
        </Tabs>
        <span className={styles.tabIndicator} style={{ left: tabIndicator.left, width: tabIndicator.width }} />
      </div>

      <div className={styles.tabsWrap}>
        {tab === 0 && (
          <ItemOverviewTab description={item.description} onSaveDescription={onSaveDescription} columns={descriptor?.schema ?? []} />
        )}
        {tab === 1 && (descriptor ? <ItemDetailsTab item={item} descriptor={descriptor} fqn={fqn} /> : <p className={styles.emptyHint}>Loading…</p>)}
        {tab === 2 && <ItemHistoryTab history={history} />}
        {tab === 3 && <ItemPermissionsTab objectName={name} datasetId={item.id} />}
        {tab === 4 && <AcpSection entityKind="dataset" entityName={name} />}
        {tab === 5 && <ItemStubTab title="Data quality" />}
        {tab === 6 && <ItemStubTab title="Charts" />}
      </div>
    </div>
  );
}
