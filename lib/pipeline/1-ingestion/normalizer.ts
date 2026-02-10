/**
 * L1: Normalizer
 * 
 * Takes raw data from ANY source and produces a canonical DataSignalInput
 * that the rest of the pipeline understands.
 * 
 * Each source adapter returns raw data in its own format. The normalizer
 * runs content cleaning + field mapping to produce a uniform signal.
 * 
 * @module lib/pipeline/1-ingestion/normalizer
 */

import { cleanContent, cleanStructuredContent } from './content-cleaner';
import type { DataSignalInput } from '../3-extraction/entity-extractor';

// ============================================================================
// TYPES
// ============================================================================

/** Raw input from any adapter — minimal required fields */
export interface RawIngestionPayload {
  source_table: string;
  source_id: string;
  user_id: string;
  /** Raw text content from the source */
  content: string;
  /** Pre-extracted entities (if the adapter did partial extraction) */
  entities?: Record<string, any>;
  /** Source-specific metadata */
  metadata?: Record<string, any>;
  /** Override category (otherwise inferred) */
  category?: string;
  /** Override richness score (otherwise computed) */
  richness_score?: number;
  /** Original creation time from the source */
  source_created_at?: string;
}

export interface NormalizedSignal {
  /** Fields ready for data_signals upsert */
  signal: {
    user_id: string;
    source_table: string;
    source_id: string;
    category: string;
    richness_score: number;
    summary: string;
    raw_content: string;
    entities: Record<string, any>;
    metadata: Record<string, any>;
    status: string;
    processing_layer: string;
  };
  /** The same data as DataSignalInput for immediate pipeline processing */
  pipelineInput: Omit<DataSignalInput, 'id'>;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Normalize a raw ingestion payload into a pipeline-ready signal.
 * This is called by adapters after they fetch data from their source.
 */
export function normalize(raw: RawIngestionPayload): NormalizedSignal {
  const isDb = isDbSource(raw.source_table);
  
  // 1. Clean content
  const cleanedContent = isDb
    ? cleanStructuredContent(raw.content)
    : cleanContent(raw.content, raw.source_table);

  // 2. Infer category
  const category = raw.category || inferCategory(raw.source_table);

  // 3. Compute richness score
  const richness = raw.richness_score || computeRichness(cleanedContent, raw.entities);

  // 4. Generate summary (first meaningful sentence or truncated content)
  const summary = generateSummary(cleanedContent, raw.source_table);

  // 5. Normalize entities structure
  const entities = normalizeEntities(raw.entities || {});

  // 6. Build metadata
  const metadata = {
    ...raw.metadata,
    source_created_at: raw.source_created_at,
    original_content_length: raw.content.length,
    cleaned_content_length: cleanedContent.length,
    normalized_at: new Date().toISOString(),
  };

  const signal = {
    user_id: raw.user_id,
    source_table: raw.source_table,
    source_id: raw.source_id,
    category,
    richness_score: richness,
    summary,
    raw_content: cleanedContent,
    entities,
    metadata,
    status: 'indexed',
    processing_layer: 'ingested',
  };

  return {
    signal,
    pipelineInput: {
      user_id: raw.user_id,
      source_table: raw.source_table,
      source_id: raw.source_id,
      category,
      richness_score: richness,
      summary,
      raw_content: cleanedContent,
      entities,
      metadata,
    },
  };
}

// ============================================================================
// CATEGORY INFERENCE
// ============================================================================

const CATEGORY_MAP: Record<string, string> = {
  gmail: 'EMAIL',
  outlook: 'EMAIL',
  email: 'EMAIL',
  slack: 'COMMUNICATION',
  teams: 'COMMUNICATION',
  whatsapp: 'COMMUNICATION',
  notion: 'DOCUMENT',
  drive: 'DOCUMENT',
  box: 'DOCUMENT',
  dropbox: 'DOCUMENT',
  figma: 'DOCUMENT',
  shopify: 'ECOMMERCE',
  woocommerce: 'ECOMMERCE',
  stripe: 'ECOMMERCE',
  oracle: 'DATABASE',
  mysql: 'DATABASE',
  postgresql: 'DATABASE',
  supabase: 'DATABASE',
  sqlserver: 'DATABASE',
  dynamodb: 'DATABASE',
  mongodb: 'DATABASE',
  hubspot: 'CRM',
  salesforce: 'CRM',
  cloudflare: 'WEB',
  analytics: 'WEB',
};

function inferCategory(sourceTable: string): string {
  const lower = sourceTable.toLowerCase();
  for (const [prefix, category] of Object.entries(CATEGORY_MAP)) {
    if (lower.startsWith(prefix)) return category;
  }
  return 'UNCATEGORIZED';
}

// ============================================================================
// RICHNESS SCORING
// ============================================================================

/**
 * Compute a 1-10 richness score based on content quality indicators.
 * Higher = more useful for entity extraction and pattern discovery.
 */
function computeRichness(content: string, entities?: Record<string, any>): number {
  let score = 1;

  // Content length
  if (content.length > 50) score += 1;
  if (content.length > 200) score += 1;
  if (content.length > 1000) score += 1;

  // Has structured data indicators
  if (content.includes(':') && content.includes('\n')) score += 1;
  if (/\d+/.test(content)) score += 1;

  // Pre-extracted entities
  if (entities) {
    const entityCount = Object.values(entities).reduce(
      (sum, val) => sum + (Array.isArray(val) ? val.length : 0), 0
    );
    if (entityCount > 0) score += 1;
    if (entityCount > 3) score += 1;
  }

  // Has email/phone/amount patterns
  if (/[\w.-]+@[\w.-]+\.\w{2,}/.test(content)) score += 1;
  if (/[\$€£]\s?\d+|\d+\s?(?:USD|EUR|GBP)/.test(content)) score += 1;

  return Math.min(10, score);
}

// ============================================================================
// SUMMARY GENERATION
// ============================================================================

function generateSummary(content: string, sourceTable: string): string {
  if (!content) return `Signal from ${sourceTable}`;

  // For DB profiles, use first line (usually the table name/description)
  if (isDbSource(sourceTable)) {
    const firstLine = content.split('\n')[0]?.trim();
    return firstLine?.substring(0, 200) || `DB profile from ${sourceTable}`;
  }

  // For text: first sentence or first 200 chars
  const firstSentence = content.match(/^[^.!?\n]{10,200}[.!?]/);
  if (firstSentence) return firstSentence[0].trim();

  // Fallback: truncate
  const truncated = content.substring(0, 200).trim();
  return truncated + (content.length > 200 ? '...' : '');
}

// ============================================================================
// ENTITY NORMALIZATION
// ============================================================================

/**
 * Ensure entities object has the expected structure.
 * Adapters may provide entities in various formats.
 */
function normalizeEntities(raw: Record<string, any>): Record<string, any> {
  const normalized: Record<string, any> = {
    people: [],
    organizations: [],
    products: [],
    locations: [],
    amounts: [],
    dates: [],
    references: [],
    urls: [],
  };

  for (const [key, value] of Object.entries(raw)) {
    const normalizedKey = normalizeEntityKey(key);
    if (normalizedKey && Array.isArray(value)) {
      normalized[normalizedKey] = [
        ...normalized[normalizedKey],
        ...value.filter((v: any) => v !== null && v !== undefined && v !== ''),
      ];
    }
  }

  // Deduplicate arrays
  for (const key of Object.keys(normalized)) {
    if (Array.isArray(normalized[key])) {
      if (typeof normalized[key][0] === 'string') {
        normalized[key] = [...new Set(normalized[key])];
      }
    }
  }

  return normalized;
}

const ENTITY_KEY_MAP: Record<string, string> = {
  people: 'people', person: 'people', persons: 'people', names: 'people',
  organizations: 'organizations', organization: 'organizations', orgs: 'organizations', companies: 'organizations', company: 'organizations',
  products: 'products', product: 'products', items: 'products',
  locations: 'locations', location: 'locations', places: 'locations', addresses: 'locations',
  amounts: 'amounts', amount: 'amounts', money: 'amounts', prices: 'amounts',
  dates: 'dates', date: 'dates', times: 'dates',
  references: 'references', reference: 'references', ids: 'references', ref: 'references',
  urls: 'urls', url: 'urls', links: 'urls',
};

function normalizeEntityKey(key: string): string | null {
  return ENTITY_KEY_MAP[key.toLowerCase()] || null;
}

// ============================================================================
// HELPERS
// ============================================================================

function isDbSource(sourceTable: string): boolean {
  const lower = sourceTable.toLowerCase();
  return (
    lower.startsWith('oracle_') || lower.startsWith('mysql_') ||
    lower.startsWith('postgresql_') || lower.startsWith('supabase_') ||
    lower.startsWith('sqlserver_') || lower.startsWith('dynamodb_') ||
    lower.startsWith('mongodb_') || lower.endsWith('_discovery')
  );
}