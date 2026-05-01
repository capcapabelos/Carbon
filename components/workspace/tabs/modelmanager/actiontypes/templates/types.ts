// ═══════════════════════════════════════════════════════════════════
// templates/types.ts — Core types for connector templates
//
// A connector template encodes the external schema of a third-party
// service so the mapping step can bridge OT properties ↔ external
// fields with type-safety and traceability.
// ═══════════════════════════════════════════════════════════════════

// ============================================================================
// FIELD TYPES
// ============================================================================

export type FieldDirection = 'input' | 'output' | 'bidirectional';

export type ExternalFieldType =
  | 'string' | 'number' | 'boolean' | 'date' | 'datetime'
  | 'email' | 'url' | 'json' | 'enum' | 'richtext' | 'file';

export type MappingStrategy =
  | 'direct' | 'static' | 'contextual' | 'transformed' | 'computed';

export type OntologyDataType =
  | 'text' | 'number' | 'decimal' | 'boolean'
  | 'date' | 'datetime' | 'email' | 'url' | 'json' | 'uuid';

// ============================================================================
// TEMPLATE FIELD — one field in the external service schema
// ============================================================================

export interface TemplateField {
  key: string;
  displayName: string;
  /** Coarse ontological type (bridges to OT types). */
  type: ExternalFieldType;
  required: boolean;
  direction: FieldDirection;
  description: string;
  group?: string;
  defaultMapping?: MappingStrategy;
  compatibleOntologyTypes?: OntologyDataType[];
  enumValues?: { value: string; label: string }[];
  placeholder?: string;
  defaultValue?: string | number | boolean;
  transformHint?: string;
  /**
   * Fase 9 — service-native type (e.g. `airtable:singleSelect`,
   * `stripe:money`).  References a descriptor in the service adapter's
   * `nativeTypes` registry.  Drives per-type rendering and compat rules.
   * Optional — fields without it fall back to the generic ontological
   * `type` rendering.
   */
  nativeType?: string;
  /** Per-field config for the native type (choices, scale, etc.). */
  nativeConfig?: Record<string, unknown>;
}

// ============================================================================
// ACTION TEMPLATE — one resource+operation combo
// ============================================================================

export type ActionDirection = 'read' | 'write' | 'readwrite';

export interface ActionTemplate {
  resource: string;
  operation: string;
  displayName: string;
  description: string;
  direction: ActionDirection;
  fields: TemplateField[];

  /** Constraints for custom fields added by the user. */
  constraints?: ActionConstraints;
}

export interface ActionConstraints {
  /** Field types the external API does NOT accept for this action. */
  forbiddenFieldTypes?: ExternalFieldType[];
  /** Max number of custom fields the user can add (undefined = unlimited). */
  maxCustomFields?: number;
  /** If true, user cannot add custom input fields (API has fixed schema). */
  fixedInputSchema?: boolean;
  /** If true, user cannot add custom output fields (API returns fixed shape). */
  fixedOutputSchema?: boolean;
}

// ============================================================================
// CONNECTOR TEMPLATE — top-level, one per service
// ============================================================================

export type ServiceCategory =
  | 'communication' | 'crm' | 'database' | 'spreadsheet'
  | 'project_management' | 'marketing' | 'ecommerce'
  | 'cloud' | 'storage' | 'analytics' | 'other';

export interface ConnectorTemplate {
  service: string;
  displayName: string;
  description: string;
  category: ServiceCategory;
  nodeNameForIcon: string;
  actions: ActionTemplate[];
}

// ============================================================================
// MAPPING STATE — runtime state for the connector mapping UI
// ============================================================================

export type ConnectorFieldMapping =
  | { strategy: 'unmapped' }
  | { strategy: 'direct'; propertyColumn: string; propertyDisplayName: string }
  | { strategy: 'static'; value: string }
  | { strategy: 'contextual'; source: 'current_user' | 'current_date' | 'current_workspace' }
  | { strategy: 'transformed'; propertyColumn: string; propertyDisplayName: string; transform: string }
  | { strategy: 'computed'; expression: string };

export interface ConnectorMappingRow {
  id: string;
  field: TemplateField;
  mapping: ConnectorFieldMapping;
}

export interface ConnectorMappingValue {
  service: string;
  resource: string;
  operation: string;
  objectType: {
    id: string;
    name: string;
    icon: string;
    color: string;
    primaryKeyColumn: string | null;
  } | null;
  rows: ConnectorMappingRow[];
  /** Fase 8.5/8.7 — declarative contract. Auto-derived in ConnectorPicker
   *  from operation; user can override in the mapping step header.
   *  `governed` (8.7) skips the mapping step entirely. Optional for
   *  back-compat with pre-migration drafts. */
  contract?: 'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed';
  /** Fase 9 — Mapping Canvas graph. Node+edge config (artifacts,
   *  transforms, policies) that becomes the primary mapping surface.
   *  Shape mirrors ReactFlow's Node/Edge.  Optional for back-compat:
   *  legacy drafts may have only `rows`. */
  canvas?: {
    nodes: Array<{
      id: string;
      type?: string;
      position: { x: number; y: number };
      data: Record<string, unknown>;
    }>;
    edges: Array<{
      id: string;
      source: string;
      target: string;
      sourceHandle?: string | null;
      targetHandle?: string | null;
      data?: Record<string, unknown>;
    }>;
  };
}
