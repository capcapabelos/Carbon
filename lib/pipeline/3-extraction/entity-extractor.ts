/**
 * L3: Extraction Layer — Entity Extractor v2.1
 *
 * Takes a data_signal and extracts typed entities (objects) from it.
 *
 * v2.1 CHANGES:
 * - LLM prompt now requests latitude/longitude for location entities.
 *   Gemini provides approximate coordinates from its training data — no
 *   external geocoding API needed. This enables the 3D globe view in
 *   the Nerve Center for any document that mentions places.
 * - Also requests coordinates for person/company entities when a clear
 *   headquarters or base location is mentioned in the text.
 *
 * v2.0 CHANGES:
 * - REMOVED richness_score gate. If there's raw_content, we extract. Period.
 * - ADDED real LLM extraction for unstructured content (Drive, Gmail, Slack,
 *   Notion, Box, etc.) using Gemini Flash with retry+backoff on 429.
 * - DB sources still use fast heuristic (structured profiles).
 * - Unstructured sources now get REAL entity extraction: people, orgs,
 *   locations, events, products, metrics — all from the actual text.
 * - Heuristic fallback if LLM fails (emails, phones, dates via regex).
 * - Co-occurrence relationships between extracted entities.
 *
 * EXTRACTION STRATEGY:
 *   DB source (oracle_, mysql_, supabase_, etc.)
 *     → extractFromStructuredContent() [heuristic, fast, no AI]
 *
 *   Non-DB source (drive_, gmail_, slack_, notion_, etc.)
 *     → extractWithLLM() [Gemini Flash, real NER + geocoding]
 *     → fallback: extractFromUnstructuredHeuristic() [regex only]
 *
 *   Always: extractFromEntitiesField() [pre-extracted by ingestion layer]
 *
 * @module lib/pipeline/3-extraction/entity-extractor
 */

import { workerLogger } from '@/lib/logger';
import { CoreObjectTypes, type CoreObjectType } from '../2-ontology/schema';

// ============================================================================
// TYPES
// ============================================================================

