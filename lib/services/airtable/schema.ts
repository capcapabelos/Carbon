// ═══════════════════════════════════════════════════════════════════
// lib/services/airtable/schema.ts
//
// Phase B — dynamic schema discovery for Airtable.
//
// Three capabilities expose the Airtable Meta API through typed helpers:
//   · listBases(creds)                            → user's accessible bases
//   · listTables(creds, baseId)                   → tables within a base
//   · getTableSchema(creds, baseId, tableId)      → fields of a single table
//
// The raw Airtable field types are translated to our NativeTypeDescriptor
// keys (airtable:singleSelect, airtable:currency, …) so the UI can use
// the shared native-type registry for rendering and compat checks.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import type { TemplateField } from '@/components/workspace/tabs/modelmanager/actiontypes/templates/types';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const META_API = 'https://api.airtable.com/v0/meta';
const AT = 'airtable:';

// ────────────────────────────────────────────────────────────────────
// Shapes returned by Airtable's Meta API
// ────────────────────────────────────────────────────────────────────

export interface AirtableBaseInfo {
  id:              string;
  name:            string;
  permissionLevel: 'none' | 'read' | 'comment' | 'edit' | 'create';
}

export interface AirtableTableInfo {
  id:          string;
  name:        string;
  description?: string;
  primaryFieldId?: string;
}

export interface AirtableFieldInfo {
  id:          string;
  name:        string;
  type:        string;            // Airtable's raw type string
  description?: string;
  options?:    Record<string, any>;
}

// ────────────────────────────────────────────────────────────────────
// Airtable type → our native-type key
//
// Unknown types fall through to `airtable:singleLineText` as the
// safest generic (coerces to text).  Every Airtable type that ships
// in the Meta API as of 2024 is covered — keep this in sync with
// nativeTypes.ts when Airtable adds new ones.
// ────────────────────────────────────────────────────────────────────

const AIRTABLE_TYPE_MAP: Record<string, string> = {
  // Text family
  singleLineText:         `${AT}singleLineText`,
  multilineText:          `${AT}multilineText`,
  richText:               `${AT}richText`,
  email:                  `${AT}email`,
  url:                    `${AT}url`,
  phoneNumber:            `${AT}phoneNumber`,

  // Choices
  singleSelect:           `${AT}singleSelect`,
  multipleSelects:        `${AT}multipleSelects`,

  // Numeric
  number:                 `${AT}number`,
  percent:                `${AT}percent`,
  currency:               `${AT}currency`,
  rating:                 `${AT}rating`,
  duration:               `${AT}duration`,

  // Toggle
  checkbox:               `${AT}checkbox`,

  // Temporal
  date:                   `${AT}date`,
  dateTime:               `${AT}dateTime`,

  // People
  singleCollaborator:     `${AT}singleCollaborator`,
  multipleCollaborators:  `${AT}multipleCollaborators`,

  // Media + relations
  multipleAttachments:    `${AT}attachment`,
  multipleRecordLinks:    `${AT}multipleRecordLinks`,
  barcode:                `${AT}barcode`,

  // Read-only (computed + system)
  formula:                `${AT}formula`,
  rollup:                 `${AT}rollup`,
  count:                  `${AT}count`,
  multipleLookupValues:   `${AT}lookup`,
  autoNumber:             `${AT}autoNumber`,
  createdTime:            `${AT}createdTime`,
  lastModifiedTime:       `${AT}lastModifiedTime`,
  createdBy:              `${AT}createdBy`,
  lastModifiedBy:         `${AT}lastModifiedBy`,
  button:                 `${AT}button`,
  externalSyncSource:     `${AT}singleLineText`, // treat as opaque text
};

const READ_ONLY_TYPES = new Set([
  'formula', 'rollup', 'count', 'multipleLookupValues',
  'autoNumber', 'createdTime', 'lastModifiedTime',
  'createdBy', 'lastModifiedBy', 'button',
]);

export function airtableTypeToNativeKey(airtableType: string): string {
  return AIRTABLE_TYPE_MAP[airtableType] ?? `${AT}singleLineText`;
}

/**
 * Map a coarse external type for the ontology bridge.  Used when we
 * need to feed TemplateField.type (which takes ExternalFieldType).
 */
