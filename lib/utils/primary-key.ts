// lib/utils/primary-key.ts
/**
 * Deterministic primary key generation for object deduplication.
 *
 * Given an entity name, produces a stable slug that serves as a
 * unique identifier within (object_type_id, user_id).
 *
 * Examples:
 *   "Dr. Fernanda López"      → "fernanda-lopez"
 *   "Prof. James Chen"        → "james-chen"
 *   "MIT"                     → "mit"
 *   "Doñana National Park"    → "donana-national-park"
 *   "São Paulo"               → "sao-paulo"
 *   "CERN"                    → "cern"
 *   "  Dr.  María  Santos  "  → "maria-santos"
 */

const TITLE_PREFIXES = /^(dr\.?|prof\.?|professor|mr\.?|mrs\.?|ms\.?|sir|dame|rev\.?|ing\.?|lic\.?|dra\.?)\s+/i;

export function generatePrimaryKey(name: string): string {
  if (!name || !name.trim()) return '';

  let key = name
    .trim()
    // Normalize unicode → decompose accents
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')    // strip accents: ó→o, ñ→n, ã→a
    // Lowercase
    .toLowerCase()
    // Strip honorific prefixes
    .replace(TITLE_PREFIXES, '')
    // Remove possessives
    .replace(/'s\b/g, '')
    // Keep only alphanumeric + spaces
    .replace(/[^a-z0-9\s]/g, '')
    // Collapse whitespace
    .replace(/\s+/g, '-')
    // Trim dashes
    .replace(/^-+|-+$/g, '');

  return key || `entity-${Date.now()}`;
}

/**
 * Merge properties from a new extraction into existing properties.
 *
 * Strategy:
 * - New non-null values overwrite null/empty existing values
 * - For text fields: keep the longer/more detailed value
 * - For arrays: union
 * - Never overwrite a value with null
 */
export function mergeProperties(
  existing: Record<string, any>,
  incoming: Record<string, any>,
): Record<string, any> {
  const merged = { ...existing };

  for (const [key, newVal] of Object.entries(incoming)) {
    if (newVal == null || newVal === '') continue;

    const oldVal = merged[key];

    // Existing is empty → take new
    if (oldVal == null || oldVal === '') {
      merged[key] = newVal;
      continue;
    }

    // Both are strings → keep longer
    if (typeof oldVal === 'string' && typeof newVal === 'string') {
      if (newVal.length > oldVal.length) {
        merged[key] = newVal;
      }
      continue;
    }

    // Both are arrays → union
    if (Array.isArray(oldVal) && Array.isArray(newVal)) {
      const set = new Set([...oldVal, ...newVal]);
      merged[key] = Array.from(set);
      continue;
    }

    // Both are numbers → keep new (more recent data)
    if (typeof oldVal === 'number' && typeof newVal === 'number') {
      merged[key] = newVal;
      continue;
    }

    // Default: keep existing
  }

  return merged;
}
