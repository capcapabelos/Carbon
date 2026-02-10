/**
 * L2: Ontology — Relationship Definitions
 * 
 * Utilities for working with relationships between objects.
 * Defines what connections are valid and how to infer them.
 * 
 * @module lib/pipeline/2-ontology/relationships
 */

import { getRelationships, CoreRelationships, type RelationshipType } from './schema';

// ============================================================================
// RELATIONSHIP INFERENCE
// ============================================================================

/**
 * Infer the most likely relationship between two object types
 * based on context clues from the source signal.
 */
export function inferRelationship(
  sourceType: string,
  targetType: string,
  context?: string,
): string {
  // Direct mappings based on type pairs
  const key = `${sourceType}→${targetType}`;
  const PAIR_DEFAULTS: Record<string, string> = {
    'person→company':     CoreRelationships.WORKS_AT,
    'person→person':      CoreRelationships.WORKS_WITH,
    'person→project':     CoreRelationships.MANAGES,
    'person→product':     CoreRelationships.PURCHASED,
    'product→company':    CoreRelationships.SOLD_BY,
    'company→product':    CoreRelationships.OWNS,
    'person→event':       CoreRelationships.CONTACTED,
  };

  // Check for context-based overrides
  if (context) {
    const lower = context.toLowerCase();
    if (lower.includes('bought') || lower.includes('purchased') || lower.includes('ordered')) {
      return CoreRelationships.PURCHASED;
    }
    if (lower.includes('contact') || lower.includes('called') || lower.includes('emailed')) {
      return CoreRelationships.CONTACTED;
    }
    if (lower.includes('manage') || lower.includes('lead') || lower.includes('responsible')) {
      return CoreRelationships.MANAGES;
    }
    if (lower.includes('transact') || lower.includes('paid') || lower.includes('invoice')) {
      return CoreRelationships.TRANSACTED_WITH;
    }
    if (lower.includes('subscri') || lower.includes('signed up')) {
      return CoreRelationships.SUBSCRIBES_TO;
    }
  }

  return PAIR_DEFAULTS[key] || CoreRelationships.MENTIONED_WITH;
}

/**
 * Get all valid relationship names for a given source→target type pair.
 */
export async function getValidRelationships(
  sourceType: string,
  targetType: string,
): Promise<RelationshipType[]> {
  const all = await getRelationships();
  return all.filter(r => {
    const sourceOk = !r.source_type_id || r.source_type_id === sourceType;
    const targetOk = !r.target_type_id || r.target_type_id === targetType;
    return sourceOk && targetOk;
  });
}

/**
 * Check if a relationship is bidirectional.
 * If so, querying from either direction should find the connection.
 */
export async function isBidirectional(relationshipName: string): Promise<boolean> {
  const all = await getRelationships();
  const rel = all.find(r => r.name === relationshipName);
  return rel ? !rel.is_directional : false;
}