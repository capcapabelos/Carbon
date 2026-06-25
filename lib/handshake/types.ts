// lib/handshake/types.ts
// ═══════════════════════════════════════════════════════════════════
// Handshake Paradigm v1 — TypeScript types
// ═══════════════════════════════════════════════════════════════════
//
// Single source of truth for the handshake data model. Mirrors the
// schema declared in supabase/migrations/20260608_handshakes.sql.
//
// Reemplaza el legacy `mapping.rows[]` (las 7 estrategias unmapped|
// direct|static|contextual|transformed|computed) con un modelo
// declarativo, recursivo y composable.
//
// Estructura
// ──────────
//   Handshake
//     ├─ Header        (refs + contract envelope)
//     ├─ Identity      (cómo el servicio identifica una instancia OT)
//     ├─ Bindings      (outbound + inbound)
//     ├─ Policies      (conflict resolution, missing/mismatch handling)
//     └─ ServiceSchemaSnapshot  (schema dinámico congelado at sign-time)
//
// Out of scope v1 (declarado, no consumido en runtime):
//   · contract='stepped'
//   · BindingSource.kind='lookup' (cross-OT lookups)
//   · SHACLValidation runtime enforcement
//   · schema drift detection
// ═══════════════════════════════════════════════════════════════════

// ──────────────────────────────────────────────────────────────────
// Canonical handshake data types — the SINGLE source of truth.
// ──────────────────────────────────────────────────────────────────
// The z.enum (lib/handshake/schemas.ts), CANONICAL_LITERAL_TYPES, and
// the CanonicalTypePicker groups all DERIVE from this array, so the four
// representations can never drift. This is the RECOGNISED set — a
// superset that keeps legacy + dataset-shaped values (Text/Time/Geohash/
// Geometry/Media/Array/Binary) so already-persisted bindings still
// validate against the z.enum gate. The ontology-property picker narrows
// what it OFFERS separately; this list governs only what is RECOGNISED.
// ADD-ONLY: removing a member rejects persisted bindings that hold it.
export const CANONICAL_DATA_TYPES = [
  'String', 'Text',
  'Short', 'Integer', 'Long', 'Float', 'Double', 'Decimal',
  'Boolean',
  'Date', 'Time', 'Timestamp',
  'GeoPoint', 'Geohash', 'Geometry',
  'Object', 'Array', 'Vector',
  'Binary', 'Attachment', 'Media', 'MediaReference',
  'TimeSeries',
] as const;

export type CanonicalDataType = typeof CANONICAL_DATA_TYPES[number];

// ──────────────────────────────────────────────────────────────────
// Contract type (v1 scope: sin 'stepped')
// ──────────────────────────────────────────────────────────────────
export type HandshakeContract = 'reciprocal' | 'inbound' | 'outbound';

// ──────────────────────────────────────────────────────────────────
// Identity — cómo el servicio identifica una instancia del OT
// ──────────────────────────────────────────────────────────────────
//
//   none        → create-only / batch insertOnly. Sin matching.
//   externalId  → 1 OT property mapea al ID opaco del servicio
//                 (ej. Airtable recordId, Shopify product.id).
//   fieldMatch  → upsert por N campos (mergeKeys). Cada merge key
//                 DEBE existir como outbound binding del handshake
//                 (constraint enforced por handshake_identity_keys.
//                 outbound_binding_id FK).
//   compound    → JSONata que computa el ID a partir de N propiedades.
//                 (declarado, runtime support en fase posterior).
//   insertOnly  → batch inbound. Optional dedupeStrategy para evitar
//                 duplicados cuando el servicio re-emite payloads.
//
export type Identity =
  | { kind: 'none' }
  | { kind: 'externalId'; otProperty: string; serviceField: string }
  | { kind: 'fieldMatch'; mergeKeys: MergeKey[] }
  | { kind: 'compound'; expression: string /* JSONata */ }
  | { kind: 'insertOnly'; deduplicationStrategy?: DeduplicationStrategy };

export interface MergeKey {
  /** FK a handshake_outbound_bindings.id — la merge key es uno de los outbound. */
  outboundBindingId: string;
  /** Orden de aplicación (lower = first). */
  priority: number;
}

export type DeduplicationStrategy =
  | { kind: 'none' }
  | { kind: 'byField'; otProperty: string }
  | { kind: 'byHash'; fields: string[] };

// ──────────────────────────────────────────────────────────────────
// BindingSource — recursivo, reemplaza las 7 estrategias legacy
// ──────────────────────────────────────────────────────────────────
//
//   property   → leer de una OT property               (ex 'direct')
//   static     → valor literal con tipo canónico       (ex 'static')
//   contextual → token runtime (user, workspace, now)  (ex 'contextual')
//   transform  → función pura sobre otro BindingSource (ex 'transformed', composable)
//   computed   → JSONata sobre N inputs                (ex 'computed')
//   lookup     → cross-OT lookup (declarado, no implementado en v1)
//
// El interpreter (lib/handshake/source-interpreter.ts, fase 3) resuelve
// recursivamente contra un contexto { otRow, user, workspace, now, … }.
//
export type BindingSource =
  | { kind: 'property'; otProperty: string }
  | { kind: 'static'; value: unknown; literalType: CanonicalDataType }
  | { kind: 'contextual'; token: ContextualToken }
  | {
      kind: 'transform';
      fn: TransformFn;
      input: BindingSource;
      params?: Record<string, unknown>;
    }
  | {
      kind: 'computed';
      expression: string; // JSONata
      inputs: Record<string, BindingSource>;
    }
  | { kind: 'lookup'; fromObjectType: string; key: BindingSource };

export type ContextualToken =
  | 'user.id'
  | 'user.email'
  | 'workspace.id'
  | 'now'
  | 'today'
  | 'execution.id';

export type TransformFn =
  | 'lower'
  | 'upper'
  | 'trim'
  | 'parse_date'
  | 'format_date'
  | 'to_string'
  | 'to_number'
  | 'to_boolean'
  | 'json_parse'
  | 'json_stringify';

// ──────────────────────────────────────────────────────────────────
// Bindings — outbound (OT→service) + inbound (service→OT)
// ──────────────────────────────────────────────────────────────────

export interface OutboundBinding {
  id: string;
  handshakeId: string;
  serviceField: string;
  serviceNativeType: string; // ej. 'airtable:singleLineText'
  required: boolean;
  source: BindingSource;
  validations?: SHACLValidation[]; // forward-compat (no enforced en v1)
  sortOrder: number;
}

export interface InboundBinding {
  id: string;
  handshakeId: string;
  otProperty: string;            // FK lógico a object_type_properties.column_name
  otDataType: CanonicalDataType; // tipo esperado en OT
  serviceField: string;
  serviceNativeType: string;
  normalization?: NormalizationRule;
  fallback?: BindingSource;      // si el campo no viene en la response
  sortOrder: number;
}

// ──────────────────────────────────────────────────────────────────
// Forward-compat slots (declarados, ya en contract-artifact.ts)
// ──────────────────────────────────────────────────────────────────

export interface SHACLValidation {
  rule:
    | 'minLength'
    | 'maxLength'
    | 'pattern'
    | 'minInclusive'
    | 'maxInclusive'
    | 'in';
  params: Record<string, unknown>;
  severity: 'blocking' | 'warning' | 'info';
  message?: string;
}

export interface NormalizationRule {
  operator:
    | 'lower'
    | 'upper'
    | 'trim'
    | 'normalize_email'
    | 'normalize_phone'
    | 'parse_date';
  params?: Record<string, unknown>;
}

// ──────────────────────────────────────────────────────────────────
// Policies — comportamiento ante conflictos / missing / mismatch
// ──────────────────────────────────────────────────────────────────

export interface HandshakePolicies {
  /** Reciprocal sync conflict resolution. Default: 'service-wins'. */
  conflictResolution?: 'service-wins' | 'ot-wins' | 'last-write-wins' | 'manual';
  /** Comportamiento si un outbound binding required no resuelve. */
  onMissingRequired?: 'fail' | 'skip-row' | 'use-default';
  /** Comportamiento si el tipo declarado no coincide con el observado. */
  onTypeMismatch?: 'coerce' | 'fail' | 'warn';
}

