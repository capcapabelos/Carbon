// app/(app)/[slug]/warehouse/components/ConnectionDetail.tsx
// Connection detail — same shell as CatalogDetail/SchemaDetail (breadcrumb,
// title row, sliding tabs, "about" rail), but for a Connection instead of a
// database/schema. A connection's "assets" are its discovered objects —
// same live discovery /integraciones' Explore tab already runs (GET
// /api/integrations/[service]/tables, cache-first on user_credentials.
// metadata.tables) — grouped into Schema → Table via useConnectionDiscovery,
// rendered as a tree (Overview tab) so a connection reads exactly like a
// database: schemas containing tables. Tab set otherwise mirrors the
// wizard's own steps (SourceSetupWizard.tsx: Nombre y Privilegios /
// Connection details / Metadata / Advanced options) so editing a connection
// after the fact uses the same vocabulary as creating one.
'use client';

import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Tabs, TabList, Tab, Tag, TreeView, TreeNode, Button, InlineLoading, Search } from '@carbon/react';
import { Connect, DataViewAlt, Table as TableIcon, Renew } from '@carbon/icons-react';
import type { WarehouseConnection } from './WarehouseTreeSidebar';
import { WarehouseBreadcrumb, fmtDate } from './shared';
import { selectFederado } from '@/lib/governance/federation-sql';
import ItemStubTab from './ItemStubTab';
import AcpSection from './AcpSection';
import { useConnectionDiscovery, fetchConnectionDiscovery } from '../hooks/useConnectionDiscovery';
import { keys } from '@/lib/query/keys';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import { useSlidingTabIndicator } from '@/lib/hooks/useSlidingTabIndicator';
import styles from '../warehouse.module.css';

interface ConnectionDetailProps {
  connection: WarehouseConnection;
  onNavigateHome: () => void;
  /**
   * Abre el SQL Editor. Con `query`, ya escrita.
   *
   * ⭐ Pulsar una TABLA plasma un `SELECT` contra la conexión — no lo ejecuta.
   * El usuario ve qué va a correr antes de correrlo, que es la diferencia entre
   * una ayuda y una sorpresa: detrás puede haber cien millones de filas y el
   * sistema es del cliente.
   */
  onOpenSqlConsole: (query?: string) => void;
}

