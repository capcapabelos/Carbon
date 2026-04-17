// lib/neo4j/graph-embeddings.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Embedding Engine v1.0 — Semantic vectors for all Twin nodes
// ═══════════════════════════════════════════════════════════════════
//
// PURPOSE:
//   Generates vector embeddings for every node in the Twin graph.
//   Uses Google Gemini Embedding API (gemini-embedding-001) via raw
//   REST — zero new dependencies. Embeddings enable semantic search,
//   similarity discovery, and future GraphRAG capabilities.
//
// ARCHITECTURE:
//   1. nodeToText() — serializes each node label into a meaningful
//      text string that captures its semantic identity.
//   2. embedBatch() — calls Gemini batchEmbedContents API with
//      up to 100 texts per request. Retry with exponential backoff.
//   3. embedAllNodes() — delta processor: finds all nodes where
//      embeddingAt IS NULL or embeddingAt < lastSyncAt, serializes,
//      embeds, and writes back. Used by the Digital Twin pipeline.
//   4. embedNodes() — targeted: embeds specific node IDs by label.
//      Used by incremental sync for immediate embedding.
//   5. ensureVectorIndexes() — creates vector indexes for each
//      label if they don't exist. Called once during schema setup.
//
// COST:
//   Gemini embedding-001 is FREE (1500 RPM, 1M tokens/min).
//   A 5K-node twin costs $0.00 per full run. Zero. Free.
//
// ENV:
//   GEMINI_API_KEY — required. If not set, all functions are no-ops.
//   TWIN_EMBEDDING_DIMS — optional, default 768 (supports 768/1536/3072)
//   TWIN_EMBEDDING_BATCH — optional, default 100 (max texts per API call)
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { logger } from '@/lib/logger';

// ============================================================================
// CONFIG
// ============================================================================

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const EMBEDDING_MODEL = 'gemini-embedding-001';
const EMBEDDING_DIMS = parseInt(process.env.TWIN_EMBEDDING_DIMS || '768', 10);
const BATCH_SIZE = parseInt(process.env.TWIN_EMBEDDING_BATCH || '100', 10);
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 1000;

const LOG = '[Embeddings]';

// ============================================================================
// TYPES
// ============================================================================

export interface EmbeddingResult {
  embedded: number;
  skipped: number;
  errors: number;
  durationMs: number;
}

interface NodeToEmbed {
  id: string;
  label: string;
  text: string;
}

// ============================================================================
// TEXT SERIALIZATION — One function per label
//
// Each node type gets a text representation that captures its
// semantic identity. The embedding model turns this into a vector
// that can be compared with cosine similarity.
// ============================================================================

