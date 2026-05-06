/**
 * Schema Compiler — Persists validated schema into catalog tables
 * and manages PostgreSQL partial indexes on dataset_rows.
 *
 * The catalog is the compiled artifact that a future query engine
 * reads to translate graph queries → SQL JOINs over dataset_rows.
 */

import workerDb from '@/lib/db/worker-pool';
import {
  registerSchemaDependency,
  unregisterSchemaDependency,
} from '@/lib/datasets/schemaDependencies';
import type {
  SchemaExtractionResult,
  Diagnostic,
  CompiledCatalog,
  CompiledNodeLabel,
  CompiledEdgeLabel,
  CompiledProperty,
  CatalogStatus,
} from './catalog-types';

// ── Safety helpers ──────────────────────────────────────────────────

/** Short prefix from a UUID (first 8 chars) for index names. */
function shortId(uuid: string): string {
  return uuid.replace(/-/g, '').slice(0, 8);
}

/** Sanitise a label for use in a PostgreSQL identifier. */
function safeName(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 30);
}

/** Validate a UUID format (prevents injection via dataset IDs). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUuid(val: string): boolean {
  return UUID_RE.test(val);
}

/** Sanitise a column name for safe use inside data->>'...' expressions.
 *  Only allows alphanumeric, underscore, hyphen, space, and dot.
 *  Rejects anything else to prevent SQL injection via JSONB key. */
const SAFE_COLUMN_RE = /^[a-zA-Z0-9_ .\-]+$/;
function isSafeColumnName(name: string): boolean {
  return SAFE_COLUMN_RE.test(name) && name.length > 0 && name.length <= 128;
}

/** Escape a string for use inside a PostgreSQL single-quoted literal.
 *  Doubles any single quotes: O'Brien → O''Brien. */