function airtableTypeToExternal(airtableType: string): TemplateField['type'] {
  switch (airtableType) {
    case 'number': case 'percent': case 'currency': case 'rating': case 'duration':
    case 'count':  case 'autoNumber':
      return 'number';
    case 'checkbox':
      return 'boolean';
    case 'date':
      return 'date';
    case 'dateTime': case 'createdTime': case 'lastModifiedTime':
      return 'datetime';
    case 'email':
      return 'email';
    case 'url':
      return 'url';
    case 'richText':
      return 'richtext';
    case 'multipleAttachments':
      return 'file';
    case 'singleSelect': case 'multipleSelects':
      return 'enum';
    case 'multipleRecordLinks': case 'multipleCollaborators':
    case 'barcode': case 'rollup': case 'multipleLookupValues':
      return 'json';
    default:
      return 'string';
  }
}

// ────────────────────────────────────────────────────────────────────
// HTTP
// ────────────────────────────────────────────────────────────────────

function getToken(creds: ServiceCredentials): string {
  return creds.accessToken || creds.token || creds.apiKey || '';
}

async function airtableFetch(path: string, creds: ServiceCredentials): Promise<any> {
  // retryFetch: backoff exponencial + Retry-After honored para 429/5xx.
  // Antes de Fase 6.2 era `fetch` raw → Meta API moría a la primera 429.
  const res = await retryFetch(`${META_API}${path}`, {
    headers: {
      'Authorization': `Bearer ${getToken(creds)}`,
      'Content-Type':  'application/json',
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || body?.error?.type || `HTTP ${res.status}`;
    throw new Error(`Airtable Meta API: ${msg}`);
  }
  return body;
}

// ────────────────────────────────────────────────────────────────────
// Public helpers
// ────────────────────────────────────────────────────────────────────

export async function listBases(
  creds: ServiceCredentials,
): Promise<AirtableBaseInfo[]> {
  // Airtable paginates bases via offset. We collect all pages.
  const all: AirtableBaseInfo[] = [];
  let offset: string | undefined;
  do {
    const qs = offset ? `?offset=${encodeURIComponent(offset)}` : '';
    const data = await airtableFetch(`/bases${qs}`, creds);
    for (const b of (data.bases ?? [])) {
      all.push({
        id:              b.id,
        name:            b.name,
        permissionLevel: b.permissionLevel,
      });
    }
    offset = data.offset;
  } while (offset);
  return all;
}

export async function listTables(
  creds:  ServiceCredentials,
  baseId: string,
): Promise<AirtableTableInfo[]> {
  if (!baseId) return [];
  const data = await airtableFetch(`/bases/${baseId}/tables`, creds);
  return (data.tables ?? []).map((t: any) => ({
    id:             t.id,
    name:           t.name,
    description:    t.description,
    primaryFieldId: t.primaryFieldId,
  }));
}

export async function getTableSchema(
  creds:   ServiceCredentials,
  baseId:  string,
  tableId: string,
): Promise<AirtableFieldInfo[]> {
  if (!baseId || !tableId) return [];
  const data = await airtableFetch(`/bases/${baseId}/tables`, creds);
  const table = (data.tables ?? []).find(
    (t: any) => t.id === tableId || t.name === tableId,
  );
  if (!table) return [];
  return (table.fields ?? []).map((f: any) => ({
    id:          f.id,
    name:        f.name,
    type:        f.type,
    description: f.description,
    options:     f.options,
  }));
}

// ────────────────────────────────────────────────────────────────────
// Shape conversion — Airtable fields → our TemplateField[]
//
// The action modal injects these into request/response of write/read
// actions: they extend the static endpoint fields with the per-user
// column set discovered at runtime.
// ────────────────────────────────────────────────────────────────────

export interface FieldShapeForAction {
  /** Direction to use when injecting — follows the action's intent. */
  direction: TemplateField['direction'];
}

export function airtableFieldsToTemplateFields(
  rawFields: AirtableFieldInfo[],
  ctx:       FieldShapeForAction,
): TemplateField[] {
  return rawFields
    // For request-body fields, skip read-only types (Airtable rejects them).
    // For response-only direction we keep all of them.
    .filter((f) => ctx.direction === 'output'
      ? true
      : !READ_ONLY_TYPES.has(f.type))
    .map((f) => ({
      key:         `fields.${f.name}`,
      displayName: f.name,
      type:        airtableTypeToExternal(f.type),
      required:    false,
      direction:   ctx.direction,
      description: f.description ?? '',
      nativeType:  airtableTypeToNativeKey(f.type),
      nativeConfig: f.options ? { ...f.options, fieldId: f.id } : { fieldId: f.id },
    }));
}