// ──────────────────────────────────────────────────────────────────
// ServiceSchemaSnapshot — schema dinámico congelado at sign-time
// ──────────────────────────────────────────────────────────────────
// Genérico en core. Cada servicio extiende serviceData con su shape.

export interface ServiceSchemaSnapshot<TServiceData = Record<string, unknown>> {
  service: string;
  version: string;       // versión del schema/API del servicio
  discoveredAt: string;  // ISO timestamp
  serviceData: TServiceData;
}

// ── Airtable-specific snapshot ────────────────────────────────────

export interface AirtableFieldDescriptor {
  id: string;
  name: string;
  type: string;        // raw Airtable field type (ej. 'singleLineText')
  nativeType: string;  // ej. 'airtable:singleLineText'
  options?: Record<string, unknown>;
}

export interface AirtableSchemaData {
  base: { id: string; name: string };
  table: { id: string; name: string };
  fields: AirtableFieldDescriptor[];
}

export type AirtableSchemaSnapshot = ServiceSchemaSnapshot<AirtableSchemaData> & {
  service: 'airtable';
};

// ── AWS DynamoDB-specific snapshot ────────────────────────────────

export interface AwsDynamoDbFieldDescriptor {
  name:        string;
  /** Raw DynamoDB attribute type ('S','N','B','BOOL','NULL','L','M','SS','NS','BS'). */
  type:        string;
  /** Namespaced — ej. 'awsdynamodb:string'. */
  nativeType:  string;
  /** True si el attribute es part del key schema (HASH o RANGE). */
  isKey:       boolean;
  /** Cuántos sampled items lo contenían. Pista de cobertura del sampling. */
  occurrences: number;
}

export interface AwsDynamoDbSchemaData {
  region:    string;
  table:     {
    name: string;
    arn:  string;
    itemCount?: number;
    status: string;
  };
  /** Key schema descubierta vía DescribeTable (estructura, no opinable). */
  keySchema: {
    hashKey:    string;
    rangeKey?:  string;
    hashType:   'S' | 'N' | 'B';
    rangeType?: 'S' | 'N' | 'B';
  };
  /** Attributes observados vía sample-scan (dinámicos por item — no autoritativos). */
  fields:    AwsDynamoDbFieldDescriptor[];
  /** GSI + LSI combinados — útil para Query operations. */
  indexes:   {
    name:       string;
    type:       'GSI' | 'LSI';
    hashKey:    string;
    rangeKey?:  string;
    projection?: 'KEYS_ONLY' | 'INCLUDE' | 'ALL';
  }[];
}

export type AwsDynamoDbSchemaSnapshot = ServiceSchemaSnapshot<AwsDynamoDbSchemaData> & {
  service: 'awsdynamodb';
};

// ── Google BigQuery-specific snapshot ─────────────────────────────

export interface GoogleBigQueryFieldDescriptor {
  name:        string;
  /** Raw BigQuery type (STRING, INT64, NUMERIC, …). */
  type:        string;
  /** Cardinality: NULLABLE | REQUIRED | REPEATED. REPEATED = ARRAY. */
  mode:        'NULLABLE' | 'REQUIRED' | 'REPEATED';
  /** Namespaced — ej. 'googlebigquery:int64'. */
  nativeType:  string;
  description?: string;
  /** Solo poblado para STRUCT/RECORD — recursivo. */
  fields?:     GoogleBigQueryFieldDescriptor[];
}

export interface GoogleBigQuerySchemaData {
  project:  { id: string };
  dataset:  { id: string };
  table:    {
    id:           string;
    type?:        string;
    description?: string;
    /** BigQuery devuelve numRows como string — puede exceder JS Number. */
    numRows?:     string;
  };
  /** Region/multi-region donde vive el dataset (US, EU, asia-southeast1…). */
  location?:  string;
  fields:     GoogleBigQueryFieldDescriptor[];
}

export type GoogleBigQuerySchemaSnapshot =
  ServiceSchemaSnapshot<GoogleBigQuerySchemaData> & {
    service: 'googlebigquery';
  };

// ── Google Sheets-specific snapshot ───────────────────────────────

export interface GoogleSheetsFieldDescriptor {
  /** Header text from the configured headerRow. */
  name:          string;
  /** 0-indexed column position dentro del sheet. */
  position:      number;
  /** Namespaced — ej. 'googlesheets:number'. */
  nativeType:    string;
  /**
   * Cuántos sampled values matched el inferred type. `0` = todos null/empty
   * (default a string), `N` = tipo confiable.
   */
  observedCount: number;
}

export interface GoogleSheetsSchemaData {
  spreadsheet:  { id: string; name?: string };
  sheet:        {
    /** Numeric sheetId — único dentro del spreadsheet. */
    id:           number;
    /** Display title — la pestaña que el user ve en Sheets. */
    title:        string;
    rowCount?:    number;
    columnCount?: number;
  };
  /** 1-indexed — fila usada como headers at discovery time. */
  headerRow:    number;
  fields:       GoogleSheetsFieldDescriptor[];
}

export type GoogleSheetsSchemaSnapshot =
  ServiceSchemaSnapshot<GoogleSheetsSchemaData> & {
    service: 'googlesheets';
  };

// ── HubSpot-specific snapshot ─────────────────────────────────────

export interface HubSpotPropertyOptionDescriptor {
  value:        string;
  label:        string;
  displayOrder?: number;
}

export interface HubSpotPropertyDescriptor {
  /** Internal name (e.g. 'email', 'firstname', custom 'lead_score__c'). */
  name:         string;
  label:        string;
  /** Raw HubSpot data type (string, number, date, datetime, enumeration, bool, json, …). */
  type:         string;
  /** UI fieldType (text, textarea, select, radio, checkbox, booleancheckbox, phonenumber, html, currency, …). */
  fieldType:    string;
  /** Namespaced — ej. 'hubspot:enumeration'. */
  nativeType:   string;
  /** Property group (organización UI). */
  groupName?:   string;
  description?: string;
  /** Enum values cuando type=enumeration. */
  options?:     HubSpotPropertyOptionDescriptor[];
  /** True si HubSpot computes server-side (read-only en outbound). */
  calculated?:    boolean;
  /** True si es system-managed (createdAt, updatedAt, hubspot_owner_id, …). */
  hubspotDefined?: boolean;
}

export interface HubSpotPipelineStageDescriptor {
  id:           string;
  label:        string;
  displayOrder?: number;
}

export interface HubSpotPipelineDescriptor {
  id:     string;
  label:  string;
  /** Stages ordered ASC por displayOrder. */
  stages: HubSpotPipelineStageDescriptor[];
}

export interface HubSpotFormDescriptor {
  id:        string;
  name:      string;
  formType?: string;
}

export interface HubSpotSchemaData {
  /** Resource singular del action profile: contact / company / deal / ticket / engagement / form. */
  objectType: string;
  /** Properties descubiertas. Vacío para `objectType=form` (schema dinámico per-form). */
  properties: HubSpotPropertyDescriptor[];
  /** Solo presente para deal/ticket — pipeline-stage matrix para validateBody. */
  pipelines?: HubSpotPipelineDescriptor[];
  /** Solo presente para form — el form seleccionado para getSubmissions. */
  form?:      HubSpotFormDescriptor;
}

export type HubSpotSchemaSnapshot =
  ServiceSchemaSnapshot<HubSpotSchemaData> & {
    service: 'hubspot';
  };

// ── Salesforce-specific snapshot ──────────────────────────────────

export interface SalesforcePicklistValueDescriptor {
  value:        string;
  label:        string;
  /** False = deprecated/inactive (preserved for legacy outbound bindings). */
  active:       boolean;
  /** True = picklist's stored default cuando no se provee value. */
  defaultValue: boolean;
}