export interface ExtractedEntity {
  type: CoreObjectType;
  name: string;
  properties: Record<string, string | number | boolean>;
  confidence: number;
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
  duration_ms: number;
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
// CONFIG
// ============================================================================

const CONFIG = {
  /** Max chars of raw_content to send to LLM */
  LLM_CONTENT_LIMIT: 6_000,
  /** Max entities to extract per signal */
  MAX_ENTITIES_PER_SIGNAL: 30,
  /** Retry config (same as reasoner v1.2) */
  AI_MAX_RETRIES: 4,
  AI_BASE_DELAY_MS: 2_000,
  /** Model for extraction */
  MODEL: 'gemini-2.0-flash',
};

// ============================================================================
// MAIN EXTRACTOR
// ============================================================================

/**
 * Extract entities from a data signal.
 *
 * v2.0: No gates. If raw_content exists, we extract from it.
 * DB sources → heuristic. Everything else → LLM.
 */
export async function extractEntities(signal: DataSignalInput): Promise<ExtractionResult> {
  const start = Date.now();

  // 1. Always extract from pre-existing entities field (from ingestion layer)
  const fromEntities = extractFromEntitiesField(signal);

  // 2. Extract from raw_content based on source type
  let fromContent: ExtractionResult = { entities: [], relationships: [], duration_ms: 0, method: 'none' };

  if (signal.raw_content && signal.raw_content.length > 10) {
    const isDb = isDbSource(signal.source_table);

    if (isDb) {
      // DB profiles: fast heuristic (structured data, no AI needed)
      fromContent = extractFromStructuredContent(signal);
    } else {
      // Everything else: LLM extraction (documents, emails, messages, etc.)
      fromContent = await extractWithLLM(signal);

      // If LLM failed, fall back to heuristic
      if (fromContent.entities.length === 0) {
        fromContent = extractFromUnstructuredHeuristic(signal);
      }
    }
  }

  // 3. Merge and deduplicate
  const allEntities = [...fromEntities.entities, ...fromContent.entities];
  const allRelationships = [...fromEntities.relationships, ...fromContent.relationships];

  const seen = new Set<string>();
  const deduped = allEntities.filter(e => {
    const key = `${e.type}:${e.name.toLowerCase().trim()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // 4. Build co-occurrence relationships
  const coOccurrence = buildCoOccurrenceRelationships(deduped);

  const result: ExtractionResult = {
    entities: deduped.slice(0, CONFIG.MAX_ENTITIES_PER_SIGNAL),
    relationships: [...allRelationships, ...coOccurrence],
    duration_ms: Date.now() - start,
    method: fromContent.method,
  };

  if (result.entities.length > 0) {
    const locatable = result.entities.filter(e => e.properties.latitude && e.properties.longitude).length;
    workerLogger.info(
      { signalId: signal.id, entities: result.entities.length, locatable, method: result.method, ms: result.duration_ms },
      `🔍 [Extractor] ${result.entities.length} entities extracted (${result.method})${locatable > 0 ? ` — ${locatable} locatable` : ''}`,
    );
  }

  return result;
}

// ============================================================================
// LLM EXTRACTION (v2.1) — Real entity extraction + geocoding
// ============================================================================

/**
 * Use Gemini Flash to extract typed entities from unstructured text.
 *
 * v2.1: The prompt now requests latitude/longitude for location entities
 * and for any entity with a clear geographic association. Gemini provides
 * approximate coordinates from its training data — no external API needed.
 *
 * Includes retry+backoff on 429 (same pattern as reasoner v1.2).
 */
async function extractWithLLM(signal: DataSignalInput): Promise<ExtractionResult> {
  const content = (signal.raw_content || '').substring(0, CONFIG.LLM_CONTENT_LIMIT);
  if (!content) return { entities: [], relationships: [], duration_ms: 0, method: 'llm' };

  const start = Date.now();

  const result = await thinkJSON<{
    entities: Array<{
      type: string;
      name: string;
      properties: Record<string, string | number | boolean>;
    }>;
    relationships: Array<{
      source: string;
      target: string;
      relationship: string;
    }>;
  }>(
    CONFIG.MODEL,
    `You are an entity extraction engine for a knowledge graph with geospatial capabilities.
Extract ALL meaningful entities and relationships from the provided text.

Entity types you can use:
- person: Named individuals (Dr. Smith, María García)
- company: Organizations, institutions, agencies (NASA, Acme Corp, National Geographic)
- location: Places, geographic features, facilities (Gibraltar, Tokyo, Mandai Wildlife Reserve)
- product: Products, tools, technologies, equipment (radar Doppler, GPS tracker)
- event: Named events, meetings, milestones (Q2 Review, Migration Season 2025)
- metric: Measurable quantities, statistics, KPIs (15% increase, 200 specimens)
- project: Projects, studies, campaigns, initiatives (Proyecto Murmuración)
- document: Referenced documents, reports, papers (Informe de Campo 2025)
- asset: Physical assets, vehicles, infrastructure (Drone #3, Sensor Array)

GEOCODING — CRITICAL:
For EVERY "location" entity, you MUST include approximate latitude and longitude
in the properties. Use your knowledge to provide the best coordinates:
  - Cities: use city center coordinates
  - Geographic features: use the center/most notable point
  - Buildings/facilities: use the known location or city center
  - Regions: use the geographic centroid
  Example: {"type": "location", "name": "Estrecho de Gibraltar", "properties": {"latitude": 35.97, "longitude": -5.50, "description": "strait between Spain and Morocco"}}

For "company" and "person" entities, ALSO include latitude/longitude when:
  - The text mentions where they are headquartered or based
  - Their location is clearly stated or strongly implied
  Example: {"type": "company", "name": "National Geographic Society", "properties": {"latitude": 38.905, "longitude": -77.037, "headquarters": "Washington D.C."}}

RULES:
- Extract EVERY named entity, no matter how minor.
- Use the EXACT name as it appears in the text (preserve language).
- For properties, include any attributes mentioned (role, title, location, value, date, etc.)
- For location entities, ALWAYS include latitude and longitude as numeric properties.
- For relationships, use descriptive verbs: "works_at", "located_in", "authored_by", "monitors", "part_of", etc.
- If an entity has a title/role, include it as a property, not in the name.
- Do NOT merge different entities with similar names.
- Do NOT invent entities that aren't in the text.
- Return empty arrays if no entities found.`,

    `Source: ${signal.source_table} (${signal.category})
Summary: ${signal.summary || 'none'}

TEXT:
${content}

Extract all entities and relationships. For every location, include latitude and longitude.
Return JSON:
{
  "entities": [
    {"type": "person", "name": "Dr. Alejandro Ferrán", "properties": {"role": "especialista en aerodinámica aviar", "latitude": 36.14, "longitude": -5.35}},
    {"type": "location", "name": "Estrecho de Gibraltar", "properties": {"latitude": 35.97, "longitude": -5.50, "description": "strait between Spain and Morocco"}},
    {"type": "company", "name": "National Geographic Society", "properties": {"latitude": 38.905, "longitude": -77.037, "headquarters": "Washington D.C."}}
  ],
  "relationships": [
    {"source": "Dr. Alejandro Ferrán", "target": "Estrecho de Gibraltar", "relationship": "works_at"}
  ]
}`,
  );

  if (!result || !result.entities) {
    return { entities: [], relationships: [], duration_ms: Date.now() - start, method: 'llm_failed' };
  }

  // Map LLM types to CoreObjectTypes
  const typeMap: Record<string, CoreObjectType> = {
    person: CoreObjectTypes.PERSON,
    company: CoreObjectTypes.COMPANY,
    location: CoreObjectTypes.LOCATION,
    product: CoreObjectTypes.PRODUCT,
    event: CoreObjectTypes.EVENT,
    metric: CoreObjectTypes.METRIC,
    project: CoreObjectTypes.PROJECT || 'project' as CoreObjectType,
    document: CoreObjectTypes.DOCUMENT || 'document' as CoreObjectType,
    asset: 'asset' as CoreObjectType,
    transaction: CoreObjectTypes.TRANSACTION,
  };

  const entities: ExtractedEntity[] = (result.entities || [])
    .filter(e => e.name && e.name.length > 1)
    .map(e => {
      const props = e.properties || {};

      // Ensure lat/lng are numbers if present
      if (props.latitude !== undefined) props.latitude = Number(props.latitude);
      if (props.longitude !== undefined) props.longitude = Number(props.longitude);

      // Validate coordinates are reasonable
      if (typeof props.latitude === 'number' && (props.latitude < -90 || props.latitude > 90)) {
        delete props.latitude;
        delete props.longitude;
      }
      if (typeof props.longitude === 'number' && (props.longitude < -180 || props.longitude > 180)) {
        delete props.latitude;
        delete props.longitude;
      }

      return {
        type: typeMap[e.type?.toLowerCase()] || (e.type?.toLowerCase() as CoreObjectType) || CoreObjectTypes.METRIC,
        name: cleanName(e.name),
        properties: props,
        confidence: 0.85,
        source_field: 'llm_extraction',
      };
    });

  const relationships: ExtractedRelationship[] = (result.relationships || [])
    .filter(r => r.source && r.target && r.relationship)
    .map(r => {
      const srcEntity = entities.find(e => e.name.toLowerCase() === r.source?.toLowerCase());
      const tgtEntity = entities.find(e => e.name.toLowerCase() === r.target?.toLowerCase());
      return {
        source_name: r.source,
        source_type: srcEntity?.type || CoreObjectTypes.METRIC,
        target_name: r.target,
        target_type: tgtEntity?.type || CoreObjectTypes.METRIC,
        relationship: r.relationship.replace(/\s+/g, '_').toLowerCase(),
        confidence: 0.75,
      };
    });

  return {
    entities,
    relationships,
    duration_ms: Date.now() - start,
    method: 'llm',
  };
}

// ============================================================================
// AI CALL WITH RETRY (same pattern as reasoner v1.2)
// ============================================================================

async function thinkJSON<T>(model: string, systemPrompt: string, userPrompt: string): Promise<T | null> {
  for (let attempt = 0; attempt <= CONFIG.AI_MAX_RETRIES; attempt++) {
    try {
      const { GoogleGenerativeAI } = await import('@google/generative-ai');
      const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
      const m = genAI.getGenerativeModel({
        model,
        generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
        systemInstruction: systemPrompt,
      });

      const result = await m.generateContent({
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      });

      const text = result.response.text().trim();
      return JSON.parse(text) as T;

    } catch (err: any) {
      const isRateLimit =
        err.message?.includes('429') ||
        err.message?.includes('Resource exhausted') ||
        err.message?.includes('Too Many Requests') ||
        err.status === 429;

      if (isRateLimit && attempt < CONFIG.AI_MAX_RETRIES) {
        const delay = CONFIG.AI_BASE_DELAY_MS * Math.pow(2, attempt) + Math.random() * 1000;
        workerLogger.warn(
          { model, attempt: attempt + 1, retryInMs: Math.round(delay) },
          `⏳ [Extractor] Rate limited (429), retrying in ${Math.round(delay / 1000)}s...`,
        );
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }

      workerLogger.warn(
        { error: err.message, model, attempt: attempt + 1, wasRateLimit: isRateLimit },
        `[Extractor] AI call failed${isRateLimit ? ' (exhausted retries)' : ''}`,
      );
      return null;
    }
  }
  return null;
}

// ============================================================================
// EXTRACTION FROM entities FIELD (pre-extracted by ingestion layer)
// ============================================================================

function extractFromEntitiesField(signal: DataSignalInput): ExtractionResult {
  const entities: ExtractedEntity[] = [];
  const ents = signal.entities || {};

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

  return { entities, relationships: [], duration_ms: 0, method: 'entities_field' };
}

// ============================================================================
// EXTRACTION FROM STRUCTURED CONTENT (DB profiles)
// ============================================================================

function extractFromStructuredContent(signal: DataSignalInput): ExtractionResult {
  const entities: ExtractedEntity[] = [];
  const relationships: ExtractedRelationship[] = [];
  const content = signal.raw_content || '';

  const tableParts = signal.source_table.split('_');
  const possibleName = tableParts.slice(2).join(' ');

  const rowCountMatch = content.match(/Total rows?:\s*([\d,]+)/i);

  if (possibleName) {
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

  // Extract email addresses → People
  const emailRegex = /[\w.-]+@[\w.-]+\.\w{2,}/g;
  const emails = content.match(emailRegex) || [];
  for (const email of emails.slice(0, 10)) {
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
// HEURISTIC FALLBACK for unstructured content (when LLM fails)
// ============================================================================

function extractFromUnstructuredHeuristic(signal: DataSignalInput): ExtractionResult {
  const entities: ExtractedEntity[] = [];
  const content = signal.raw_content || '';

  // Emails → People
  const emailRegex = /[\w.-]+@[\w.-]+\.\w{2,}/g;
  const emails = content.match(emailRegex) || [];
  for (const email of emails.slice(0, 5)) {
    entities.push({
      type: CoreObjectTypes.PERSON,
      name: capitalizeWords(email.split('@')[0].replace(/[._-]/g, ' ')),
      properties: { email },
      confidence: 0.7,
      source_field: 'raw_content.email',
    });
  }

  // "Dr. Name" / "Prof. Name" patterns
  const titleRegex = /(?:Dr\.|Prof\.|Ing\.|Lic\.|Dra\.)\s+([A-ZÁÉÍÓÚÑÜ][a-záéíóúñü]+(?:\s+[A-ZÁÉÍÓÚÑÜ][a-záéíóúñü]+){0,3})/g;
  let match;
  while ((match = titleRegex.exec(content)) !== null) {
    entities.push({
      type: CoreObjectTypes.PERSON,
      name: match[1].trim(),
      properties: { title: match[0].split(' ')[0].replace('.', '') },
      confidence: 0.75,
      source_field: 'raw_content.title_pattern',
    });
  }

  // Capitalized multi-word sequences that might be org/location names
  const capitalizedRegex = /(?:[A-ZÁÉÍÓÚÑÜ][a-záéíóúñü]+(?:\s+(?:de|del|la|las|los|el|of|the|and|for|y)\s+)?){2,5}[A-ZÁÉÍÓÚÑÜ][a-záéíóúñü]+/g;
  const capitalizedMatches = content.match(capitalizedRegex) || [];
  const seen = new Set<string>();
  for (const name of capitalizedMatches.slice(0, 10)) {
    const cleaned = name.trim();
    if (cleaned.length > 5 && !seen.has(cleaned.toLowerCase())) {
      seen.add(cleaned.toLowerCase());
      entities.push({
        type: CoreObjectTypes.COMPANY,
        name: cleaned,
        properties: {},
        confidence: 0.4,
        source_field: 'raw_content.capitalized',
      });
    }
  }

  return { entities, relationships: [], duration_ms: 0, method: 'unstructured_heuristic' };
}

// ============================================================================
// CO-OCCURRENCE RELATIONSHIPS
// ============================================================================

function buildCoOccurrenceRelationships(entities: ExtractedEntity[]): ExtractedRelationship[] {
  const relationships: ExtractedRelationship[] = [];

  const people = entities.filter(e => e.type === CoreObjectTypes.PERSON);
  const companies = entities.filter(e => e.type === CoreObjectTypes.COMPANY);
  const locations = entities.filter(e => e.type === CoreObjectTypes.LOCATION);

  // People ↔ People
  for (let i = 0; i < people.length && i < 5; i++) {
    for (let j = i + 1; j < people.length && j < 5; j++) {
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

  // People ↔ Companies
  for (const person of people.slice(0, 5)) {
    for (const company of companies.slice(0, 5)) {
      relationships.push({
        source_name: person.name,
        source_type: CoreObjectTypes.PERSON,
        target_name: company.name,
        target_type: CoreObjectTypes.COMPANY,
        relationship: 'affiliated_with',
        confidence: 0.4,
      });
    }
  }

  // Companies ↔ Locations
  for (const company of companies.slice(0, 5)) {
    for (const location of locations.slice(0, 5)) {
      relationships.push({
        source_name: company.name,
        source_type: CoreObjectTypes.COMPANY,
        target_name: location.name,
        target_type: CoreObjectTypes.LOCATION,
        relationship: 'located_in',
        confidence: 0.4,
      });
    }
  }

  return relationships;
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
  return name.replace(/['"]/g, '').replace(/\s+/g, ' ').trim();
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