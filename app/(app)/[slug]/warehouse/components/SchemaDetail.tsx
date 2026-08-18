// app/(app)/[slug]/warehouse/components/SchemaDetail.tsx
// Schema detail — breadcrumb, title, object-type pill switcher (only
// Tables/Volumes/Unstructured wired, the other 4 stay disabled segments —
// matches legacy exactly), Overview/Permissions/ACP/Details tabs, "About
// this schema" rail.
'use client';

import { useRef, useState } from 'react';
import {
  MenuButton,
  MenuItem,
  ContentSwitcher,
  Switch,
  Search,
  Tabs,
  TabList,
  Tab,
} from '@carbon/react';
import {
  DataViewAlt, Table as TableIcon, Box, Document,
  FlowStream, Model, View, Function as FunctionIcon, Column,
} from '@carbon/icons-react';
import type { CatalogNode, SchemaNode, WarehouseItemRow } from '../types';
import { WarehouseBreadcrumb, EditableDescription, fmtDate } from './shared';
import ItemStubTab from './ItemStubTab';
import AcpSection from './AcpSection';
import { useSlidingTabIndicator } from '@/lib/hooks/useSlidingTabIndicator';
import styles from '../warehouse.module.css';

function DockerIcon({ size = 16 }: { size?: number }) {
  return <img src="/logos/docker.webp" alt="" width={size} height={size} style={{ display: 'block' }} />;
}

const OBJECT_TYPES = ['Tables', 'Volumes', 'Unstructured', 'Models', 'Functions', 'Services', 'Connections'] as const;
type ObjectType = (typeof OBJECT_TYPES)[number];
const WIRED: ReadonlySet<ObjectType> = new Set(['Tables', 'Volumes', 'Unstructured']);

function itemsFor(schema: SchemaNode, objectType: ObjectType): WarehouseItemRow[] {
  if (objectType === 'Tables') return schema.datasets;
  if (objectType === 'Volumes') return schema.volumes;
  if (objectType === 'Unstructured') return schema.unstructuredDatasets;
  return [];
}

interface SchemaDetailProps {
  catalog: CatalogNode;
  schema: SchemaNode;
  onSaveComment: (comment: string | null) => Promise<void>;
  onSelectItem: (itemId: string, itemKind: 'table' | 'volume' | 'unstructured') => void;
  onNavigateHome: () => void;
  onNavigateCatalog: () => void;
  /** Reuses the same media-set destination picker as the top-bar "New"
   *  menu's "Create a volume" (see CreateMenu.tsx) — a volume IS a media
   *  set here. The current schema is already the active selection when
   *  this view is mounted, so the picker seeds its destination from it
   *  automatically, no extra params needed. */
  onCreateVolume: () => void;
}

const KIND_BY_OBJECT_TYPE: Record<'Tables' | 'Volumes' | 'Unstructured', 'table' | 'volume' | 'unstructured'> = {
  Tables: 'table',
  Volumes: 'volume',
  Unstructured: 'unstructured',
};