export interface SalesforceFieldDescriptor {
  /** API name — ej. 'Email', 'Custom_Field__c'. */
  name:           string;
  label:          string;
  /** REST type (string|int|picklist|reference|...). */
  type:           string;
  /** Namespaced — ej. 'salesforce:enumeration'. */
  nativeType:     string;
  /** True si custom (suffix __c). */
  custom:         boolean;
  /** True si formula/roll-up — siempre read-only en outbound. */
  calculated:     boolean;
  /** True si Salesforce permite null (validates required). */
  nillable:       boolean;
  /** True si SF acepta el field en POST /sobjects/{Name}. */
  createable:     boolean;
  /** True si SF acepta el field en PATCH /sobjects/{Name}/{id}. */
  updateable:     boolean;
  defaultedOnCreate: boolean;
  /** Resolved: false si calculated || (!createable && !updateable). */
  writable:       boolean;
  length?:        number;
  precision?:     number;
  scale?:         number;
  /** Solo type=picklist|multipicklist. */
  picklistValues?: SalesforcePicklistValueDescriptor[];
  /** sObjects target para lookup/master-detail. */
  referenceTo?:   string[];
  relationshipName?: string;
  restrictedPicklist?: boolean;
  description?:   string;
}

export interface SalesforceRecordTypeDescriptor {
  recordTypeId:             string;
  /** UI label. */
  name:                     string;
  /** API name (DeveloperName). */
  developerName:            string;
  /** True = default RT cuando el caller no especifica recordTypeId. */
  defaultRecordTypeMapping: boolean;
}

export interface SalesforceSchemaData {
  /** Resource del action profile (lead/contact/account/opportunity/case/task/user/customObject). */
  resource:      string;
  /** API name del sObject — ej. 'Lead', 'MyThing__c'. */
  sObjectName:   string;
  /** Display label. */
  sObjectLabel:  string;
  /** True si custom sObject. */
  sObjectCustom: boolean;
  /** Fields descubiertos via describe (standard + custom uniformemente). */
  fields:        SalesforceFieldDescriptor[];
  /** Record types disponibles (master excluded, available only). Ausente si <2. */
  recordTypes?:  SalesforceRecordTypeDescriptor[];
  /** Record type seleccionado por el user (afecta required fields + picklist filtering). */
  selectedRecordTypeId?: string;
}

export type SalesforceSchemaSnapshot =
  ServiceSchemaSnapshot<SalesforceSchemaData> & {
    service: 'salesforce';
  };

// ── Microsoft Dynamics 365 / Dataverse-specific snapshot ─────────

export interface DynamicsOptionValueDescriptor {
  /** Numeric stored value — Dataverse persists ints, not strings. */
  value:        number;
  /** Localized label. */
  label:        string;
  /** Color hint para State/Status options. */
  color?:       string;
}

export interface DynamicsAttributeDescriptor {
  /** Logical name lowercase — ej. 'firstname', 'address1_line1'. */
  logicalName:    string;
  /** Localized display label. */
  displayName:    string;
  /** Raw Dataverse type — 'String' | 'Picklist' | 'Lookup' | 'Money' | 'Virtual' | etc. */
  attributeType:  string;
  /** Subtype para Virtual (ej. 'MultiSelectPicklistType'). */
  attributeTypeName?: string;
  /** Namespaced — ej. 'dynamics:enumeration'. */
  nativeType:     string;
  /** True si es custom (con publisher prefix). */
  isCustom:       boolean;
  /** True si es computed by the platform (read-only siempre). */
  isLogical:      boolean;
  isValidForCreate: boolean;
  isValidForUpdate: boolean;
  isValidForRead:   boolean;
  /** Resolved: false si isLogical || (!isValidForCreate && !isValidForUpdate). */
  writable:       boolean;
  requiredLevel?: 'None' | 'Recommended' | 'ApplicationRequired' | 'SystemRequired';
  format?:        string;
  dateTimeBehavior?: string;
  maxLength?:     number;
  precision?:     number;
  /** Options para Picklist/State/Status/MultiSelectPicklist. */
  options?:       DynamicsOptionValueDescriptor[];
  /** Target entity logical names para Lookup/Customer/Owner. Múltiples = polymorphic. */
  targets?:       string[];
  description?:   string;
}

export interface DynamicsSchemaData {
  /** Resource del action profile — Fase 13 baseline: solo 'account'. */
  resource:             string;
  /** Logical name del entity — ej. 'account', 'contact', 'new_project'. */
  entityLogicalName:    string;
  /** Plural URL segment — ej. 'accounts', 'new_projects'. Usado en /api/data/v9.2/accounts. */
  entitySetName:        string;
  /** Display label. */
  entityLabel:          string;
  /** True si es custom entity. */
  isCustomEntity:       boolean;
  /** Logical name del primary id attribute (ej. 'accountid'). */
  primaryIdAttribute:   string;
  /** Logical name del primary name attribute (ej. 'name'). */
  primaryNameAttribute?: string;
  /** Attributes (standard + custom uniformemente). */
  attributes:           DynamicsAttributeDescriptor[];
}

export type DynamicsSchemaSnapshot =
  ServiceSchemaSnapshot<DynamicsSchemaData> & {
    service: 'microsoftdynamicscrm';
  };

// ── Microsoft Excel-specific snapshot ─────────────────────────────

export type ExcelInferredTypeDescriptor =
  | 'string' | 'number' | 'boolean'
  | 'date' | 'datetime'
  | 'currency' | 'percent'
  | 'formula' | 'error'
  | 'mixed' | 'empty';

export interface ExcelColumnDescriptor {
  /** Column ID (opaque, asignado por Excel). */
  id:            string;
  /** Header text — el name visible en la primera fila. */
  name:          string;
  /** 0-indexed column position dentro de la table. */
  index:         number;
  /** Tipo inferred del sample. */
  inferredType:  ExcelInferredTypeDescriptor;
  /** Namespaced — ej. 'excel:string'. */
  nativeType:    string;
  /**
   * Cuántos sampled values matched el inferred type. `0` = todos
   * null/empty (default a string), `N` ≥ 1 = tipo confiable.
   */
  observedCount: number;
}

export interface ExcelTableDescriptor {
  /** Table ID (opaque). */
  id:           string;
  /** Table name — API friendly, asignado por Excel. */
  name:         string;
  showHeaders:  boolean;
  showTotals:   boolean;
  /** Worksheet ID que contiene esta table — populated cuando se descubre via worksheet scope. */
  worksheetId?: string;
}

export interface ExcelSchemaData {
  /** Resource del action profile — Fase 14 baseline: 'table'. */
  resource:     string;
  /** Workbook DriveItem ID. */
  workbookId:   string;
  /** Optional drive override (`/drives/{id}` para SharePoint). Sin esto, default `/me/drive`. */
  driveId?:     string;
  /** Worksheet ID — útil cuando user pickea worksheet en el chain. Optional. */
  worksheetId?: string;
  /** Table metadata. */
  table:        ExcelTableDescriptor;
  /** Range address — ej. 'Sheet1!A1:D100'. */
  rangeAddress?: string;
  /** Columns ordered por index. */
  columns:      ExcelColumnDescriptor[];
  /** Total filas (incluye header si showHeaders=true). */
  rowCount?:    number;
}

export type ExcelSchemaSnapshot =
  ServiceSchemaSnapshot<ExcelSchemaData> & {
    service: 'excel';
  };

// ──────────────────────────────────────────────────────────────────
// SharePoint — Fase 15.3
// ──────────────────────────────────────────────────────────────────

export type SharePointNativeTypeDescriptor =
  | 'text' | 'number' | 'boolean'
  | 'date' | 'dateTime'
  | 'choice' | 'lookup'
  | 'personOrGroup' | 'hyperlink'
  | 'currency' | 'calculated';

export interface SharePointColumnDescriptor {
  /** Column ID (opaque, GUID-like). */
  id:           string;
  /** Internal name — el key que va en `{fields: {<name>: ...}}` POST/PATCH. */
  name:         string;
  /** Localized display title. */
  displayName:  string;
  description?: string;
  /** True si requerido para create. */
  required:     boolean;
  /** True si platform-managed (calculated, system fields). */
  readOnly:     boolean;
  /** True si oculto en list views. */
  hidden:       boolean;
  /** Detected native type. */
  inferredType: SharePointNativeTypeDescriptor;
  /** Namespaced — ej. 'sharepoint:choice'. */
  nativeType:   string;
  /** Choice values cuando inferredType='choice' — útil para UI dropdown + validación. */
  choices?:     string[];
  /**
   * True si la choice column permite valores fuera del set predefinido.
   * Cuando `allowTextEntry=true`, validators DEBEN skipear el "value not in
   * allowed choices" warning — SharePoint acepta cualquier string.
   */
  allowTextEntry?: boolean;
  /** Lookup target listId cuando inferredType='lookup' — para chain navigation. */
  lookupListId?: string;
}

