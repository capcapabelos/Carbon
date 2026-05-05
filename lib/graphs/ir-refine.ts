import type { IRFilter } from './graph-query-ir';
import type { UnifiedNode } from './query-types';

/**
 * Client-side refinement engine.
 * Takes a cached list of UnifiedNodes and applies a new set of IRFilters
 * to quickly drill down without hitting the backend.
 * 
 * Supports the exact same 12 operators as the backend Kuzu/Postgres engines.
 */
export function refineNodes(nodes: UnifiedNode[], filters: IRFilter[]): UnifiedNode[] {
  if (!filters || filters.length === 0) return nodes;

  return nodes.filter(node => {
    return filters.every(filter => {
      const val = node.properties[filter.column];

      switch (filter.operator) {
        case 'eq':
          return val === filter.value;
        case 'neq':
          return val !== filter.value;
        case 'gt':
          return val !== null && val !== undefined && Number(val) > Number(filter.value);
        case 'gte':
          return val !== null && val !== undefined && Number(val) >= Number(filter.value);
        case 'lt':
          return val !== null && val !== undefined && Number(val) < Number(filter.value);
        case 'lte':
          return val !== null && val !== undefined && Number(val) <= Number(filter.value);
        case 'contains':
          return String(val ?? '').toLowerCase().includes(String(filter.value).toLowerCase());
        case 'regex':
          try {
            const re = new RegExp(String(filter.value), 'i');
            return re.test(String(val ?? ''));
          } catch {
            return false;
          }
        case 'null':
          return val === null || val === undefined;
        case 'not_null':
          return val !== null && val !== undefined;
        case 'in': {
          if (!Array.isArray(filter.value)) return false;
          return filter.value.includes(String(val));
        }
        case 'between': {
          if (!Array.isArray(filter.value) || filter.value.length !== 2) return false;
          const [min, max] = filter.value;
          const numVal = Number(val);
          return val !== null && val !== undefined && numVal >= Number(min) && numVal <= Number(max);
        }
        default:
          // Fallback to strict equality if no operator is defined
          return val === filter.value;
      }
    });
  });
}