export default function SchemaDetail({ catalog, schema, onSaveComment, onSelectItem, onNavigateHome, onNavigateCatalog, onCreateVolume }: SchemaDetailProps) {
  const [tab, setTab] = useState(0);
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabIndicator = useSlidingTabIndicator(tabsRef, tab);
  const [objectType, setObjectType] = useState<ObjectType>('Tables');
  const [filter, setFilter] = useState('');

  const counts: Record<ObjectType, number> = {
    Tables: schema.datasets.length,
    Volumes: schema.volumes.length,
    Unstructured: schema.unstructuredDatasets.length,
    Models: 0,
    Functions: 0,
    Services: 0,
    Connections: 0,
  };

  const q = filter.trim().toLowerCase();
  const items = itemsFor(schema, objectType).filter((item) => !q || (item.display_name || item.name).toLowerCase().includes(q));
  const rowIcon = objectType === 'Volumes' ? Box : objectType === 'Unstructured' ? Document : TableIcon;

  return (
    <div className={styles.detailHeader}>
      <WarehouseBreadcrumb
        items={[
          { label: 'Catalog', onClick: onNavigateHome },
          { label: catalog.name, onClick: onNavigateCatalog },
          { label: schema.name },
        ]}
      />

      <div className={styles.detailTitleRow}>
        <DataViewAlt size={24} aria-hidden="true" />
        <div className={styles.detailTitleGroup}>
          <h1 className={styles.detailTitle}>{schema.name}</h1>
          <span className={styles.detailTypeLabel}>Schema</span>
        </div>
        <div className={styles.detailActions}>
          <MenuButton label="Create" kind="primary" size="sm">
            <MenuItem label="Dataset" renderIcon={TableIcon} disabled />
            <MenuItem label="Volume" renderIcon={Box} onClick={onCreateVolume} />
            <MenuItem label="Topic" renderIcon={FlowStream} disabled />
            <MenuItem label="Model" renderIcon={Model} disabled />
            <MenuItem label="View" renderIcon={View} disabled />
            <MenuItem label="Function" renderIcon={FunctionIcon} disabled />
            <MenuItem label="Dataset format" renderIcon={Column} disabled />
            <MenuItem label="Docker image" renderIcon={DockerIcon} disabled />
          </MenuButton>
        </div>
      </div>

      <div ref={tabsRef} className={styles.tabBarSlide}>
        <Tabs selectedIndex={tab} onChange={({ selectedIndex }) => setTab(selectedIndex)}>
          <TabList aria-label="Schema detail sections">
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
              <EditableDescription value={schema.comment} onSave={onSaveComment} />

              <ContentSwitcher
                size="sm"
                selectedIndex={OBJECT_TYPES.indexOf(objectType)}
                onChange={({ index }) => {
                  const next = OBJECT_TYPES[index as number];
                  if (WIRED.has(next)) setObjectType(next);
                }}
                className={styles.objectTypeSwitcher}
              >
                {OBJECT_TYPES.map((o) => (
                  <Switch key={o} name={o} text={`${o} (${counts[o]})`} disabled={!WIRED.has(o)} />
                ))}
              </ContentSwitcher>

              <Search
                size="sm"
                labelText={`Filter ${objectType.toLowerCase()}`}
                placeholder={`Filter ${objectType.toLowerCase()}…`}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className={styles.schemaItemFilter}
              />

              {items.length === 0 ? (
                <p className={styles.emptyHint}>No {objectType.toLowerCase()}.</p>
              ) : (
                <ul className={styles.simpleList}>
                  {items.map((item) => {
                    const Icon = rowIcon;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          className={styles.simpleListRow}
                          onClick={() => onSelectItem(item.id, KIND_BY_OBJECT_TYPE[objectType as 'Tables' | 'Volumes' | 'Unstructured'])}
                        >
                          <Icon size={16} aria-hidden="true" />
                          <span className={styles.homeRowLabel}>{item.display_name || item.name}</span>
                          <span className={styles.homeRowMeta}>{item.created_by || '—'}</span>
                          <span className={styles.homeRowMeta}>{fmtDate(item.created_at || item.updated_at)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
          {tab === 1 && <ItemStubTab title="Permissions" />}
          {tab === 2 && <AcpSection entityKind="schema" entityName={schema.name} />}
          {tab === 3 && <ItemStubTab title="Details" />}
        </div>

        <aside className={styles.aboutRail}>
          <p className={styles.aboutTitle}>About this schema</p>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Owner</span>
            <span className={styles.aboutValue}>{schema.owner || '—'}</span>
          </div>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Type</span>
            <span className={styles.aboutValue}>Schema</span>
          </div>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Tables</span>
            <span className={styles.aboutValue}>{schema.datasets.length}</span>
          </div>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Volumes</span>
            <span className={styles.aboutValue}>{schema.volumes.length}</span>
          </div>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Unstructured</span>
            <span className={styles.aboutValue}>{schema.unstructuredDatasets.length}</span>
          </div>
          {schema.created_at && (
            <div className={styles.aboutRow}>
              <span className={styles.aboutKey}>Created</span>
              <span className={styles.aboutValue}>{fmtDate(schema.created_at)}</span>
            </div>
          )}
          <p className={styles.aboutTitle}>Tags</p>
          <p className={styles.aboutValue}>—</p>
        </aside>
      </div>
    </div>
  );
}