export interface SharePointListDescriptor {
  /** List GUID. */
  id:           string;
  /** Internal name (URL segment). */
  name:         string;
  /** Localized display title. */
  displayName:  string;
  description?: string;
  /** Template type — 'genericList' | 'documentLibrary' | 'tasks' | etc. */
  template?:    string;
  /** True si system/hidden. */
  hidden?:      boolean;
}

export interface SharePointSchemaData {
  /** Resource del action profile — 'item' (default) o 'list' (locator-source). */
  resource:  string;
  /** Composite site ID (`{host},{coll-guid},{site-guid}`). */
  siteId:    string;
  /**
   * List GUID — required cuando resource='item' (item ops requieren list scope).
   * Undefined cuando resource='list' (list:getMany scope = todas las del site).
   */
  listId?:   string;
  /** List metadata — populated cuando resource='item'. */
  list?:     SharePointListDescriptor;
  /** Columns ordered como devuelve API — populated cuando resource='item'. */
  columns?:  SharePointColumnDescriptor[];
}

export type SharePointSchemaSnapshot =
  ServiceSchemaSnapshot<SharePointSchemaData> & {
    service: 'sharepoint';
  };

// ──────────────────────────────────────────────────────────────────
// Microsoft SQL — Fase 16.3
// ──────────────────────────────────────────────────────────────────

export type MssqlNativeTypeDescriptor =
  // Integer family
  | 'tinyint' | 'smallint' | 'int' | 'bigint'
  // Decimal/numeric
  | 'decimal' | 'numeric' | 'money' | 'smallmoney'
  // Float
  | 'float' | 'real'
  // String — UTF-8
  | 'char' | 'varchar' | 'text'
  // String — UTF-16 (Unicode)
  | 'nchar' | 'nvarchar' | 'ntext'
  // Temporal
  | 'date' | 'time' | 'datetime' | 'datetime2' | 'datetimeoffset' | 'smalldatetime'
  // Binary
  | 'binary' | 'varbinary' | 'image'
  // Other
  | 'bit' | 'uniqueidentifier' | 'xml' | 'sql_variant';

export interface MssqlColumnDescriptor {
  /** Column name (snapshot at sign-time). */
  name:                string;
  /** 1-indexed column position. */
  ordinalPosition:     number;
  /** T-SQL data type (lowercase). May be outside the typed enum (rowversion, hierarchyid). */
  dataType:            string;
  /** Namespaced — ej. 'mssql:nvarchar'. */
  nativeType:          string;
  /** True si la column acepta NULL. */
  nullable:            boolean;
  /** Length para char/varchar/binary; -1 si MAX. */
  characterMaxLength?: number;
  /** Precision para decimal/numeric/float. */
  numericPrecision?:   number;
  /** Scale para decimal/numeric. */
  numericScale?:       number;
  /** True si es IDENTITY auto-increment. */
  isIdentity:          boolean;
  /** True si forma parte del primary key. */
  isPrimaryKey:        boolean;
}

export interface MssqlTableDescriptor {
  /** Table or view name. */
  name:      string;
  /** Schema name (ej. 'dbo'). */
  schema:    string;
  /** 'BASE TABLE' | 'VIEW'. */
  tableType: 'BASE TABLE' | 'VIEW';
}

export interface MssqlSchemaData {
  /** Resource del action profile — 'table' (insert/update) o 'query' (execute). */
  resource:        string;
  /** Database name (validated SQL identifier — see lib/services/microsoftSql/schema.ts). */
  database:        string;
  /** Schema name — required cuando resource='table'. */
  schema?:         string;
  /** Table metadata — populated cuando resource='table'. */
  table?:          MssqlTableDescriptor;
  /** Columns ordered por ordinalPosition — populated cuando resource='table'. */
  columns?:        MssqlColumnDescriptor[];
  /**
   * Primary key column names (ordered). Vacío si la tabla no tiene PK.
   * Útil para Path A identity fallback cuando no hay IDENTITY column.
   */
  primaryKey?:     string[];
  /**
   * Identity column name (max 1 per table SQL Server). Cuando presente,
   * es el target preferido para `OUTPUT inserted.<col>` Path A.
   */
  identityColumn?: string;
}

export type MssqlSchemaSnapshot =
  ServiceSchemaSnapshot<MssqlSchemaData> & {
    service: 'mssql';
  };

// ──────────────────────────────────────────────────────────────────
// MySQL — Fase 17.3
// ──────────────────────────────────────────────────────────────────

export type MysqlNativeTypeDescriptor =
  // Integer family
  | 'tinyint' | 'smallint' | 'mediumint' | 'int' | 'bigint'
  // Decimal/numeric
  | 'decimal' | 'numeric'
  // Float
  | 'float' | 'double'
  // String UTF
  | 'char' | 'varchar' | 'tinytext' | 'text' | 'mediumtext' | 'longtext'
  // Binary
  | 'binary' | 'varbinary' | 'tinyblob' | 'blob' | 'mediumblob' | 'longblob'
  // Temporal
  | 'date' | 'time' | 'datetime' | 'timestamp' | 'year'
  // Other
  | 'bit' | 'boolean' | 'enum' | 'set' | 'json'
  // Spatial (umbrella — Fase 18+ refinement per geometry subtype)
  | 'geometry';

export interface MysqlColumnDescriptor {
  /** Column name (snapshot at sign-time). */
  name:                string;
  /** 1-indexed column position. */
  ordinalPosition:     number;
  /** Lowercase data type. May be outside typed enum (futuretype). */
  dataType:            string;
  /** Namespaced — ej. 'mysql:varchar'. */
  nativeType:          string;
  /** True si la column acepta NULL. */
  nullable:            boolean;
  /** COLUMN_TYPE full declaration (ej. 'int(11) unsigned', 'decimal(10,2)'). */
  columnType:          string;
  /** True si COLUMN_TYPE contiene `unsigned` flag. */
  unsigned:            boolean;
  /** Length para char/varchar/binary. */
  characterMaxLength?: number;
  /** Precision para decimal/numeric/float/double. */
  numericPrecision?:   number;
  /** Scale para decimal/numeric. */
  numericScale?:       number;
  /** True si es AUTO_INCREMENT (EXTRA contiene 'auto_increment'). */
  isAutoIncrement:     boolean;
  /** True si forma parte del primary key. */
  isPrimaryKey:        boolean;
  /** ENUM allowed values cuando dataType='enum'. */
  enumValues?:         string[];
  /** SET allowed values cuando dataType='set'. */
  setValues?:          string[];
}

export interface MysqlTableDescriptor {
  /** Table or view name. */
  name:      string;
  /** Database (schema) containing the table. */
  database:  string;
  /** 'BASE TABLE' | 'VIEW'. */
  tableType: 'BASE TABLE' | 'VIEW';
}

export interface MysqlSchemaData {
  /** Resource del action profile — 'table' o 'query'. */
  resource:             string;
  /** Database (schema) name (validated MySQL identifier). */
  database:             string;
  /** Table metadata — populated cuando resource='table'. */
  table?:               MysqlTableDescriptor;
  /** Columns ordered por ordinalPosition — populated cuando resource='table'. */
  columns?:             MysqlColumnDescriptor[];
  /** Primary key column names (ordered, accurate para composite PK). */
  primaryKey?:          string[];
  /**
   * AUTO_INCREMENT column name. Cuando presente, es el target preferido
   * para Path A identity capture (executor surface `result.insertId`
   * post-INSERT).
   */
  autoIncrementColumn?: string;
}

export type MysqlSchemaSnapshot =
  ServiceSchemaSnapshot<MysqlSchemaData> & {
    service: 'mysql';
  };

// ──────────────────────────────────────────────────────────────────
// Oracle — Fase 18.2
// ──────────────────────────────────────────────────────────────────

