/**
 * L3: Confidence Scorer
 * 
 * Evaluates the confidence of an entity extraction based on
 * multiple factors: source type, field specificity, extraction method,
 * content length, and cross-validation.
 * 
 * Score range: 0.0 (no confidence) to 1.0 (certain)
 * 
 * @module lib/pipeline/3-extraction/confidence-scorer
 */

import type { ExtractedEntity } from './entity-extractor';

// ============================================================================
// WEIGHTS
// ============================================================================

const WEIGHTS = {
  SOURCE_TYPE: 0.25,     // How reliable is the source?
  NAME_QUALITY: 0.25,    // How clean/specific is the name?
  PROPERTY_COUNT: 0.20,  // How many properties were extracted?
  EXTRACTION_METHOD: 0.15, // Heuristic vs LLM vs structured
  CONTEXT_MATCH: 0.15,   // Does it match expected patterns?
};

// ============================================================================
// MAIN SCORER
// ============================================================================

/**
 * Score the confidence of an extracted entity.
 */
export function scoreConfidence(
  entity: ExtractedEntity,
  sourceTable: string,
  extractionMethod: string,
): number {
  let total = 0;

  // 1. Source type reliability
  total += scoreSourceType(sourceTable) * WEIGHTS.SOURCE_TYPE;

  // 2. Name quality
  total += scoreNameQuality(entity.name, entity.type) * WEIGHTS.NAME_QUALITY;

  // 3. Property richness
  total += scorePropertyCount(entity.properties) * WEIGHTS.PROPERTY_COUNT;

  // 4. Extraction method
  total += scoreExtractionMethod(extractionMethod) * WEIGHTS.EXTRACTION_METHOD;

  // 5. Context match
  total += scoreContextMatch(entity) * WEIGHTS.CONTEXT_MATCH;

  return Math.round(total * 100) / 100;
}

/**
 * Score a batch of entities and return them sorted by confidence.
 */
export function scoreBatch(
  entities: ExtractedEntity[],
  sourceTable: string,
  method: string,
): ExtractedEntity[] {
  return entities
    .map(e => ({
      ...e,
      confidence: scoreConfidence(e, sourceTable, method),
    }))
    .sort((a, b) => b.confidence - a.confidence);
}

// ============================================================================
// COMPONENT SCORERS
// ============================================================================

function scoreSourceType(sourceTable: string): number {
  const lower = sourceTable.toLowerCase();

  // Structured databases → highest reliability
  if (['oracle_', 'mysql_', 'postgresql_', 'supabase_', 'sqlserver_', 'dynamodb_']
    .some(p => lower.startsWith(p))) return 0.95;

  // CRM systems → high reliability (data is curated)
  if (['hubspot_', 'salesforce_'].some(p => lower.startsWith(p))) return 0.90;

  // Ecommerce → high reliability (transactional)
  if (['shopify_', 'stripe_'].some(p => lower.startsWith(p))) return 0.85;

  // Documents → medium (structured but variable)
  if (['notion_', 'drive_', 'box_'].some(p => lower.startsWith(p))) return 0.70;

  // Email → medium (semi-structured)
  if (['gmail_', 'outlook_'].some(p => lower.startsWith(p))) return 0.65;

  // Chat → lower (unstructured, informal)
  if (['slack_', 'teams_'].some(p => lower.startsWith(p))) return 0.55;

  // Web/analytics → lower (aggregated)
  if (['cloudflare_', 'analytics_'].some(p => lower.startsWith(p))) return 0.50;

  return 0.40;
}

function scoreNameQuality(name: string, type: string): number {
  if (!name) return 0;

  let score = 0.5;

  // Length check: too short names are suspicious
  if (name.length >= 3) score += 0.1;
  if (name.length >= 5) score += 0.1;

  // Contains only valid characters for its type
  if (type === 'person') {
    // Good person names have spaces and capitalization
    if (/^[A-ZÁÉÍÓÚÑÜ]/.test(name)) score += 0.1;
    if (name.includes(' ') && name.split(' ').length <= 4) score += 0.1;
    // Penalize if it looks like an email or ID
    if (name.includes('@') || /^\d+$/.test(name)) score -= 0.3;
  }

  if (type === 'company') {
    // Good company names are capitalized
    if (/^[A-ZÁÉÍÓÚÑÜ]/.test(name)) score += 0.1;
    // Penalize common domains used as names
    if (['gmail', 'yahoo', 'hotmail'].includes(name.toLowerCase())) score -= 0.4;
  }

  if (type === 'product') {
    if (name.length >= 3) score += 0.1;
  }

  // Penalize "Unknown" entities
  if (name.toLowerCase().includes('unknown')) score -= 0.3;

  return Math.max(0, Math.min(1, score));
}

function scorePropertyCount(properties: Record<string, any>): number {
  const count = Object.keys(properties).filter(k => {
    const v = properties[k];
    return v !== null && v !== undefined && v !== '' && v !== 0;
  }).length;

  if (count === 0) return 0.2;
  if (count === 1) return 0.4;
  if (count === 2) return 0.6;
  if (count >= 3) return 0.8;
  return 0.3;
}

function scoreExtractionMethod(method: string): number {
  switch (method) {
    case 'structured_heuristic': return 0.90; // Parsed from structured data
    case 'entities_field': return 0.75;        // Pre-extracted by ingestion
    case 'llm': return 0.85;                   // LLM extraction
    case 'unstructured_heuristic': return 0.50; // Regex on free text
    case 'heuristic+partial': return 0.60;
    default: return 0.40;
  }
}

function scoreContextMatch(entity: ExtractedEntity): number {
  // Does the source_field make sense for this entity type?
  const field = entity.source_field.toLowerCase();
  const type = entity.type;

  const GOOD_MATCHES: Record<string, string[]> = {
    person: ['people', 'from', 'to', 'author', 'user', 'contact', 'email', 'customer'],
    company: ['organizations', 'company', 'domain', 'org'],
    product: ['products', 'items', 'product', 'sku', 'line_item'],
    transaction: ['amounts', 'amount', 'total', 'payment'],
    location: ['locations', 'address', 'city', 'country'],
  };

  const matches = GOOD_MATCHES[type] || [];
  if (matches.some(m => field.includes(m))) return 0.9;

  return 0.5;
}