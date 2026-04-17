// Shared types for the Mapping step (step 2) of the action type wizard.

export interface SelectedObjectType {
  id: string;
  name: string;
  icon: string;
  color: string;
  status: string;
  primaryKeyColumn: string | null;
}

export interface ObjectTypeProperty {
  columnName: string;
  displayName: string;
  dataType: string;
  isPrimaryKey: boolean;
  isTitle: boolean;
}

export interface MappingRow {
  id: string;
  propertyColumn: string;
  propertyDisplayName: string;
  propertyDataType: string;
  isPrimaryKey: boolean;
  isTitle: boolean;
  identifierLabel: string;
}

export interface CreateObjectMappingValue {
  objectType: SelectedObjectType | null;
  rows: MappingRow[];
}

// ── Modify Object variant ──────────────────────────────────────────────────

export type ModifyMappingKind =
  | 'parameter'
  | 'static'
  | 'unique_id'
  | 'current_user'
  | 'property_ref';

export interface ModifyMapping {
  kind: ModifyMappingKind;
  parameterName?: string;
  /** When a Parameter is backed by a source property, this holds its column. Empty → parameter is the whole object type. */
  parameterSourceColumn?: string;
  staticValue?: string;
  refPropertyColumn?: string;
  /** Sequential number assigned to Unique Identifier mappings (1, 2, 3, ...). */
  uniqueIdNumber?: number;
}

export interface ModifyMappingRow {
  id: string;
  propertyColumn: string;
  propertyDisplayName: string;
  propertyDataType: string;
  isPrimaryKey: boolean;
  isTitle: boolean;
  mapping: ModifyMapping;
}

export interface ModifyObjectMappingValue {
  objectType: SelectedObjectType | null;
  rows: ModifyMappingRow[];
  /** Only meaningful when used with the modify_or_create (upsert) variant. */
  pkMode?: 'auto' | 'user';
}


export const IDENTIFIER_CATEGORY = 'Unique Identifier';

export function nextIdentifierLabel(rows: MappingRow[], category: string = IDENTIFIER_CATEGORY): string {
  const existing = new Set(rows.map(r => r.identifierLabel));
  let n = 1;
  while (existing.has(`${category} ${n}`)) n++;
  return `${category} ${n}`;
}