export type OracleNativeTypeDescriptor =
  // Numeric (5)
  | 'number' | 'integer' | 'float' | 'binary_float' | 'binary_double'
  // String single-byte (3)
  | 'char' | 'varchar2' | 'long'
  // String UTF-16 (2)
  | 'nchar' | 'nvarchar2'
  // LOB (4)
  | 'clob' | 'nclob' | 'blob' | 'bfile'
  // Binary (2)
  | 'raw' | 'long_raw'
  // Temporal (6)
  | 'date' | 'timestamp' | 'timestamp_with_tz' | 'timestamp_with_local_tz'
  | 'interval_year_to_month' | 'interval_day_to_second'
  // Identifiers (2)
  | 'rowid' | 'urowid'
  // Other (4)
  | 'xmltype' | 'json' | 'boolean' | 'vector'
  // Spatial umbrella (1)
  | 'sdo_geometry';

export interface OracleColumnDescriptor {
  /** Column name (uppercase as Oracle stores it). */
  name:                string;
  /** 1-indexed column position (COLUMN_ID). */
  ordinalPosition:     number;
  /** Canonical Oracle data type (lowercase). May be outside typed enum (custom UDT). */
  dataType:            string;
  /** Namespaced — ej. 'oracle:varchar2'. */
  nativeType:          string;
  /**
   * Raw DATA_TYPE from ALL_TAB_COLUMNS (uppercase, includes precision
   * suffix when present, ej. 'TIMESTAMP(6) WITH TIME ZONE').
   */
  rawDataType:         string;
  /** True si la column acepta NULL. */
  nullable:            boolean;
  /** Length para char/varchar2/raw (DATA_LENGTH bytes). */
  characterMaxLength?: number;
  /** Precision para number/float/binary_*. */
  numericPrecision?:   number;
  /** Scale para number. */
  numericScale?:       number;
  /** True si IDENTITY_COLUMN='YES' (Oracle 12c+ GENERATED AS IDENTITY). */
  isIdentity:          boolean;
  /** True si forma parte del primary key. */
  isPrimaryKey:        boolean;
}

export interface OracleTableDescriptor {
  /** Table or view name (uppercase). */
  name:      string;
  /** Owner (uppercase) — Oracle "schema" = owner concept. */
  schema:    string;
  /** 'TABLE' | 'VIEW'. */
  tableType: 'TABLE' | 'VIEW';
  /** Estimated row count from ALL_TABLES.NUM_ROWS. Undefined para VIEWs. */
  estimatedRows?: number;
}

export interface OracleSchemaData {
  /** Resource del action profile — 'table' (insert/update/select) o 'query' (execute). */
  resource:        string;
  /** Schema (= owner) name (validated Oracle identifier). */
  schema:          string;
  /** Table metadata — populated cuando resource='table'. */
  table?:          OracleTableDescriptor;
  /** Columns ordered por ordinalPosition — populated cuando resource='table'. */
  columns?:        OracleColumnDescriptor[];
  /** Primary key column names (ordered, accurate para composite PK). */
  primaryKey?:     string[];
  /**
   * Identity column name (max 1 per table en 12c+ GENERATED AS IDENTITY).
   * Cuando presente, es el target preferido para Path A
   * `RETURNING "<col>" INTO :__externalId__` en assembleInsert.
   */
  identityColumn?: string;
}

export type OracleSchemaSnapshot =
  ServiceSchemaSnapshot<OracleSchemaData> & {
    service: 'oracle';
  };

// ──────────────────────────────────────────────────────────────────
// PostgreSQL — Fase 19.2
// ──────────────────────────────────────────────────────────────────

export type PostgresNativeTypeDescriptor =
  // Numeric (11)
  | 'smallint' | 'integer' | 'bigint'
  | 'decimal' | 'numeric'
  | 'real' | 'double_precision'
  | 'smallserial' | 'serial' | 'bigserial'
  | 'money'
  // Char/Text (3)
  | 'char' | 'varchar' | 'text'
  // Binary (1)
  | 'bytea'
  // Datetime (6)
  | 'date' | 'time' | 'timetz'
  | 'timestamp' | 'timestamptz' | 'interval'
  // Boolean (1)
  | 'boolean'
  // Network (4)
  | 'inet' | 'cidr' | 'macaddr' | 'macaddr8'
  // UUID (1)
  | 'uuid'
  // JSON (2)
  | 'json' | 'jsonb'
  // XML (1)
  | 'xml'
  // Bit (2)
  | 'bit' | 'varbit'
  // Range / multirange (umbrella)
  | 'range' | 'multirange'
  // Text search (2)
  | 'tsvector' | 'tsquery'
  // Geometric umbrella
  | 'geometric'
  // Array umbrella
  | 'array'
  // ENUM (CREATE TYPE)
  | 'enum'
  // Composite (CREATE TYPE AS)
  | 'composite'
  // Spatial PostGIS extension
  | 'geometry'
  // Vector pgvector extension
  | 'vector';

export interface PostgresColumnDescriptor {
  /** Column name (case-preserved). */
  name:                string;
  /** 1-indexed column position. */
  ordinalPosition:     number;
  /** Canonical Postgres data type (lowercase). May be outside typed enum (custom UDT). */
  dataType:            string;
  /** Namespaced — ej. 'postgres:varchar'. */
  nativeType:          string;
  /**
   * Raw `data_type` from INFORMATION_SCHEMA (standard SQL name).
   * Examples: 'character varying', 'integer', 'ARRAY', 'USER-DEFINED'.
   */
  rawDataType:         string;
  /**
   * Raw `udt_name` from INFORMATION_SCHEMA (Postgres-specific underlying
   * type, ej. 'varchar', 'int4', '_int4' for int[], 'mood' for ENUM).
   */
  udtName:             string;
  /** True si la column acepta NULL. */
  nullable:            boolean;
  /** Length para char/varchar/bytea. */
  characterMaxLength?: number;
  /** Precision para numeric/decimal. */
  numericPrecision?:   number;
  /** Scale para numeric/decimal. */
  numericScale?:       number;
  /** True si is_identity = 'YES' (Postgres 10+ GENERATED AS IDENTITY) o SERIAL legacy. */
  isIdentity:          boolean;
  /** True si SERIAL/BIGSERIAL legacy (column_default LIKE 'nextval(%'). */
  isSerial:            boolean;
  /** True si forma parte del primary key. */
  isPrimaryKey:        boolean;
  /**
   * ARRAY element type (udt_name sin prefix `_`) cuando dataType='array'.
   * Ej. para `text[]` udt_name es '_text', element type es 'text'.
   */
  arrayElementType?:   string;
  /** ENUM allowed values cuando dataType='enum'. */
  enumValues?:         string[];
}

export interface PostgresTableDescriptor {
  /** Table or view name (case-preserved). */
  name:      string;
  /** Schema (namespace). */
  schema:    string;
  /** Database (catalog) — 3-level chain. */
  database:  string;
  /** 'BASE TABLE' | 'VIEW' | 'MATERIALIZED VIEW'. */
  tableType: 'BASE TABLE' | 'VIEW' | 'MATERIALIZED VIEW';
  /** Estimated row count from pg_class.reltuples (statistics-based). */
  estimatedRows?: number;
}

export interface PostgresSchemaData {
  /** Resource del action profile — 'table' o 'query'. */
  resource:        string;
  /** Database (catalog) name (validated Postgres identifier). */
  database:        string;
  /** Schema (namespace) — required cuando resource='table'. */
  schema?:         string;
  /** Table metadata — populated cuando resource='table'. */
  table?:          PostgresTableDescriptor;
  /** Columns ordered por ordinalPosition — populated cuando resource='table'. */
  columns?:        PostgresColumnDescriptor[];
  /** Primary key column names (ordered, accurate para composite PK). */
  primaryKey?:     string[];
  /**
   * Identity column name (max 1 per table en idiomatic schemas — IDENTITY
   * o SERIAL). Cuando presente, es el target preferido para Path A
   * `RETURNING "<col>"` clause en assembleInsert (Fase 19.2).
   */
  identityColumn?: string;
}

export type PostgresSchemaSnapshot =
  ServiceSchemaSnapshot<PostgresSchemaData> & {
    service: 'postgres';
  };

// ──────────────────────────────────────────────────────────────────
// QuickBooks Online — Fase 20.2
// ──────────────────────────────────────────────────────────────────
//
// QBO REST + QBQL — schema FIXED por API version (no INFORMATION_SCHEMA
// dinámico). Catálogo estático mantenido en lib/services/quickbooks/
// schema.ts, proyectado aquí como descriptors handshake-compatible.
//
// 25 native types canónicos, 9 entities, 1 report (Fase 20.2 scope).

