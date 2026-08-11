// app/(app)/[slug]/dataprep/components/ExploreSourceStage.tsx
// The Stage content for a REAL connected source node — a 'src-database'
// node with `logoSrc` (+ `credentialId`/`service`) set, meaning
// FromSourceStage's "Save" actually dropped it on the canvas (see
// DataPrepClient's handleCreateSourceArtifact), not the generic "Index
// Data" placeholder (that one stays on SourceStage.tsx — see
// ArtifactInspector.tsx's resolveCustomStage).
//
// Loads this connection's REAL schema via GET /api/integrations/{service}/
// tables?credentialId=... — the same endpoint the full "Explore Source"
// screen (components/sources-carbon/explore/) uses for its resource list;
// that screen's own 3-column layout (tree + live remote row preview + sync
// panel) doesn't fit or apply here, so this is a purpose-built, single-pane
// read layout: schema groups (collapsed by default), each with a "select
// all in schema" checkbox plus one checkbox per table, a warehouse
// destination picker (WarehouseDestinationCard — the exact same component
// the real source-setup wizard's step 2 uses), and a Sync footer button.
//
// Selection + destination are real, wired state — but Sync itself is a
// placeholder confirmation, NOT the real PUT (which enqueues an actual sync
// job on a live worker: real credentials, real remote read, real writes
// into file_items). Wiring that is a separate, deliberate step.

'use client';

import { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import { Search, Tag, Checkbox, Button, InlineLoading, InlineNotification } from '@carbon/react';
import { ChevronRight } from '@carbon/icons-react';
import WarehouseDestinationCard, { type WarehouseDestination } from '@/components/sources-carbon/newsource/WarehouseDestinationCard';
import type { PrepNode } from '../types';
import styles from '../dataprep.module.css';

interface RemoteTable {
  name: string;
  schema: string;
  estimatedRows: number;
  columnsCount: number;
}

interface SchemaGroup {
  name: string;
  tables: RemoteTable[];
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

function tableKey(schema: string, table: string): string {
  return `${schema}.${table}`;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; tables: RemoteTable[] };

interface ExploreSourceStageProps {
  node: PrepNode;
}

export default function ExploreSourceStage({ node }: ExploreSourceStageProps) {
  const [search, setSearch] = useState('');
  // Starts empty — every schema group is collapsed on first load.
  const [expandedSchemas, setExpandedSchemas] = useState<Set<string>>(new Set());
  const [selectedTables, setSelectedTables] = useState<Set<string>>(new Set());
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [destination, setDestination] = useState<WarehouseDestination | null>(null);

  useEffect(() => {
    if (!node.credentialId || !node.service) {
      setState({ status: 'error', message: 'This connection has no stored credential to read a schema from.' });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    fetch(`/api/integrations/${node.service}/tables?credentialId=${encodeURIComponent(node.credentialId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (data.error) {
          setState({ status: 'error', message: data.message || data.error });
          return;
        }
        const tables: RemoteTable[] = (data.tables ?? []).map((t: { name: string; schema?: string; estimatedRows?: number; columnsCount?: number }) => ({
          name: t.name,
          schema: t.schema || 'public',
          estimatedRows: t.estimatedRows ?? 0,
          columnsCount: t.columnsCount ?? 0,
        }));
        setState({ status: 'ready', tables });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error', message: 'Could not reach this connection to load its schema.' });
      });
    return () => { cancelled = true; };
  }, [node.credentialId, node.service]);

  const schemas: SchemaGroup[] = useMemo(() => {
    if (state.status !== 'ready') return [];
    const bySchema = new Map<string, RemoteTable[]>();
    for (const t of state.tables) {
      const list = bySchema.get(t.schema) ?? [];
      list.push(t);
      bySchema.set(t.schema, list);
    }
    return Array.from(bySchema.entries())
      .map(([name, tables]) => ({ name, tables: [...tables].sort((a, b) => a.name.localeCompare(b.name)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [state]);

  const q = search.trim().toLowerCase();
  const filteredSchemas = useMemo(() => {
    if (!q) return schemas;
    return schemas
      .map((schema) => ({ ...schema, tables: schema.tables.filter((t) => t.name.toLowerCase().includes(q)) }))
      .filter((schema) => schema.name.toLowerCase().includes(q) || schema.tables.length > 0);
  }, [schemas, q]);

  const toggleSchemaOpen = (name: string) => {
    setExpandedSchemas((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleTable = (schema: string, table: string) => {
    const key = tableKey(schema, table);
    setSelectedTables((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSchemaAll = (schema: SchemaGroup) => {
    const keys = schema.tables.map((t) => tableKey(schema.name, t.name));
    const allSelected = keys.length > 0 && keys.every((k) => selectedTables.has(k));
    setSelectedTables((prev) => {
      const next = new Set(prev);
      keys.forEach((k) => (allSelected ? next.delete(k) : next.add(k)));
      return next;
    });
  };

  const totalTables = state.status === 'ready' ? state.tables.length : 0;
  const canSync = selectedTables.size > 0 && !!destination;

  // Not wired to the real PUT /api/integrations/{service}/tables yet — that
  // call enqueues an actual sync job on a live worker (real credentials,
  // real remote read, real writes into file_items). Placeholder confirmation
  // until that's explicitly turned on.
  const handleSync = () => {
    toast.info(
      `Would sync ${selectedTables.size} table${selectedTables.size === 1 ? '' : 's'} to ${destination?.catalogName}.${destination?.schemaName}`,
      { description: 'Not wired to the real sync job yet.' },
    );
  };

  return (
    <>
      <div className={styles.exploreSource}>
        <div className={styles.exploreSourceHeader}>
          {node.logoSrc && (
            <span className={styles.exploreSourceLogo}>
              <Image src={node.logoSrc} alt="" width={24} height={24} />
            </span>
          )}
          <div className={styles.exploreSourceHeaderText}>
            <span className={styles.exploreSourceName}>{node.label}</span>
            <span className={styles.exploreSourceMeta}>
              {state.status === 'ready' ? `${schemas.length} schema${schemas.length === 1 ? '' : 's'} · ${totalTables} table${totalTables === 1 ? '' : 's'}` : ' '}
            </span>
          </div>
        </div>

        {state.status === 'loading' && <InlineLoading description="Loading schema…" />}

        {state.status === 'error' && (
          <InlineNotification kind="error" lowContrast hideCloseButton title="Could not load schema" subtitle={state.message} />
        )}

        {state.status === 'ready' && (
          <>
            <div className={styles.exploreSourceSearch}>
              <Search
                size="sm"
                labelText="Search schemas and tables"
                placeholder="Search schemas and tables…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className={styles.exploreSourceTree}>
              {filteredSchemas.map((schema) => {
                const keys = schema.tables.map((t) => tableKey(schema.name, t.name));
                const selectedCount = keys.filter((k) => selectedTables.has(k)).length;
                const allSelected = keys.length > 0 && selectedCount === keys.length;
                const someSelected = selectedCount > 0 && !allSelected;
                const isOpen = expandedSchemas.has(schema.name) || !!q;
                return (
                  <div key={schema.name} className={styles.exploreSourceSchema}>
                    <div className={styles.exploreSourceSchemaRow}>
                      <Checkbox
                        id={`schema-${schema.name}`}
                        labelText={`Select all tables in ${schema.name}`}
                        hideLabel
                        checked={allSelected}
                        indeterminate={someSelected}
                        onChange={() => toggleSchemaAll(schema)}
                      />
                      <button type="button" className={styles.exploreSourceSchemaToggle} onClick={() => toggleSchemaOpen(schema.name)}>
                        <ChevronRight size={14} className={`${styles.exploreSourceSchemaChevron} ${isOpen ? styles.exploreSourceSchemaChevronOpen : ''}`} />
                        <span>{schema.name}</span>
                        <span className={styles.exploreSourceSchemaCount}>{schema.tables.length}</span>
                      </button>
                    </div>
                    {isOpen && schema.tables.map((table) => {
                      const key = tableKey(schema.name, table.name);
                      return (
                        <div key={key} className={styles.exploreSourceTableRow}>
                          <Checkbox
                            id={`table-${key}`}
                            labelText={table.name}
                            checked={selectedTables.has(key)}
                            onChange={() => toggleTable(schema.name, table.name)}
                          />
                          <Tag type="cool-gray" size="sm">{formatCount(table.estimatedRows)} rows</Tag>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              {filteredSchemas.length === 0 && (
                <p className={styles.stageHint}>No schemas or tables match &ldquo;{search}&rdquo;.</p>
              )}
            </div>

            <WarehouseDestinationCard value={destination} onChange={setDestination} direction="top" />
          </>
        )}
      </div>

      {state.status === 'ready' && (
        <div className={styles.inspectorFooter}>
          <Button kind="primary" size="lg" className={styles.inspectorSave} disabled={!canSync} onClick={handleSync}>
            Sync {selectedTables.size > 0 ? `${selectedTables.size} table${selectedTables.size === 1 ? '' : 's'}` : 'selected tables'}
          </Button>
        </div>
      )}
    </>
  );
}
