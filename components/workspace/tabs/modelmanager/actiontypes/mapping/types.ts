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
  /** Legacy fallback — kept for back-compat with rows persisted before
   *  `mapping` was introduced. Reads as the identifier label. */
  identifierLabel: string;
  /** How this property gets its value at execution time. PK rows are
   *  always `unique_id` and locked. Other rows can be parameter /
   *  static / current_user / unique_id, picked via the Map-to popover. */
  mapping?: ModifyMapping;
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

// ── Link variant ───────────────────────────────────────────────────────────
//
// Backing link_type chosen for an add_link / delete_link action type.
// Mirrors the shape returned by /api/model?scope=all_link_types so the
// dropdown can render source → target with the right OT icons.

/**
 * The three join-method variants a link_type can take. Drives downstream
 * runtime behavior — see CreateLinkTypeWizard / object_links migrations:
 *   · 'fk'             → source object's FK column holds the target PK
 *   · 'join_table'     → an external dataset holds (source_pk, target_pk)
 *   · 'backing_object' → a third object_type acts as the relationship,
 *                         with its own properties (metadata on the link)
 */
export type LinkJoinMethod = 'fk' | 'join_table' | 'backing_object';

/** Identity of the OT that materialises a backing-object link. */
export interface BackingObjectTypeInfo {
  id: string;
  name: string;
  icon: string;
  color: string;
  /**
   * Column names on the backing OT that act as FKs to source / target.
   * The wizard treats them as auto-filled (system writes source.id and
   * target.id at runtime), so they are excluded from any mapping UI.
   */
  fkToSourceColumn: string | null;
  fkToTargetColumn: string | null;
}

export interface SelectedLinkType {
  id: string;
  name: string;
  displayName: string;
  cardinality: string;
  joinMethod: LinkJoinMethod;
  /** Set when joinMethod === 'fk'. */
  foreignKeyColumn: string | null;
  /** Set when joinMethod === 'backing_object'. */
  backing: BackingObjectTypeInfo | null;
  sourceTypeId: string;
  sourceTypeName: string;
  sourceTypeIcon: string;
  sourceTypeColor: string;
  targetTypeId: string;
  targetTypeName: string;
  targetTypeIcon: string;
  targetTypeColor: string;
}

export interface SelectedObject {
  id: string;
  name: string;
  primaryKey: string;
  objectTypeId: string;
}

/**
 * Mapping for the backing object created at runtime when the chosen
 * link type is a backing-object variant. Only meaningful for add_link.
 *
 * `rows` carry property → value bindings just like ModifyObjectMapping —
 * we deliberately reuse `ModifyMappingRow` so the executor can apply
 * the same dispatch logic across both flows. The 2 FK columns of the
 * backing OT are NEVER present in `rows`: they are auto-filled by the
 * runtime from the source/target object IDs.
 */
export interface LinkBackingMappingValue {
  rows: ModifyMappingRow[];
}

export interface LinkMappingValue {
  linkType: SelectedLinkType | null;
  sourceObject: SelectedObject | null;
  targetObject: SelectedObject | null;
  /** Backing OT property mappings — populated only for backing_object variants. */
  backing?: LinkBackingMappingValue;
}


export const IDENTIFIER_CATEGORY = 'Unique Identifier';

export function nextIdentifierLabel(rows: MappingRow[], category: string = IDENTIFIER_CATEGORY): string {
  const existing = new Set(rows.map(r => r.identifierLabel));
  let n = 1;
  while (existing.has(`${category} ${n}`)) n++;
  return `${category} ${n}`;
}