function nodeToText(label: string, props: Record<string, any>): string {
  switch (label) {
    case 'ObjectType':
      return [
        props.name || '',
        props.description ? `: ${props.description}` : '',
        props.pluralName ? ` (${props.pluralName})` : '',
        props.sourceService ? `. Source: ${props.sourceService}` : '',
        props.flowRole ? `. Role: ${props.flowRole}` : '',
      ].join('');

    case 'Object': {
      const name = props.name || props.primaryKey || 'unnamed';
      const type = props.objectTypeId || '';
      // Parse propertiesJson safely for richer text
      let propsText = '';
      if (props.propertiesJson && props.propertiesJson !== '{}') {
        try {
          const parsed = typeof props.propertiesJson === 'string'
            ? JSON.parse(props.propertiesJson)
            : props.propertiesJson;
          // Take first 5 key-value pairs for context
          const entries = Object.entries(parsed).slice(0, 5);
          if (entries.length > 0) {
            propsText = '. ' + entries.map(([k, v]) => `${k}: ${v}`).join(', ');
          }
        } catch { /* ignore parse errors */ }
      }
      return `${name} (type: ${type})${propsText}`;
    }

    case 'Segment':
      return [
        props.name || '',
        ` of ${props.parentTypeName || 'unknown type'}`,
        props.description ? `: ${props.description}` : '',
        props.estimatedCount ? `. Count: ~${props.estimatedCount}` : '',
        props.percentage ? ` (${props.percentage}%)` : '',
      ].join('');

    case 'Property':
      return [
        props.name || '',
        ` (${props.dataType || 'unknown'})`,
        ` of ${props.parentTypeName || 'unknown type'}`,
        props.role ? `. Role: ${props.role}` : '',
        props.uniqueness ? `. Uniqueness: ${props.uniqueness}` : '',
      ].join('');

    case 'LinkPattern':
      return [
        props.linkName || 'link',
        `: ${props.sourceTypeName || '?'} → ${props.targetTypeName || '?'}`,
        props.meaning ? `. ${props.meaning}` : '',
        props.cardinality ? `. Cardinality: ${props.cardinality}` : '',
      ].join('');

    case 'Anomaly':
      return [
        props.anomalyType || 'anomaly',
        ` in ${props.parentTypeName || 'unknown type'}`,
        props.description ? `: ${props.description}` : '',
        props.field ? `. Field: ${props.field}` : '',
        props.severity ? `. Severity: ${props.severity}` : '',
      ].join('');

    case 'CrossBridge':
      return [
        `${props.sourceTypeName || '?'} ↔ ${props.targetTypeName || '?'}`,
        props.relationship ? `: ${props.relationship}` : '',
        props.strength ? `. Strength: ${props.strength}` : '',
      ].join('');

    case 'DataSource':
      return [
        props.sourceName || 'source',
        ` feeds ${props.parentTypeName || 'unknown type'}`,
        props.sourceService ? `. Service: ${props.sourceService}` : '',
        props.freshness ? `. Freshness: ${props.freshness}` : '',
      ].join('');

    case 'Net':
      return `Analysis snapshot for ${props.objectTypeId || 'unknown'} gen:${props.generation || 0}`;

    case 'User':
      return `User ${props.id || 'unknown'}`;

    default:
      // Fallback: concatenate all non-internal string properties
      const vals = Object.entries(props)
        .filter(([k, v]) => typeof v === 'string' && !k.startsWith('_') && k !== 'userId' && k !== 'id')
        .map(([k, v]) => `${k}: ${v}`)
        .slice(0, 5);
      return vals.length > 0 ? vals.join('. ') : `${label} node`;
  }
}

// ============================================================================
// GEMINI EMBEDDING API — raw REST, zero dependencies
//
// Uses batchEmbedContents for efficiency (up to 100 texts per call).
// Retry with exponential backoff on rate limit (429) or server errors.
// ============================================================================