export type QuickBooksNativeTypeDescriptor =
  // System (5)
  | 'IDType' | 'SyncToken' | 'MetaData' | 'CustomField' | 'Domain'
  // Primitive (8)
  | 'String' | 'MaxLengthString' | 'Numeric' | 'PositiveNumeric'
  | 'Boolean' | 'Date' | 'DateTime' | 'URI'
  // Reference / lookup (1)
  | 'ReferenceType'
  // Composite contact (3)
  | 'EmailAddress' | 'PhoneNumber' | 'PhysicalAddress'
  // Memo wrapper (1)
  | 'MemoRef'
  // Line detail (5)
  | 'Line' | 'AccountBasedExpenseLineDetail' | 'ItemBasedExpenseLineDetail'
  | 'SalesItemLineDetail' | 'LinkedTxn'
  // Tax (1)
  | 'TxnTaxDetail'
  // Enum (1)
  | 'Enum';

export interface QuickBooksFieldDescriptor {
  /** Field name as expected by QBO API (case-preserved). */
  name:             string;
  /** Display label. */
  label:            string;
  /** Namespaced — ej. 'quickbooks:String'. */
  nativeType:       string;
  /** Raw QuickBooksNativeTypeDescriptor value. */
  type:             QuickBooksNativeTypeDescriptor;
  /** True si required en POST (create). */
  required?:        boolean;
  /** True si server-managed (Id, SyncToken, MetaData, computed totals). */
  systemManaged?:   boolean;
  /** True si computed/calculated server-side (read-only en outbound). */
  computed?:        boolean;
  /** Max length para String types. */
  maxLength?:       number;
  /** ENUM allowed values cuando type='Enum'. */
  enumValues?:      string[];
  /**
   * Reference target entity / system table cuando type='ReferenceType'.
   * String singular o array (multi-target ej. EntityRef en Purchase).
   */
  referenceTarget?: string | string[];
  /** True si array (multivalue) — Line, LinkedTxn. */
  array?:           boolean;
  /** Description / help text. */
  description?:     string;
}

export interface QuickBooksEntityDescriptor {
  /** Entity name — ej. 'Customer', 'Invoice'. */
  name:           string;
  /** URL segment (lowercase singular). */
  pathSegment:    string;
  /** Display label. */
  label:          string;
  /** Brief description. */
  description:    string;
  /** True si supports POST entity. */
  supportsCreate: boolean;
  /** True si supports POST + sparse=true. */
  supportsUpdate: boolean;
  /** True si supports DELETE. */
  supportsDelete: boolean;
  /** True si supports send (email PDF). */
  supportsSend:   boolean;
  /** True si supports void (soft delete). */
  supportsVoid:   boolean;
}

export interface QuickBooksSchemaData {
  /** Resource del action profile — typically entity name (Bill, Customer, ...). */
  resource:       string;
  /** Realm ID (company / tenant). */
  realmId:        string;
  /** Environment — production o sandbox. */
  environment:    'production' | 'sandbox';
  /** Entity descriptor — populated cuando resource es entity name. */
  entity?:        QuickBooksEntityDescriptor;
  /** Fields ordered (system fields first, then user-facing). */
  fields?:        QuickBooksFieldDescriptor[];
  /** Identity field — siempre 'Id' en QBO. */
  identityField?: string;
  /** SyncToken field — siempre 'SyncToken' en QBO. */
  syncTokenField?: string;
  /** Required fields para create (subset of fields[].name). */
  requiredFields?: string[];
}

export type QuickBooksSchemaSnapshot =
  ServiceSchemaSnapshot<QuickBooksSchemaData> & {
    service: 'quickbooks';
  };

// ──────────────────────────────────────────────────────────────────
// Stripe — Fase 21.2
// ──────────────────────────────────────────────────────────────────
//
// Stripe REST API v1 — schema FIXED por API version (no INFORMATION_SCHEMA
// dinámico). Catálogo estático mantenido en lib/services/stripe/schema.ts,
// proyectado aquí como descriptors handshake-compatible.
//
// 25 native types canónicos, 5 entities core (Customer, Charge, Coupon,
// MeterEvent, Token). PaymentIntent/Subscription/Invoice/Refund fuera de
// scope MVP — futuras phases.

export type StripeNativeTypeDescriptor =
  // System (4) — server-managed, read-only outbound
  | 'ID' | 'Object' | 'Created' | 'Livemode'
  // Primitive (8)
  | 'String' | 'MaxLengthString' | 'Numeric' | 'PositiveNumeric'
  | 'Boolean' | 'Email' | 'URL' | 'Enum'
  // Money (1) — composito {amount: cents, currency}
  | 'Money'
  // Time (1)
  | 'Timestamp'
  // Reference (1)
  | 'StripeIdRef'
  // Composite (4) — JSON sub-objects con dot-notation form encoding
  | 'Address' | 'BillingDetails' | 'ShippingDetails' | 'MetadataDict'
  // Array (2)
  | 'StringList' | 'IDList'
  // Special (3)
  | 'Source' | 'PaymentMethod' | 'CouponDuration';

export interface StripeFieldDescriptor {
  /** Field name as expected by Stripe API (snake_case canonical). */
  name:             string;
  /** Display label. */
  label:            string;
  /** Namespaced — ej. 'stripe:String'. */
  nativeType:       string;
  /** Raw StripeNativeTypeDescriptor value. */
  type:             StripeNativeTypeDescriptor;
  /** True si required en POST (create). */
  required?:        boolean;
  /** True si server-managed (id, object, created, livemode). */
  systemManaged?:   boolean;
  /** True si computed/calculated server-side (read-only en outbound). */
  computed?:        boolean;
  /** Max length para String types. */
  maxLength?:       number;
  /** ENUM allowed values cuando type='Enum' o 'CouponDuration'. */
  enumValues?:      string[];
  /**
   * Reference target entity / system table cuando type='StripeIdRef'.
   * String singular o array (multi-target ej. customer field can be
   * Customer | Account in some contexts).
   */
  referenceTarget?: string | string[];
  /** True si array (multivalue) — StringList, IDList. */
  array?:           boolean;
  /** Description / help text. */
  description?:     string;
}

export interface StripeEntityDescriptor {
  /** Entity name — TitleCase (Customer, Charge, ...). */
  name:           string;
  /** URL segment (lowercase plural — `customers`, `charges`, ...). */
  pathSegment:    string;
  /** ID prefix (`cus_*`, `ch_*`, `tok_*`, `mtr_*`, '' for Coupon). */
  idPrefix:       string;
  /** Display label. */
  label:          string;
  /** Brief description. */
  description:    string;
  /** True si supports POST entity. */
  supportsCreate: boolean;
  /** True si supports POST entity/{id}. */
  supportsUpdate: boolean;
  /** True si supports DELETE. */
  supportsDelete: boolean;
  /** True si supports GET entity?... pagination. */
  supportsList:   boolean;
}

export interface StripeSchemaData {
  /** Resource del action profile — entity name TitleCase. */
  resource:       string;
  /** Environment — live o test (inferido from secret key prefix). */
  environment:    'live' | 'test';
  /** API version pinned (Stripe-Version header, default '2024-04-10'). */
  apiVersion:     string;
  /**
   * Connect Stripe-Account ID (opcional). Si presente, requests llevan
   * `Stripe-Account: acct_*` header (Connect platform mode).
   */
  stripeAccountId?: string;
  /** Entity descriptor — populated cuando resource es entity name. */
  entity?:        StripeEntityDescriptor;
  /** Fields ordered (system fields first, then user-facing). */
  fields?:        StripeFieldDescriptor[];
  /** Identity field — siempre 'id' en Stripe (Customer, Charge, etc.). */
  identityField?: string;
  /** Required fields para create (subset of fields[].name). */
  requiredFields?: string[];
}

export type StripeSchemaSnapshot =
  ServiceSchemaSnapshot<StripeSchemaData> & {
    service: 'stripe';
  };