export default function ConnectionDetail({ connection, onNavigateHome, onOpenSqlConsole }: ConnectionDetailProps) {
  const [tab, setTab] = useState(0);
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabIndicator = useSlidingTabIndicator(tabsRef, tab);

  const integration = IntegrationRegistry.getById(connection.serviceType);
  const isConnected = connection.connected === 'connected';

  const discovery = useConnectionDiscovery(connection.serviceType, connection.id, tab === 0);
  const [schemaFilter, setSchemaFilter] = useState('');
  const filteredSchemas = useMemo(() => {
    const schemas = discovery.data?.schemas ?? [];
    const q = schemaFilter.trim().toLowerCase();
    if (!q) return schemas;
    return schemas
      .map((schema) => schema.name.toLowerCase().includes(q)
        ? schema
        : { ...schema, tables: schema.tables.filter((t) => t.name.toLowerCase().includes(q)) })
      .filter((schema) => schema.name.toLowerCase().includes(q) || schema.tables.length > 0);
  }, [discovery.data, schemaFilter]);
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const fresh = await fetchConnectionDiscovery(connection.serviceType, connection.id, true);
      qc.setQueryData(keys.warehouse.connectionDiscovery(connection.id), fresh);
    } catch {
      /* discovery.error already renders below on next fetch attempt */
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className={styles.detailHeader}>
      <WarehouseBreadcrumb items={[{ label: 'Catalog', onClick: onNavigateHome }, { label: connection.name }]} />

      <div className={styles.detailTitleRow}>
        <Connect size={24} aria-hidden="true" />
        <div className={styles.detailTitleGroup}>
          <h1 className={styles.detailTitle}>{connection.name}</h1>
          <span className={styles.detailTypeLabel}>Connection · {integration?.name || connection.serviceType}</span>
        </div>
        <div className={styles.detailActions}>
          <Tag type={isConnected ? 'green' : 'gray'} size="md">
            {isConnected ? 'Connected' : 'Disconnected'}
          </Tag>
        </div>
      </div>

      <div ref={tabsRef} className={styles.tabBarSlide}>
        <Tabs selectedIndex={tab} onChange={({ selectedIndex }) => setTab(selectedIndex)}>
          <TabList aria-label="Connection detail sections">
            <Tab>Overview</Tab>
            <Tab>Privileges</Tab>
            <Tab>Connection settings</Tab>
            <Tab>Metadata</Tab>
            <Tab>Advanced options</Tab>
          </TabList>
        </Tabs>
        <span className={styles.tabIndicator} style={{ left: tabIndicator.left, width: tabIndicator.width }} />
      </div>

      <div className={styles.detailBody}>
        <div className={styles.detailContent}>
          {tab === 0 && (
            <>
              <div className={`${styles.permHeaderRow} ${styles.connectionSchemaHeader}`}>
                <p className={styles.sectionLabel}>
                  Schemas ({discovery.data?.schemas.length ?? 0}) · Tables ({discovery.data?.totalTables ?? 0})
                </p>
                <div className={styles.detailActions}>
                  <Button
                    kind="ghost"
                    size="sm"
                    renderIcon={Renew}
                    disabled={refreshing || discovery.isLoading}
                    onClick={handleRefresh}
                  >
                    Refresh
                  </Button>
                  <Search
                    size="sm"
                    labelText="Filter schemas and tables"
                    placeholder="Filter…"
                    value={schemaFilter}
                    onChange={(e) => setSchemaFilter(e.target.value)}
                    className={styles.inlineFilter}
                  />
                </div>
              </div>

              {discovery.isLoading || refreshing ? (
                <InlineLoading description={refreshing ? 'Refreshing schema…' : 'Discovering schema…'} />
              ) : discovery.isError ? (
                <p className={styles.emptyHint}>Couldn&apos;t discover this connection&apos;s schema: {discovery.error?.message}</p>
              ) : !discovery.data || discovery.data.schemas.length === 0 ? (
                <p className={styles.emptyHint}>
                  {discovery.data?.message || 'No objects discovered yet.'}
                </p>
              ) : filteredSchemas.length === 0 ? (
                <p className={styles.emptyHint}>No schemas or tables match &ldquo;{schemaFilter}&rdquo;.</p>
              ) : (
                <TreeView label="Discovered schema" hideLabel>
                  {filteredSchemas.map((schema) => (
                    <TreeNode key={schema.name} id={`${connection.id}::${schema.name}`} label={`${schema.name} (${schema.tables.length})`} renderIcon={DataViewAlt} defaultIsExpanded>
                      {schema.tables.map((t) => (
                        <TreeNode
                          key={t.name}
                          id={`${connection.id}::${schema.name}::${t.name}`}
                          renderIcon={TableIcon}
                          label={
                            <span className={styles.discoveredTableRow}>
                              <button
                                type="button"
                                className={styles.tableLinkButton}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  // El citado lo pone `selectFederado`, que vive junto al parser que ha de
                                  // volver a leer esto: los nombres del asistente llevan espacios y dos
                                  // puntos, y en este dialecto las comillas dobles son una CADENA.
                                  onOpenSqlConsole(selectFederado({
                                    conexion: connection.name, esquema: schema.name, tabla: t.name,
                                  }));
                                }}
                              >
                                {t.name}
                              </button>
                              <span className={styles.discoveredTableMeta}>{t.estimatedRows.toLocaleString()} rows · {t.columnsCount} cols</span>
                            </span>
                          }
                        />
                      ))}
                    </TreeNode>
                  ))}
                </TreeView>
              )}
            </>
          )}
          {tab === 1 && <AcpSection entityKind="connection" entityName={connection.name} />}
          {tab === 2 && <ItemStubTab title="Connection settings" description="Editing credentials from here isn't built yet." />}
          {tab === 3 && <ItemStubTab title="Metadata" />}
          {tab === 4 && <ItemStubTab title="Advanced options" />}
        </div>

        <aside className={styles.aboutRail}>
          <p className={styles.aboutTitle}>About this connection</p>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Service</span>
            <span className={styles.aboutValue}>{integration?.name || connection.serviceType}</span>
          </div>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Type</span>
            <span className={styles.aboutValue}>Connection</span>
          </div>
          <div className={styles.aboutRow}>
            <span className={styles.aboutKey}>Status</span>
            <span className={styles.aboutValue}>{isConnected ? 'Connected' : 'Disconnected'}</span>
          </div>
          {connection.lastUsed && (
            <div className={styles.aboutRow}>
              <span className={styles.aboutKey}>Last used</span>
              <span className={styles.aboutValue}>{fmtDate(connection.lastUsed)}</span>
            </div>
          )}
          <p className={styles.aboutTitle}>Tags</p>
          <p className={styles.aboutValue}>—</p>
        </aside>
      </div>
    </div>
  );
}
