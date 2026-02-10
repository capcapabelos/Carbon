/**
 * L3: Property Mapper
 * 
 * Maps raw extracted key-value pairs from a signal to the correct
 * ontology property definitions. Handles field aliasing, type casting,
 * and validation.
 * 
 * Example: { "e-mail": "john@acme.com" } → { property_name: "email", property_value: "john@acme.com" }
 * 
 * @module lib/pipeline/3-extraction/property-mapper
 */

import { getProperties, type ObjectProperty } from '../2-ontology/schema';
import { resolveFieldName, validatePropertyValue, castPropertyValue } from '../2-ontology/properties';

// ============================================================================
// TYPES
// ============================================================================

export interface MappedProperty {
  property_name: string;
  property_value: string;
  data_type: string;
  is_identifier: boolean;
  confidence: number;
  source_field: string;
}

// ============================================================================
// MAIN
// ============================================================================

/**
 * Map raw properties from extraction to ontology-validated properties.
 */
export async function mapProperties(
  typeId: string,
  rawProperties: Record<string, any>,
  sourceField: string,
): Promise<MappedProperty[]> {
  const ontologyProps = await getProperties(typeId);
  const propMap = new Map(ontologyProps.map(p => [p.name, p]));
  const result: MappedProperty[] = [];

  for (const [rawKey, rawValue] of Object.entries(rawProperties)) {
    if (rawValue === null || rawValue === undefined || rawValue === '') continue;

    // Resolve field name alias
    const resolvedName = resolveFieldName(rawKey);
    const ontologyProp = propMap.get(resolvedName);

    if (ontologyProp) {
      // Known property — validate and cast
      const stringValue = String(rawValue);
      if (validatePropertyValue(stringValue, ontologyProp.data_type)) {
        result.push({
          property_name: ontologyProp.name,
          property_value: stringValue,
          data_type: ontologyProp.data_type,
          is_identifier: ontologyProp.is_identifier,
          confidence: 0.9,
          source_field: `${sourceField}.${rawKey}`,
        });
      }
    } else {
      // Unknown property — store as-is with lower confidence
      result.push({
        property_name: resolvedName,
        property_value: String(rawValue),
        data_type: 'text',
        is_identifier: false,
        confidence: 0.5,
        source_field: `${sourceField}.${rawKey}`,
      });
    }
  }

  return result;
}

/**
 * Extract identifier properties from a mapped set.
 * Used by L4 Resolution for matching.
 */
export function getIdentifiersFromMapped(mapped: MappedProperty[]): Map<string, string> {
  const identifiers = new Map<string, string>();
  for (const prop of mapped) {
    if (prop.is_identifier && prop.confidence >= 0.7) {
      identifiers.set(prop.property_name, prop.property_value);
    }
  }
  return identifiers;
}