// ──────────────────────────────────────────────────────────────────
// Supabase — Fase 22.2
// ──────────────────────────────────────────────────────────────────
// Supabase = PostgREST + PostgreSQL. Descriptor types reusan
// arquitectura PostgreSQL pero el transport es HTTP REST (no `pg`
// driver), schema discovery usa OpenAPI 2.0 spec, y el data plane
// es REST DSL (`?col=eq.x`). Locator chain 2-level (schema → table)
// vs Postgres 3-level — Supabase project ya define la database.

/**
 * Supabase native type set. Subset de Postgres types alcanzable vía
 * PostgREST OpenAPI `format` field. Namespaced 'supabase:<type>' en
 * descriptor.nativeType.
 */
export type SupabaseDataType =
  // Numeric (8)
  | 'smallint' | 'integer' | 'bigint'
  | 'decimal' | 'numeric'
  | 'real' | 'double_precision'
  | 'money'
  // Char/Text (3)
  | 'char' | 'varchar' | 'text'
  // Binary (1)
  | 'bytea'
  // Datetime (6)
  | 'date' | 'time' | 'timetz' | 'timestamp' | 'timestamptz' | 'interval'
  // Boolean (1)
  | 'boolean'
  // Network (3)
  | 'inet' | 'cidr' | 'macaddr'
  // UUID (1)
  | 'uuid'
  // JSON (2)
  | 'json' | 'jsonb'
  // Array umbrella
  | 'array'
  // ENUM
  | 'enum'
  // pgvector extension
  | 'vector'
  // Catch-all
  | 'unknown';

export interface SupabaseColumnDescriptor {
  /** Column name (case-preserved). */
  name:                string;
  /** 1-indexed column position from OpenAPI properties order. */
  ordinalPosition:     number;
  /** Canonical Supabase data type (lowercase). May fallback to 'unknown' for custom types. */
  dataType:            string;
  /** Namespaced — ej. 'supabase:varchar'. */
  nativeType:          string;
  /** Raw `format` from OpenAPI (PG type name canonical, ej. 'character varying'). */
  rawFormat:           string;
  /** Raw `type` from OpenAPI (Swagger 2.0 standard: integer/string/number/boolean/array/object). */
  rawType:             string;
  /** True si la column acepta NULL (derived from `required` array). */
  nullable:            boolean;
  /** Length para char/varchar (OpenAPI `maxLength`). */
  characterMaxLength?: number;
  /** True si column es identity / serial — target Path A para inserts (Prefer: return=representation). */
  isIdentity:          boolean;
  /** True si forma parte del primary key (parsed `<pk/>` marker). */
  isPrimaryKey:        boolean;
  /** True si forma parte de un foreign key (parsed `<fk .../>` marker). */
  isForeignKey:        boolean;
  /** Foreign key reference target cuando isForeignKey. */
  foreignKeyRef?:      { schema?: string; table: string; column: string };
  /** ENUM allowed values cuando dataType='enum' o columna con CHECK constraint. */
  enumValues?:         string[];
  /** ARRAY element format cuando dataType='array'. */
  arrayElementType?:   string;
}

export interface SupabaseTableDescriptor {
  /** Table or view name (case-preserved). */
  name:        string;
  /** Schema (namespace). */
  schema:      string;
  /**
   * 'BASE TABLE' | 'VIEW'. PostgREST no distingue de manera fiable —
   * heuristic: paths con POST/PATCH/DELETE → BASE TABLE; solo GET → VIEW.
   */
  tableType:   'BASE TABLE' | 'VIEW';
  /** User-facing description from OpenAPI definition. */
  description?: string;
}

export interface SupabaseSchemaData {
  /** Resource del action profile — siempre 'row' en Fase 22. */
  resource:        string;
  /** Schema (namespace) — required cuando resource='row'. Default 'public'. */
  schema:          string;
  /** Table metadata. */
  table?:          SupabaseTableDescriptor;
  /** Columns ordered por ordinalPosition. */
  columns?:        SupabaseColumnDescriptor[];
  /** Primary key column names (ordered, accurate para composite PK). */
  primaryKey?:     string[];
  /**
   * Identity column name. Cuando presente, post-INSERT con `Prefer:
   * return=representation` el adapter extrae `response[0][<identityColumn>]`
   * para externalId Path A.
   */
  identityColumn?: string;
  /** Validated host portion (matches creds.host). */
  host?:           string;
  /** PostgREST/Postgres version best-effort from OpenAPI info.version. */
  postgresVersion?: string;
}

export type SupabaseSchemaSnapshot =
  ServiceSchemaSnapshot<SupabaseSchemaData> & {
    service: 'supabase';
  };

// ──────────────────────────────────────────────────────────────────
// Telegram — Fase 23.2
// ──────────────────────────────────────────────────────────────────
// Telegram = primer service del paradigm "Messaging/Notification" (vs
// SQL/REST tabular/entity catalog/NoSQL). Catálogo estático cerrado por
// Bot API version. 5 handshake ops + 21 governed legacy. Identity capture
// Path A vía `response.result.message_id` de sends (reciprocal). Trigger
// adapter ya existe — formalizado como handshake inbound batch desde día 1.

/**
 * Telegram native type set. Subset alcanzable por las 5 handshake ops.
 * Namespaced 'telegram:<TypeName>' en descriptor.nativeType.
 */
export type TelegramNativeType =
  // System (3)
  | 'Method' | 'BotId' | 'Limit'
  // Identifier (4)
  | 'ChatId' | 'MessageId' | 'UserId' | 'ThreadId'
  // Content (4)
  | 'Text' | 'Caption' | 'ParseMode' | 'Bool'
  // File (3)
  | 'FileRef' | 'FileId' | 'FileUrl'
  // Geo (2)
  | 'Latitude' | 'Longitude'
  // Composite (3)
  | 'InlineKeyboard' | 'ReplyKeyboard' | 'AdditionalFields'
  // Reference (3)
  | 'CallbackId' | 'InlineQueryId' | 'MediaType';

export type TelegramOperationName =
  | 'message:sendMessage'
  | 'message:sendMedia'
  | 'message:editMessageText'
  | 'chat:get'
  | 'trigger:webhook';

export type TelegramParseMode = 'MarkdownV2' | 'HTML' | 'Markdown';

export type TelegramMediaType =
  | 'photo' | 'document' | 'audio' | 'video' | 'animation' | 'sticker';

export interface TelegramFieldDescriptor {
  /** Field key as exposed in API request body (snake_case from Bot API). */
  name:           string;
  /** Telegram native type (resolves to canonical via adapter). */
  nativeType:     string;
  /** Canonical Telegram type (may fallback to 'unknown' for novel types). */
  dataType:       string;
  /** True if required for the operation. */
  required:       boolean;
  /** Markup-escapable (Text/Caption only). Triggers auto-escape in adapter. */
  markupEscaped:  boolean;
  /** Allowed values for Enum-like types (ParseMode, MediaType, ChatType). */
  enumValues?:    string[];
  /** Max length when applicable (Caption=1024, Text=4096). */
  maxLength?:     number;
  /** User-facing description (shown in UI). */
  description?:   string;
}

export interface TelegramOperationDescriptor {
  /** Op name (resource:operation). */
  name:                string;
  /** Bot API method invoked (sendMessage, editMessageText, etc.). For
   *  collapsed sendMedia: dynamic dispatch via mediaType — see `mediaTypeMethods`. */
  apiMethod:           string;
  /** Resource (message/chat/trigger). */
  resource:            string;
  /** Operation (sendMessage/sendMedia/editMessageText/get/webhook). */
  operation:           string;
  /** Identity capture mechanism. */
  identityCapture:     string;
  /** Whether the response carries data the adapter parses for OT enrichment. */
  hasInbound:          boolean;
  /** Whether the request takes outbound bindings. */
  hasOutbound:         boolean;
  /** For collapsed sendMedia — map mediaType → API method. */
  mediaTypeMethods?:   Record<string, string>;
}

export interface TelegramSchemaData {
  /** Resource del action profile (message/chat/trigger). */
  resource:        string;
  /** Operation name (sendMessage/sendMedia/editMessageText/get/webhook). */
  operation:       string;
  /** Operation descriptor with apiMethod + identity capture metadata. */
  opDescriptor?:   TelegramOperationDescriptor;
  /** Field descriptors ordered by typical UI display priority. */
  fields?:         TelegramFieldDescriptor[];
  /** Required field names (subset of fields[].name). */
  requiredFields?: string[];
  /** Bot info from getMe preflight (id/username/first_name). */
  botInfo?: {
    id:       number;
    username: string;
    first_name: string;
  };
}