async function embedBatch(texts: string[]): Promise<number[][] | null> {
  if (!GEMINI_API_KEY || texts.length === 0) return null;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${EMBEDDING_MODEL}:batchEmbedContents?key=${GEMINI_API_KEY}`;

  const body = {
    requests: texts.map(text => ({
      model: `models/${EMBEDDING_MODEL}`,
      content: { parts: [{ text }] },
      outputDimensionality: EMBEDDING_DIMS,
    })),
  };

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (res.status === 429 || res.status >= 500) {
        // Rate limited or server error — wait and retry
        const delay = RETRY_BASE_MS * Math.pow(2, attempt);
        logger.warn({ attempt, status: res.status, delay }, `${LOG} Rate limited — retrying in ${delay}ms`);
        await new Promise(r => setTimeout(r, delay));
        continue;
      }

      if (!res.ok) {
        const err = await res.text().catch(() => `HTTP ${res.status}`);
        logger.error({ status: res.status, err }, `${LOG} Gemini API error`);
        return null;
      }

      const data = await res.json();
      const embeddings: number[][] = data.embeddings?.map((e: any) => e.values) || [];

      if (embeddings.length !== texts.length) {
        logger.warn({ expected: texts.length, got: embeddings.length }, `${LOG} Embedding count mismatch`);
        return null;
      }

      return embeddings;
    } catch (err: any) {
      if (attempt < MAX_RETRIES - 1) {
        const delay = RETRY_BASE_MS * Math.pow(2, attempt);
        logger.warn({ attempt, err: err.message }, `${LOG} Network error — retrying`);
        await new Promise(r => setTimeout(r, delay));
      } else {
        logger.error({ err: err.message }, `${LOG} Gemini API failed after ${MAX_RETRIES} attempts`);
        return null;
      }
    }
  }

  return null;
}

// ============================================================================
// EMBED ALL NODES — Delta processor for the Twin pipeline
//
// Finds all nodes where embedding is missing or stale, serializes
// them, generates embeddings in batches, writes back to Neo4j.
// This is the main entry point for the Digital Twin pipeline.
// ============================================================================

const EMBEDDABLE_LABELS = [
  'ObjectType', 'Object', 'Segment', 'Property',
  'LinkPattern', 'Anomaly', 'CrossBridge', 'DataSource',
];

export async function embedAllNodes(userId: string): Promise<EmbeddingResult> {
  const t0 = Date.now();

  if (!GEMINI_API_KEY) {
    logger.info(`${LOG} No GEMINI_API_KEY — skipping embeddings`);
    return { embedded: 0, skipped: 0, errors: 0, durationMs: 0 };
  }

  let totalEmbedded = 0;
  let totalSkipped = 0;
  let totalErrors = 0;

  for (const label of EMBEDDABLE_LABELS) {
    try {
      // Find nodes that need embedding:
      //   1. No embeddingAt at all (never embedded)
      //   2. embeddingAt < lastSyncAt (modified since last embedding)
      const nodes = await neo4jQuery<{ id: string; props: Record<string, any> }>(
        `MATCH (n:${label} {userId: $userId})
         WHERE n.embeddingAt IS NULL
            OR (n.lastSyncAt IS NOT NULL AND n.embeddingAt < n.lastSyncAt)
         RETURN n.id AS id, properties(n) AS props
         LIMIT 2000`,
        { userId }, 'READ',
      );

      if (nodes.length === 0) {
        totalSkipped++;
        continue;
      }

      logger.info({ label, count: nodes.length }, `${LOG} Embedding ${nodes.length} ${label} nodes`);

      // Process in batches
      for (let i = 0; i < nodes.length; i += BATCH_SIZE) {
        const batch = nodes.slice(i, i + BATCH_SIZE);
        const texts = batch.map(n => nodeToText(label, n.props));
        const vectors = await embedBatch(texts);

        if (!vectors) {
          totalErrors += batch.length;
          continue;
        }

        // Write embeddings back to Neo4j
        const session = getNeo4jSession('WRITE');
        try {
          await session.run(
            `UNWIND $items AS item
             MATCH (n:${label} {id: item.id, userId: $userId})
             SET n.embedding = item.vector,
                 n.embeddingAt = datetime()`,
            {
              userId,
              items: batch.map((n, idx) => ({
                id: n.id,
                vector: vectors[idx],
              })),
            },
          );
          totalEmbedded += batch.length;
        } catch (err: any) {
          logger.error({ label, err: err.message }, `${LOG} Failed to write embeddings`);
          totalErrors += batch.length;
        } finally {
          await session.close();
        }
      }
    } catch (err: any) {
      logger.error({ label, err: err.message }, `${LOG} Failed to process ${label}`);
      totalErrors++;
    }
  }

  const durationMs = Date.now() - t0;
  logger.info({
    embedded: totalEmbedded,
    skipped: totalSkipped,
    errors: totalErrors,
    durationMs,
  }, `${LOG} Embedding run complete`);

  return { embedded: totalEmbedded, skipped: totalSkipped, errors: totalErrors, durationMs };
}

// ============================================================================
// EMBED NODES — Targeted embedding for incremental sync
//
// Embeds specific nodes by ID and label. Non-blocking: errors are
// logged but never thrown. Used after incrementalObjectUpsert.
// ============================================================================

export async function embedNodes(
  userId: string,
  nodeIds: string[],
  label: string,
): Promise<number> {
  if (!GEMINI_API_KEY || nodeIds.length === 0) return 0;

  try {
    const nodes = await neo4jQuery<{ id: string; props: Record<string, any> }>(
      `MATCH (n:${label} {userId: $userId})
       WHERE n.id IN $nodeIds
       RETURN n.id AS id, properties(n) AS props`,
      { userId, nodeIds }, 'READ',
    );

    if (nodes.length === 0) return 0;

    const texts = nodes.map(n => nodeToText(label, n.props));
    const vectors = await embedBatch(texts);

    if (!vectors) return 0;

    const session = getNeo4jSession('WRITE');
    try {
      await session.run(
        `UNWIND $items AS item
         MATCH (n:${label} {id: item.id, userId: $userId})
         SET n.embedding = item.vector,
             n.embeddingAt = datetime()`,
        {
          userId,
          items: nodes.map((n, idx) => ({
            id: n.id,
            vector: vectors[idx],
          })),
        },
      );
      return nodes.length;
    } finally {
      await session.close();
    }
  } catch (err: any) {
    logger.error({ label, err: err.message }, `${LOG} Incremental embedding failed`);
    return 0;
  }
}

// ============================================================================
// VECTOR INDEXES — Creates indexes for similarity search
//
// Call once during schema setup (ensureNeo4jSchema). Each label
// gets its own vector index with cosine similarity. The index
// creation is idempotent (IF NOT EXISTS) and wrapped in try-catch
// for Aura tier compatibility.
// ============================================================================

const VECTOR_INDEX_LABELS = [
  'Object', 'ObjectType', 'Segment', 'Property',
  'LinkPattern', 'Anomaly', 'CrossBridge', 'DataSource',
];

export async function ensureVectorIndexes(): Promise<void> {
  if (!GEMINI_API_KEY) return; // No point creating indexes without an API key

  const session = getNeo4jSession('WRITE');
  try {
    for (const label of VECTOR_INDEX_LABELS) {
      const indexName = `twin_${label.toLowerCase()}_embedding`;
      try {
        await session.run(`
          CREATE VECTOR INDEX ${indexName} IF NOT EXISTS
          FOR (n:${label}) ON (n.embedding)
          OPTIONS {indexConfig: {
            \`vector.dimensions\`: ${EMBEDDING_DIMS},
            \`vector.similarity_function\`: 'cosine'
          }}
        `);
      } catch (err: any) {
        // Vector indexes may not be supported on all Aura tiers
        logger.warn({ label, err: err.message },
          `${LOG} Vector index creation skipped for ${label}`);
      }
    }
    logger.info(`${LOG} Vector indexes ensured for ${VECTOR_INDEX_LABELS.length} labels (${EMBEDDING_DIMS}d)`);
  } finally {
    await session.close();
  }
}

// ============================================================================
// STATS — Quick check of embedding coverage
// ============================================================================

export async function getEmbeddingStats(userId: string): Promise<Record<string, { total: number; embedded: number }>> {
  const stats: Record<string, { total: number; embedded: number }> = {};

  for (const label of EMBEDDABLE_LABELS) {
    const result = await neo4jQuery<{ total: number; embedded: number }>(
      `MATCH (n:${label} {userId: $userId})
       RETURN count(n) AS total,
              count(n.embeddingAt) AS embedded`,
      { userId }, 'READ',
    );
    const row = result[0];
    stats[label] = {
      total: typeof row?.total === 'number' ? row.total : (row?.total as any)?.toNumber?.() ?? 0,
      embedded: typeof row?.embedded === 'number' ? row.embedded : (row?.embedded as any)?.toNumber?.() ?? 0,
    };
  }

  return stats;
}
