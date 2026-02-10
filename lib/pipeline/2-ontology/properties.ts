/**
 * L2: Ontology — Property Definitions
 * 
 * Utilities for working with object properties. Properties are the
 * key-value pairs that describe an object (email, revenue, status, etc.)
 * 
 * The ontology defines which properties are valid for each object type
 * and which ones serve as identifiers for entity resolution.
 * 
 * @module lib/pipeline/2-ontology/properties
 */

import { getProperties, type ObjectProperty } from './schema';

// ============================================================================
// PROPERTY HELPERS
// ============================================================================

/**
 * Get all identifier properties across all types.
 * Used by L4 Resolution to know what fields to match on.
 */
export async function getAllIdentifiers(): Promise<Map<string, ObjectProperty[]>> {
  const allProps = await getProperties();
  const map = new Map<string, ObjectProperty[]>();

  for (const prop of allProps) {
    if (!prop.is_identifier) continue;
    const existing = map.get(prop.type_id) || [];
    existing.push(prop);
    map.set(prop.type_id, existing);
  }

  return map;
}

/**
 * Validate a property value against its expected data_type.
 */
export function validatePropertyValue(value: any, dataType: string): boolean {
  switch (dataType) {
    case 'text': return typeof value === 'string';
    case 'number': return !isNaN(Number(value));
    case 'boolean': return typeof value === 'boolean' || value === 'true' || value === 'false';
    case 'date': return !isNaN(Date.parse(String(value)));
    case 'json': {
      try { JSON.parse(typeof value === 'string' ? value : JSON.stringify(value)); return true; }
      catch { return false; }
    }
    case 'email': return /^[\w.-]+@[\w.-]+\.\w{2,}$/.test(String(value));
    case 'url': return /^https?:\/\//.test(String(value));
    case 'phone': return /^[\d\s+()-]{7,}$/.test(String(value));
    default: return true;
  }
}

/**
 * Cast a property value to its expected type.
 */
export function castPropertyValue(value: any, dataType: string): string | number | boolean {
  switch (dataType) {
    case 'number': return Number(value);
    case 'boolean': return value === true || value === 'true';
    default: return String(value);
  }
}

/**
 * Maps raw field names (from extraction) to ontology property names.
 * Handles common variations: "e-mail" → "email", "company_name" → "name", etc.
 */
export const FIELD_ALIASES: Record<string, string> = {
  // Person
  'e-mail': 'email',
  'email_address': 'email',
  'mail': 'email',
  'full_name': 'name',
  'first_name': 'name',
  'display_name': 'name',
  'phone_number': 'phone',
  'tel': 'phone',
  'mobile': 'phone',
  'job_title': 'role',
  'position': 'role',
  'title': 'role',
  // Company
  'company_name': 'name',
  'org_name': 'name',
  'organization_name': 'name',
  'website': 'domain',
  'site': 'domain',
  'sector': 'industry',
  // Product
  'product_name': 'name',
  'item_name': 'name',
  'sku_code': 'sku',
  'product_code': 'sku',
  'cost': 'price',
  'unit_price': 'price',
  // Transaction
  'total': 'amount',
  'value': 'amount',
  'ref': 'reference',
  'reference_id': 'reference',
  'order_id': 'reference',
  'invoice_id': 'reference',
};

/**
 * Resolve a raw field name to its canonical ontology property name.
 */
export function resolveFieldName(rawField: string): string {
  const lower = rawField.toLowerCase().replace(/\s+/g, '_');
  return FIELD_ALIASES[lower] || lower;
}