export type TelegramSchemaSnapshot =
  ServiceSchemaSnapshot<TelegramSchemaData> & {
    service: 'telegram';
  };

// ──────────────────────────────────────────────────────────────────
// WhatsApp Business Cloud (Fase 28.1+)
// ──────────────────────────────────────────────────────────────────

export type WhatsAppMessageType   = 'text' | 'location' | 'contacts';
export type WhatsAppMediaType     = 'image' | 'audio' | 'video' | 'document';
export type WhatsAppMediaSourceMode = 'link' | 'id';
export type WhatsAppInteractiveType = 'button' | 'list';

export interface WhatsAppFieldDescriptor {
  /** Field key as exposed in API request body (snake_case from Cloud API or
   *  handshake-shape camelCase per `useExactFieldNames` flag). */
  name:           string;
  /** WhatsApp native type (whatsapp:XxxYyy). */
  nativeType:     string;
  /** Canonical resolution (may fallback to 'unknown' for novel types). */
  dataType:       string;
  /** True if required for the operation. */
  required:       boolean;
  /** Allowed values for Enum-like types (MessageType, MediaType, MediaSource,
   *  InteractiveType). */
  enumValues?:    string[];
  /** Max length when applicable (text=4096, caption=1024, template=512,
   *  header/footer=60, list-button=20). */
  maxLength?:     number;
  /** User-facing description (shown in UI). */
  description?:   string;
}

export interface WhatsAppOperationDescriptor {
  /** Op name (resource:operation). */
  name:                string;
  /** Cloud API endpoint path template — `{phoneNumberId}` substituted at
   *  request time. */
  endpointPath:        string;
  /** HTTP method. */
  httpMethod:          string;
  /** Resource (message/media/trigger). */
  resource:            string;
  /** Operation (send/sendMedia/sendTemplate/sendInteractive/get/webhook). */
  operation:           string;
  /** Identity capture mechanism (response.messages[0].id / composite.update / none). */
  identityCapture:     string;
  /** Whether the response carries data the adapter parses for OT enrichment. */
  hasInbound:          boolean;
  /** Whether the request takes outbound bindings. */
  hasOutbound:         boolean;
  /** For collapsed sendMedia — map mediaType → body field key (image/audio/video/document). */
  mediaTypeBodyKey?:   Record<string, string>;
}

export interface WhatsAppSchemaData {
  /** Resource del action profile (message/media/trigger). */
  resource:        string;
  /** Operation name (send/sendMedia/sendTemplate/sendInteractive/get/webhook). */
  operation:       string;
  /** Operation descriptor with endpoint + identity capture metadata. */
  opDescriptor?:   WhatsAppOperationDescriptor;
  /** Field descriptors ordered by typical UI display priority. */
  fields?:         WhatsAppFieldDescriptor[];
  /** Required field names (subset of fields[].name). */
  requiredFields?: string[];
  /** WABA info from getWABA preflight (post-spoof-detection echo). */
  wabaInfo?: {
    id:                          string;
    name:                        string;
    timezone_id?:                string;
    message_template_namespace?: string;
  };
}

export type WhatsAppSchemaSnapshot =
  ServiceSchemaSnapshot<WhatsAppSchemaData> & {
    service: 'whatsapp';
  };

// ──────────────────────────────────────────────────────────────────
// WooCommerce (Fase 29.1+)
// ──────────────────────────────────────────────────────────────────

export interface WooCommerceFieldDescriptor {
  /** Field key as exposed in API request body (snake_case from WC API). */
  name:           string;
  /** WC native type (whatsapp-style namespaced `woocommerce:<TypeName>`). */
  nativeType:     string;
  /** Canonical WC type (may fallback to 'unknown' for novel types). */
  dataType:       string;
  /** True if required for the operation. */
  required:       boolean;
  /** Allowed values for Enum-like types (CustomerRole/ProductStatus/OrderStatus). */
  enumValues?:    string[];
  /** Max length when applicable (text 200/email 320/sku 100/etc.). */
  maxLength?:     number;
  /** User-facing description (shown in UI). */
  description?:   string;
}

export interface WooCommerceOperationDescriptor {
  /** Op name (resource:operation). */
  name:                string;
  /** WC REST endpoint path template (`/customers`, `/customers/{id}`). */
  endpointPath:        string;
  /** HTTP method. */
  httpMethod:          string;
  /** Resource (customer/product/order/trigger). */
  resource:            string;
  /** Operation (create/update/get/getAll/webhook). */
  operation:           string;
  /** Identity capture mechanism (`response.id` numeric → externalId String). */
  identityCapture:     string;
  /** Whether the response carries data the adapter parses for OT enrichment. */
  hasInbound:          boolean;
  /** Whether the request takes outbound bindings. */
  hasOutbound:         boolean;
}

export interface WooCommerceSchemaData {
  /** Resource del action profile (customer/product/order/trigger). */
  resource:        string;
  /** Operation name (create/update/get/getAll/webhook). */
  operation:       string;
  /** Operation descriptor with endpoint + identity capture metadata. */
  opDescriptor?:   WooCommerceOperationDescriptor;
  /** Field descriptors ordered by typical UI display priority. */
  fields?:         WooCommerceFieldDescriptor[];
  /** Required field names (subset of fields[].name). */
  requiredFields?: string[];
  /** Store info from getStoreInfo preflight (post-spoof-detection echo). */
  storeInfo?: {
    version:     string;
    wp_version:  string;
    home_url:    string;
    php_version?: string;
  };
}

export type WooCommerceSchemaSnapshot =
  ServiceSchemaSnapshot<WooCommerceSchemaData> & {
    service: 'woocommerce';
  };

// ──────────────────────────────────────────────────────────────────
// Handshake — el documento completo (post-sign, persisted)
// ──────────────────────────────────────────────────────────────────

export interface Handshake {
  // Header / lineage
  id: string;
  actionTypeId: string;
  actionTypeVersionId: string;
  workspaceId: string;
  objectTypeId: string;

  // Contract envelope
  contract: HandshakeContract;
  service: string;
  resource: string;
  operation: string;

  // Body
  identity: Identity;
  outbound: OutboundBinding[];
  inbound: InboundBinding[];
  policies: HandshakePolicies;
  serviceSchemaSnapshot: ServiceSchemaSnapshot;

  // Integrity + audit
  handshakeHash: string; // SHA-256 hex (64 chars)
  signedAt: string;      // ISO
  signedBy: string;      // Clerk user id
}

// ──────────────────────────────────────────────────────────────────
// HandshakeDraft — pre-sign, en memoria (canvas state)
// ──────────────────────────────────────────────────────────────────
// Un draft no tiene id asignado, ni hash computado, ni audit fields.
// Nunca se persiste en BD: vive en canvas state hasta que el usuario
// firma. La firma genera la fila en `handshakes` + sus hijas.
export type HandshakeDraft = Omit<
  Handshake,
  | 'id'
  | 'actionTypeVersionId'
  | 'handshakeHash'
  | 'signedAt'
  | 'signedBy'
>;

// ──────────────────────────────────────────────────────────────────
// Validation result helpers (UI block-on-sign + runtime checks)
// ──────────────────────────────────────────────────────────────────

export type HandshakeValidationSeverity = 'error' | 'warning';

export interface HandshakeValidationIssue {
  severity: HandshakeValidationSeverity;
  /** Path a la zona del handshake (ej. 'identity', 'outbound[2].source'). */
  path: string;
  /** Código machine-readable. */
  code: HandshakeValidationCode;
  /** Mensaje human-readable (en inglés, i18n posterior). */
  message: string;
}

export type HandshakeValidationCode =
  | 'missing_identity'
  | 'invalid_identity'
  | 'missing_outbound_for_merge_key'
  | 'unknown_ot_property'
  | 'unknown_service_field'
  | 'type_mismatch'
  | 'missing_required_outbound'
  | 'duplicate_binding'
  | 'invalid_binding_source'
  | 'invalid_normalization'
  | 'schema_drift';
