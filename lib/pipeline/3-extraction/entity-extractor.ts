/**
 * L3: Extraction Layer — Entity Extractor
 * 
 * Takes a data_signal and extracts typed entities (objects) from it,
 * conforming to the ontology defined in L2.
 * 
 * Two modes:
 * 1. HEURISTIC: Fast, no LLM. Uses regex + field mapping for structured data (DB profiles).
 * 2. LLM: For unstructured text (emails, messages, documents). Uses Gemini Flash (cheap).
 * 
 * Output: Array of ExtractedEntity ready for L4 (Resolution).
 * 
 * @module lib/pipeline/3-extraction/entity-extractor
 */

import { CoreObjectTypes, type CoreObjectType } from '../2-ontology/schema';

// ============================================================================
// TYPES
// ============================================================================

export interface ExtractedEntity {
  /** Ontology type: 'person', 'company', 'product', etc. */
  type: CoreObjectType;
  /** Best-guess name for this entity */
  name: string;
  /** Properties extracted from the signal */
  properties: Record<string, string | number | boolean>;
  /** Confidence of extraction (0-1) */
  confidence: number;
  /** Which part of the signal this came from */
  source_field: string;
}

export interface ExtractedRelationship {
  source_name: string;
  source_type: CoreObjectType;
  target_name: string;
  target_type: CoreObjectType;
  relationship: string;
  confidence: number;
}

export interface ExtractionResult {
  entities: ExtractedEntity[];
  relationships: ExtractedRelationship[];
  /** Processing time in ms */
  duration_ms: number;
  /** 'heuristic' or 'llm' */
  method: string;
}

export interface DataSignalInput {
  id: string;
  user_id: string;
  source_table: string;
  source_id: string;
  category: string;
  richness_score: number;
  summary: string;
  raw_content: string | null;
  entities: Record<string, any>;
  metadata: Record<string, any>;
}

// ============================================================================
// MAIN EXTRACTOR
// ============================================================================

/**
 * Extract entities from a data signal.
 * Chooses heuristic or LLM based on signal characteristics.
 */
