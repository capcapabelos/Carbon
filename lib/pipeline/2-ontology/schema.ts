/**
 * L2: Ontology Layer
 * 
 * Defines the object model — what types of objects exist, what properties
 * they have, and what relationships are valid between them.
 * 
 * This is the "schema" of the knowledge graph. Everything in the pipeline
 * must conform to the ontology.
 * 
 * @module lib/pipeline/2-ontology/schema
 */

import supabaseAdmin from '@/lib/db/client';

// ============================================================================
// TYPES
// ============================================================================

export interface ObjectType {
  id: string;
  display_name: string;
  icon: string;
  color: string;
  description?: string;
}

export interface ObjectProperty {
  type_id: string;
  name: string;
  display_name: string;
  data_type: 'text' | 'number' | 'boolean' | 'date' | 'json' | 'url' | 'email' | 'phone';
  is_identifier: boolean;
  is_required: boolean;
}

export interface RelationshipType {
  name: string;
  display_name: string;
  source_type_id: string | null;
  target_type_id: string | null;
  is_directional: boolean;
}

// ============================================================================
// BUILT-IN OBJECT TYPES
// ============================================================================

/** 
 * Core types that the extraction layer knows how to detect.
 * Additional types can be added by users or via the DB.
 */
export const CoreObjectTypes = {
  PERSON:       'person',
  COMPANY:      'company',
  PRODUCT:      'product',
  TRANSACTION:  'transaction',
  DOCUMENT:     'document',
  LOCATION:     'location',
  PROJECT:      'project',
  EVENT:        'event',
  CHANNEL:      'channel',
  METRIC:       'metric',
} as const;

export type CoreObjectType = typeof CoreObjectTypes[keyof typeof CoreObjectTypes];

// ============================================================================
// BUILT-IN RELATIONSHIPS
// ============================================================================

export const CoreRelationships = {
  WORKS_AT:        'works_at',
  WORKS_WITH:      'works_with',
  MANAGES:         'manages',
  CONTACTED:       'contacted',
  PURCHASED:       'purchased',
  SOLD_BY:         'sold_by',
  LOCATED_AT:      'located_at',
  PART_OF:         'part_of',
  MENTIONED_WITH:  'mentioned_with',
  TRANSACTED_WITH: 'transacted_with',
  REFERENCES:      'references',
  OWNS:            'owns',
  SUBSCRIBES_TO:   'subscribes_to',
} as const;

export type CoreRelationship = typeof CoreRelationships[keyof typeof CoreRelationships];

// ============================================================================
// ONTOLOGY CACHE
// ============================================================================

let cachedTypes: ObjectType[] | null = null;
let cachedProperties: ObjectProperty[] | null = null;
let cachedRelationships: RelationshipType[] | null = null;
let cacheTimestamp = 0;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 min

function isCacheValid(): boolean {
  return Date.now() - cacheTimestamp < CACHE_TTL_MS;
}

export function invalidateOntologyCache(): void {
  cachedTypes = null;
  cachedProperties = null;
  cachedRelationships = null;
  cacheTimestamp = 0;
}

// ============================================================================
// LOADERS
// ============================================================================

export async function getObjectTypes(): Promise<ObjectType[]> {
  if (cachedTypes && isCacheValid()) return cachedTypes;

  const { data, error } = await supabaseAdmin
    .from('ontology_types')
    .select('*')
    .order('id');

  if (error) throw new Error(`Failed to load ontology types: ${error.message}`);
  cachedTypes = data || [];
  cacheTimestamp = Date.now();
  return cachedTypes;
}

export async function getProperties(typeId?: string): Promise<ObjectProperty[]> {
  if (cachedProperties && isCacheValid() && !typeId) return cachedProperties;

  let query = supabaseAdmin.from('ontology_properties').select('*');
  if (typeId) query = query.eq('type_id', typeId);

  const { data, error } = await query.order('type_id').order('name');
  if (error) throw new Error(`Failed to load ontology properties: ${error.message}`);

  if (!typeId) {
    cachedProperties = data || [];
    cacheTimestamp = Date.now();
  }
  return data || [];
}

export async function getRelationships(): Promise<RelationshipType[]> {
  if (cachedRelationships && isCacheValid()) return cachedRelationships;

  const { data, error } = await supabaseAdmin
    .from('ontology_relationships')
    .select('*')
    .order('name');

  if (error) throw new Error(`Failed to load ontology relationships: ${error.message}`);
  cachedRelationships = data || [];
  cacheTimestamp = Date.now();
  return cachedRelationships;
}

// ============================================================================
// IDENTIFIER PROPERTIES (used by Entity Resolution)
// ============================================================================

/**
 * Returns properties marked as identifiers for a given type.
 * These are used by L4 (Resolution) to match entities across sources.
 * 
 * For 'person': name, email, phone
 * For 'company': name, domain
 * For 'product': name, sku
 */
export async function getIdentifierProperties(typeId: string): Promise<ObjectProperty[]> {
  const allProps = await getProperties(typeId);
  return allProps.filter(p => p.is_identifier);
}

// ============================================================================
// VALIDATION
// ============================================================================

export async function isValidObjectType(typeId: string): Promise<boolean> {
  const types = await getObjectTypes();
  return types.some(t => t.id === typeId);
}

export async function isValidRelationship(name: string): Promise<boolean> {
  const rels = await getRelationships();
  return rels.some(r => r.name === name);
}

/**
 * Validates that a relationship is valid between two object types.
 * If the ontology_relationship has source/target type constraints, enforce them.
 */
export async function isValidLink(
  sourceTypeId: string,
  targetTypeId: string,
  relationship: string
): Promise<boolean> {
  const rels = await getRelationships();
  const rel = rels.find(r => r.name === relationship);
  if (!rel) return false;

  // If source_type_id is null, any source type is valid
  if (rel.source_type_id && rel.source_type_id !== sourceTypeId) return false;
  if (rel.target_type_id && rel.target_type_id !== targetTypeId) return false;

  return true;
}