function escSql(val: string): string {
  return val.replace(/'/g, "''");
}

/** Quote a PostgreSQL identifier (double-quote delimited). */
function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

// ── Main ────────────────────────────────────────────────────────────

export async function compileSchema(
  graphId: string,
  userId: string,
  workspaceId: string,
  extraction: SchemaExtractionResult,
  diagnostics: Diagnostic[],
): Promise<CompiledCatalog> {
  const hasErrors = diagnostics.some((d) => d.level === 'error');
  const status: CatalogStatus = hasErrors ? 'invalid' : 'valid';

  // ── Phase 1: Transactional catalog writes ─────────────────────
  const result = await workerDb.withClient(async (client) => {
    await client.query('BEGIN');

    try {
      // 1. Upsert graph_catalogs
      const catalogRow = await client.query<{
        id: string;
        version: number;
      }>(
        `INSERT INTO graph_catalogs (graph_id, workspace_id, created_by, status, compiled_at, diagnostics)
         VALUES ($1, $2, $3, $4, NOW(), $5)
         ON CONFLICT (graph_id)
         DO UPDATE SET
           version = graph_catalogs.version + 1,
           status = EXCLUDED.status,
           compiled_at = NOW(),
           diagnostics = EXCLUDED.diagnostics
         RETURNING id, version`,
        [graphId, workspaceId, userId, status, JSON.stringify(diagnostics)],
      );
      if (!catalogRow.rows[0]) {
        throw new Error('Failed to upsert graph_catalogs — no row returned');
      }
      const catalogId = catalogRow.rows[0].id;
      const version = catalogRow.rows[0].version;

      // 2. Clear existing labels (CASCADE deletes properties + edge labels)
      await client.query(
        'DELETE FROM graph_edge_labels WHERE catalog_id = $1',
        [catalogId],
      );
      await client.query(
        'DELETE FROM graph_node_labels WHERE catalog_id = $1',
        [catalogId],
      );

      // 3. Insert node labels + properties
      const nodeLabelMap = new Map<string, string>(); // canvasNodeId → db id
      const compiledNodes: CompiledNodeLabel[] = [];

      for (const node of extraction.nodes) {
        if (!node.datasetId) continue;
        const idCols = node.properties
          .filter((p) => p.isId)
          .map((p) => p.column);
        if (idCols.length === 0) continue;

        const indexedProps = new Set<string>();
        for (const idx of node.indexes) {
          for (const p of idx.properties) indexedProps.add(p);
        }

        const nlRow = await client.query<{ id: string }>(
          `INSERT INTO graph_node_labels
             (catalog_id, canvas_node_id, label, dataset_id, id_columns)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [catalogId, node.canvasNodeId, node.label, node.datasetId, idCols],
        );
        if (!nlRow.rows[0]) {
          throw new Error(`Failed to insert node label "${node.label}"`);
        }
        const nlId = nlRow.rows[0].id;
        nodeLabelMap.set(node.canvasNodeId, nlId);

        const compiledProps: CompiledProperty[] = [];
        for (let i = 0; i < node.properties.length; i++) {
          const p = node.properties[i];
          const isIndexed = indexedProps.has(p.name) || p.isId;
          await client.query(
            `INSERT INTO graph_node_properties
               (node_label_id, property_name, column_name, data_type,
                is_id, is_nullable, is_indexed, sort_order)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [nlId, p.name, p.column, p.type, p.isId, !p.isId, isIndexed, i],
          );
          compiledProps.push({
            name: p.name,
            column: p.column,
            dataType: p.type,
            isId: p.isId,
            isNullable: !p.isId,
            isIndexed,
          });
        }

        compiledNodes.push({
          id: nlId,
          canvasNodeId: node.canvasNodeId,
          label: node.label,
          datasetId: node.datasetId,
          datasetName: '',
          idColumns: idCols,
          properties: compiledProps,
        });
      }

      // 4. Insert edge labels + properties
      const compiledEdges: CompiledEdgeLabel[] = [];

      for (const edge of extraction.edges) {
        const srcLabelId = nodeLabelMap.get(edge.sourceCanvasNodeId);
        const tgtLabelId = nodeLabelMap.get(edge.targetCanvasNodeId);
        if (!srcLabelId || !tgtLabelId) {
          console.warn(
            `[schema-compiler] Edge "${edge.label}" (${edge.canvasEdgeId}) skipped: ` +
              `source=${srcLabelId ? 'found' : 'missing'}, target=${tgtLabelId ? 'found' : 'missing'}`,
          );
          continue;
        }

        const indexedProps = new Set<string>();
        for (const idx of edge.indexes) {
          for (const p of idx.properties) indexedProps.add(p);
        }

        const elRow = await client.query<{ id: string }>(
          `INSERT INTO graph_edge_labels
             (catalog_id, canvas_edge_id, label, dataset_id,
              source_label_id, target_label_id, from_column, to_column, cardinality)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id`,
          [
            catalogId,
            edge.canvasEdgeId,
            edge.label,
            edge.datasetId || null,
            srcLabelId,
            tgtLabelId,
            edge.nodeMapping.fromColumn,
            edge.nodeMapping.toColumn,
            edge.cardinality || 'N:M',
          ],
        );
        if (!elRow.rows[0]) {
          throw new Error(`Failed to insert edge label "${edge.label}"`);
        }
        const elId = elRow.rows[0].id;

        // Only insert properties when the edge has a backing dataset.
        const compiledProps: CompiledProperty[] = [];
        if (edge.datasetId) {
          for (let i = 0; i < edge.properties.length; i++) {
            const p = edge.properties[i];
            const isIndexed = indexedProps.has(p.name);
            await client.query(
              `INSERT INTO graph_edge_properties
                 (edge_label_id, property_name, column_name, data_type,
                  is_indexed, sort_order)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [elId, p.name, p.column, p.type, isIndexed, i],
            );
            compiledProps.push({
              name: p.name,
              column: p.column,
              dataType: p.type,
              isId: false,
              isNullable: true,
              isIndexed,
            });
          }
        }

        const srcNode = extraction.nodes.find(
          (n) => n.canvasNodeId === edge.sourceCanvasNodeId,
        );
        const tgtNode = extraction.nodes.find(
          (n) => n.canvasNodeId === edge.targetCanvasNodeId,
        );

        compiledEdges.push({
          id: elId,
          canvasEdgeId: edge.canvasEdgeId,
          label: edge.label,
          datasetId: edge.datasetId,
          sourceLabelId: srcLabelId,
          sourceLabel: srcNode?.label ?? '',
          targetLabelId: tgtLabelId,
          targetLabel: tgtNode?.label ?? '',
          fromColumn: edge.nodeMapping.fromColumn,
          toColumn: edge.nodeMapping.toColumn,
          cardinality: edge.cardinality,
          properties: compiledProps,
        });
      }

      await client.query('COMMIT');

      return {
        catalogId,
        version,
        nodeLabels: compiledNodes,
        edgeLabels: compiledEdges,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  });

  // ── Phase 2: Index management (outside transaction) ───────────
  // Only run index management for valid schemas.
  if (status === 'valid') {
    await manageIndexes(result.catalogId, extraction);
  }

  // ── Phase 3 of schema-enforcement: declare dataset dependencies.
  // Aggregate every column the catalog reads, grouped by dataset_id.
  // Drop the old set first (the recompile may have changed which
  // datasets are referenced) and re-register the current truth.
  // Both valid and invalid catalogs participate — knowing what an
  // invalid catalog WANTED is itself useful debugging info.
  await unregisterSchemaDependency('graph_catalog', result.catalogId);
  const refsByDataset = new Map<string, Set<string>>();
  for (const node of result.nodeLabels) {
    if (!node.datasetId) continue;
    const refs = refsByDataset.get(node.datasetId) ?? new Set<string>();
    for (const c of node.idColumns) refs.add(c);
    for (const p of node.properties) refs.add(p.column);
    refsByDataset.set(node.datasetId, refs);
  }
  for (const edge of result.edgeLabels) {
    if (!edge.datasetId) continue;
    const refs = refsByDataset.get(edge.datasetId) ?? new Set<string>();
    if (edge.fromColumn) refs.add(edge.fromColumn);
    if (edge.toColumn) refs.add(edge.toColumn);
    for (const p of edge.properties) refs.add(p.column);
    refsByDataset.set(edge.datasetId, refs);
  }
  await Promise.all(
    Array.from(refsByDataset.entries()).map(([datasetId, refs]) =>
      registerSchemaDependency({
        workspaceId,
        consumerKind: 'graph_catalog',
        consumerId: result.catalogId,
        datasetId,
        columnRefs: Array.from(refs),
        followMode: 'auto_compatible',
        metadata: { graphId, status },
      }),
    ),
  );

  return {
    id: result.catalogId,
    graphId,
    version: result.version,
    status,
    compiledAt: new Date().toISOString(),
    nodeLabels: result.nodeLabels,
    edgeLabels: result.edgeLabels,
    diagnostics,
  };
}

// ── Index management ────────────────────────────────────────────────

interface DesiredIndex {
  name: string;
  datasetId: string;
  column: string;
  purpose: 'node_id' | 'edge_fk' | 'property';
}

/** Build the CREATE INDEX DDL safely from validated parts. */
function buildIndexDdl(idx: DesiredIndex): string | null {
  // Validate dataset ID is a real UUID (prevents injection)
  if (!isValidUuid(idx.datasetId)) {
    console.warn(`[schema-compiler] Skipping index ${idx.name}: invalid dataset UUID`);
    return null;
  }
  // Validate column name is safe
  if (!isSafeColumnName(idx.column)) {
    console.warn(`[schema-compiler] Skipping index ${idx.name}: unsafe column name "${idx.column}"`);
    return null;
  }

  // Property indexes use GIN trigram for efficient ILIKE '%val%' searches.
  // ID and FK indexes use B-tree for exact match (= ANY(...)).
  if (idx.purpose === 'property') {
    return (
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${quoteIdent(idx.name)} ` +
      `ON dataset_rows USING gin ((data->>'${escSql(idx.column)}') gin_trgm_ops) ` +
      `WHERE dataset_id = '${idx.datasetId}'`
    );
  }

  return (
    `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${quoteIdent(idx.name)} ` +
    `ON dataset_rows ((data->>'${escSql(idx.column)}')) ` +
    `WHERE dataset_id = '${idx.datasetId}'`
  );
}

async function manageIndexes(
  catalogId: string,
  extraction: SchemaExtractionResult,
): Promise<void> {
  const prefix = `gidx_${shortId(catalogId)}`;
  const desired: DesiredIndex[] = [];

  // Node ID indexes
  for (const node of extraction.nodes) {
    if (!node.datasetId) continue;
    const idCols = node.properties.filter((p) => p.isId);
    for (const col of idCols) {
      const name = `${prefix}_${safeName(node.label)}_${safeName(col.column)}`;
      desired.push({
        name,
        datasetId: node.datasetId,
        column: col.column,
        purpose: 'node_id',
      });
    }
  }

  // Edge FK indexes
  for (const edge of extraction.edges) {
    if (!edge.datasetId) continue;
    const label = safeName(edge.label || edge.canvasEdgeId);
    if (edge.nodeMapping.fromColumn) {
      desired.push({
        name: `${prefix}_${label}_from`,
        datasetId: edge.datasetId,
        column: edge.nodeMapping.fromColumn,
        purpose: 'edge_fk',
      });
    }
    if (edge.nodeMapping.toColumn) {
      desired.push({
        name: `${prefix}_${label}_to`,
        datasetId: edge.datasetId,
        column: edge.nodeMapping.toColumn,
        purpose: 'edge_fk',
      });
    }
  }

  // Node/edge property indexes (user-declared)
  for (const node of extraction.nodes) {
    if (!node.datasetId) continue;
    for (const idx of node.indexes) {
      for (const propName of idx.properties) {
        const prop = node.properties.find((p) => p.name === propName);
        if (!prop || prop.isId) continue;
        const name = `${prefix}_${safeName(node.label)}_${safeName(prop.column)}`;
        if (desired.some((d) => d.name === name)) continue;
        desired.push({
          name,
          datasetId: node.datasetId,
          column: prop.column,
          purpose: 'property',
        });
      }
    }
  }

  // Fetch existing managed indexes for this catalog
  const existingRows = await workerDb.query<{ id: string; index_name: string }>(
    'SELECT id, index_name FROM graph_managed_indexes WHERE catalog_id = $1',
    [catalogId],
  );
  const existingNames = new Set(existingRows.rows.map((r) => r.index_name));
  const desiredNames = new Set(desired.map((d) => d.name));

  // Drop stale indexes
  for (const row of existingRows.rows) {
    if (!desiredNames.has(row.index_name)) {
      try {
        await workerDb.query(
          `DROP INDEX CONCURRENTLY IF EXISTS ${quoteIdent(row.index_name)}`,
        );
      } catch {
        // Index may not exist (crash recovery) — safe to ignore.
      }
      await workerDb.query(
        'DELETE FROM graph_managed_indexes WHERE id = $1',
        [row.id],
      );
    }
  }

  // Create new indexes
  for (const idx of desired) {
    if (existingNames.has(idx.name)) continue;
    const ddl = buildIndexDdl(idx);
    if (!ddl) continue;
    try {
      await workerDb.query(ddl);
      await workerDb.query(
        `INSERT INTO graph_managed_indexes
           (catalog_id, index_name, dataset_id, expression, purpose)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (index_name) DO NOTHING`,
        [catalogId, idx.name, idx.datasetId, ddl, idx.purpose],
      );
    } catch (err) {
      console.warn(`[schema-compiler] Index creation failed for ${idx.name}:`, err);
    }
  }
}