export async function extractEntities(signal: DataSignalInput): Promise<ExtractionResult> {
  const start = Date.now();

  // 1. Always extract from pre-existing entities field (from ingestion layer)
  const fromEntities = extractFromEntitiesField(signal);

  // 2. For DB sources: heuristic extraction from raw_content (structured data)
  const isDb = isDbSource(signal.source_table);
  let fromContent: ExtractionResult = { entities: [], relationships: [], duration_ms: 0, method: 'none' };

  if (isDb && signal.raw_content) {
    fromContent = extractFromStructuredContent(signal);
  } else if (!isDb && signal.raw_content && signal.richness_score >= 5) {
    // 3. For rich unstructured sources: LLM extraction (deferred — returns what heuristics find)
    fromContent = extractFromUnstructuredContent(signal);
  }

  // Merge results
  const allEntities = [...fromEntities.entities, ...fromContent.entities];
  const allRelationships = [...fromEntities.relationships, ...fromContent.relationships];

  // Deduplicate by name+type
  const seen = new Set<string>();
  const deduped = allEntities.filter(e => {
    const key = `${e.type}:${e.name.toLowerCase().trim()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return {
    entities: deduped,
    relationships: allRelationships,
    duration_ms: Date.now() - start,
    method: isDb ? 'heuristic' : (signal.richness_score >= 5 ? 'heuristic+partial' : 'heuristic'),
  };
}

// ============================================================================
// EXTRACTION FROM entities FIELD (already extracted by ingestion)
// ============================================================================

function extractFromEntitiesField(signal: DataSignalInput): ExtractionResult {
  const entities: ExtractedEntity[] = [];
  const relationships: ExtractedRelationship[] = [];
  const ents = signal.entities || {};

  // People
  if (Array.isArray(ents.people)) {
    for (const name of ents.people) {
      if (name && typeof name === 'string' && name.length > 1) {
        entities.push({
          type: CoreObjectTypes.PERSON,
          name: cleanName(name),
          properties: {},
          confidence: 0.7,
          source_field: 'entities.people',
        });
      }
    }
  }

  // Organizations
  if (Array.isArray(ents.organizations)) {
    for (const name of ents.organizations) {
      if (name && typeof name === 'string' && name.length > 1) {
        entities.push({
          type: CoreObjectTypes.COMPANY,
          name: cleanName(name),
          properties: {},
          confidence: 0.7,
          source_field: 'entities.organizations',
        });
      }
    }
  }

  // Products
  if (Array.isArray(ents.products)) {
    for (const name of ents.products) {
      if (name && typeof name === 'string' && name.length > 1) {
        entities.push({
          type: CoreObjectTypes.PRODUCT,
          name: cleanName(name),
          properties: {},
          confidence: 0.6,
          source_field: 'entities.products',
        });
      }
    }
  }

  // Locations
  if (Array.isArray(ents.locations)) {
    for (const name of ents.locations) {
      if (name && typeof name === 'string' && name.length > 1) {
        entities.push({
          type: CoreObjectTypes.LOCATION,
          name: cleanName(name),
          properties: {},
          confidence: 0.6,
          source_field: 'entities.locations',
        });
      }
    }
  }

  // Amounts → Transaction entities
  if (Array.isArray(ents.amounts)) {
    for (const amount of ents.amounts) {
      if (amount?.value && amount?.currency) {
        entities.push({
          type: CoreObjectTypes.TRANSACTION,
          name: `${amount.currency} ${amount.value}`,
          properties: { amount: amount.value, currency: amount.currency },
          confidence: 0.8,
          source_field: 'entities.amounts',
        });
      }
    }
  }

  // Create co-occurrence relationships between people in same signal
  const people = entities.filter(e => e.type === CoreObjectTypes.PERSON);
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      relationships.push({
        source_name: people[i].name,
        source_type: CoreObjectTypes.PERSON,
        target_name: people[j].name,
        target_type: CoreObjectTypes.PERSON,
        relationship: 'mentioned_with',
        confidence: 0.5,
      });
    }
  }

  // People ↔ Companies co-occurrence
  const companies = entities.filter(e => e.type === CoreObjectTypes.COMPANY);
  for (const person of people) {
    for (const company of companies) {
      relationships.push({
        source_name: person.name,
        source_type: CoreObjectTypes.PERSON,
        target_name: company.name,
        target_type: CoreObjectTypes.COMPANY,
        relationship: 'mentioned_with',
        confidence: 0.4,
      });
    }
  }

  return { entities, relationships, duration_ms: 0, method: 'entities_field' };
}

// ============================================================================
// EXTRACTION FROM STRUCTURED CONTENT (DB profiles)
// ============================================================================

function extractFromStructuredContent(signal: DataSignalInput): ExtractionResult {
  const entities: ExtractedEntity[] = [];
  const relationships: ExtractedRelationship[] = [];
  const content = signal.raw_content || '';

  // DB profile names often come from source_table: "oracle_profile_products" → "Products"
  const tableParts = signal.source_table.split('_');
  const possibleName = tableParts.slice(2).join(' ');

  // Try to parse structured data
  // DB profiles often have "Total rows: X", "Top values:", "Column: type" patterns
  const rowCountMatch = content.match(/Total rows?:\s*([\d,]+)/i);
  const topValuesMatch = content.match(/Top values?:\s*(.+?)(?:\n|$)/gi);

  if (possibleName) {
    // The source table itself is a "data object" — a metric about the business
    entities.push({
      type: CoreObjectTypes.METRIC,
      name: cleanName(possibleName),
      properties: {
        source: signal.source_table,
        ...(rowCountMatch ? { row_count: parseInt(rowCountMatch[1].replace(/,/g, ''), 10) } : {}),
      },
      confidence: 0.9,
      source_field: 'source_table',
    });
  }

  // Extract any email addresses from content
  const emailRegex = /[\w.-]+@[\w.-]+\.\w{2,}/g;
  const emails = content.match(emailRegex) || [];
  for (const email of emails.slice(0, 10)) { // Limit
    entities.push({
      type: CoreObjectTypes.PERSON,
      name: email.split('@')[0].replace(/[._]/g, ' '),
      properties: { email },
      confidence: 0.6,
      source_field: 'raw_content.email',
    });
  }

  // Extract URLs/domains → Companies
  const domainRegex = /(?:https?:\/\/)?(?:www\.)?([a-zA-Z0-9-]+\.[a-zA-Z]{2,})/g;
  const domains = new Set<string>();
  let match;
  while ((match = domainRegex.exec(content)) !== null) {
    const domain = match[1].toLowerCase();
    if (!isCommonDomain(domain)) domains.add(domain);
  }
  for (const domain of Array.from(domains).slice(0, 5)) {
    entities.push({
      type: CoreObjectTypes.COMPANY,
      name: domain.split('.')[0],
      properties: { domain },
      confidence: 0.5,
      source_field: 'raw_content.domain',
    });
  }

  // Extract currency amounts
  const amountRegex = /(?:USD|EUR|GBP|\$|€|£)\s?([\d,.]+)|(\d[\d,.]+)\s?(?:USD|EUR|GBP)/gi;
  while ((match = amountRegex.exec(content)) !== null) {
    const value = parseFloat((match[1] || match[2]).replace(/,/g, ''));
    if (value > 0 && value < 1_000_000_000) {
      entities.push({
        type: CoreObjectTypes.TRANSACTION,
        name: `${value}`,
        properties: { amount: value, currency: 'USD' },
        confidence: 0.6,
        source_field: 'raw_content.amount',
      });
    }
  }

  return { entities, relationships, duration_ms: 0, method: 'structured_heuristic' };
}

// ============================================================================
// EXTRACTION FROM UNSTRUCTURED CONTENT (emails, messages, docs)
// ============================================================================

/**
 * Heuristic extraction for unstructured text.
 * LLM-based extraction will be added as a separate async processor.
 * For now: regex patterns + simple NER heuristics.
 */
function extractFromUnstructuredContent(signal: DataSignalInput): ExtractionResult {
  const entities: ExtractedEntity[] = [];
  const relationships: ExtractedRelationship[] = [];
  const content = signal.raw_content || '';

  // Extract email addresses → People
  const emailRegex = /[\w.-]+@[\w.-]+\.\w{2,}/g;
  const emails = content.match(emailRegex) || [];
  for (const email of emails.slice(0, 5)) {
    const name = email.split('@')[0].replace(/[._-]/g, ' ');
    entities.push({
      type: CoreObjectTypes.PERSON,
      name: capitalizeWords(name),
      properties: { email },
      confidence: 0.7,
      source_field: 'raw_content.email',
    });
  }

  // Extract phone numbers → People properties (stored as metadata)
  const phoneRegex = /\+?[\d\s()-]{10,}/g;
  const phones = content.match(phoneRegex) || [];
  for (const phone of phones.slice(0, 3)) {
    const cleaned = phone.replace(/\s/g, '');
    if (cleaned.length >= 9 && cleaned.length <= 15) {
      // We found a phone but can't attach it to a person yet — store as standalone
      entities.push({
        type: CoreObjectTypes.PERSON,
        name: `Unknown (${cleaned.slice(-4)})`,
        properties: { phone: cleaned },
        confidence: 0.3,
        source_field: 'raw_content.phone',
      });
    }
  }

  // Extract dates → Events
  const dateRegex = /\b(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\b/g;
  const dates = content.match(dateRegex) || [];
  for (const date of dates.slice(0, 3)) {
    entities.push({
      type: CoreObjectTypes.EVENT,
      name: `Event on ${date}`,
      properties: { date },
      confidence: 0.4,
      source_field: 'raw_content.date',
    });
  }

  return { entities, relationships, duration_ms: 0, method: 'unstructured_heuristic' };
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
    lower.endsWith('_discovery')
  );
}

function cleanName(name: string): string {
  return name
    .replace(/['"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function capitalizeWords(str: string): string {
  return str.replace(/\b\w/g, c => c.toUpperCase());
}

const COMMON_DOMAINS = new Set([
  'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com',
  'google.com', 'facebook.com', 'twitter.com', 'linkedin.com',
  'github.com', 'stackoverflow.com', 'wikipedia.org',
]);

function isCommonDomain(domain: string): boolean {
  return COMMON_DOMAINS.has(domain.toLowerCase());
}