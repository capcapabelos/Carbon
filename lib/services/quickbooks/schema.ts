// ═══════════════════════════════════════════════════════════════════
// lib/services/quickbooks/schema.ts — Fase 20.1
//
// Schema introspection layer para QuickBooks Online (QBO REST API + QBQL).
// Cinco capabilities expuestas:
//
//   · listEntities()
//       Catálogo estático de las 9 entidades QBO soportadas (Bill,
//       Customer, Employee, Estimate, Invoice, Item, Payment, Purchase,
//       Vendor). Sin HTTP — los entity schemas QBO son fijos por API
//       version, no per-tenant (vs HubSpot que tiene custom properties).
//
//   · getEntitySchema(entity)
//       Devuelve fields tipados con QBO native types resueltos + required
//       fields + identity field (`Id`) + sync token field (`SyncToken`).
//       Catálogo hardcoded basado en QBO Accounting API v3.
//
//   · listReports()
//       Catálogo estático de reports expuestos (sólo TransactionList por
//       scope inicial — paridad executor Fase 20.0).
//
//   · getReportSchema(reportName)
//       Filters tipados del report (date_macro, customer, vendor, etc.).
//
//   · getCompanyInfo(creds)
//       PREFLIGHT real — HTTP `GET /companyinfo/{realmId}`. Devuelve
//       legalName / country / currency / fiscal year / etc. Único capability
//       async — dual purpose: validar credentials + fetch tenant metadata.
//
// Schema = Catálogo estático (vs SQL INFORMATION_SCHEMA o HubSpot dynamic)
// ────────────────────────────────────────────────────────────────────
// QBO entities tienen schema FIXED por API version. NO hay endpoint de
// discovery (vs HubSpot `GET /crm/v3/properties/{plural}`). El catálogo
// se mantiene aquí inline desde Intuit Developer docs (Accounting API v3).
// Custom fields (max 3 por entity, definidos en QBO UI) son
// scope Fase 20+ — current implementation cubre standard fields only.
//
// Native types (QBO type system)
// ────────────────────────────────────────────────────────────────────
// QBO usa un type system declarativo distinto a SQL. ~30 tipos:
//   System (5):       IDType, SyncToken, MetaData, CustomField, Domain
//   Primitive (8):    String, MaxLengthString, Numeric, PositiveNumeric,
//                     Boolean, Date, DateTime, URI
//   Reference (1):    ReferenceType (objeto {value, name?} apuntando a
//                     otra entidad)
//   Composite (4):    EmailAddress, PhoneNumber, PhysicalAddress, MemoRef
//   Line detail (5):  Line, AccountBasedExpenseLineDetail,
//                     ItemBasedExpenseLineDetail, SalesItemLineDetail,
//                     LinkedTxn
//   Tax (1):          TxnTaxDetail
//   Enum (1):         Enum (con allowedValues)
//
// Auth (paridad executor)
// ────────────────────────────────────────────────────────────────────
//   · `creds.accessToken` (OAuth2 Bearer; Intuit App Center grant)
//     fallback: `creds.token`
//   · `creds.realmId` (company ID — ÚNICO per OAuth grant)
//     fallback: `creds.companyId`
//   · `creds.environment` ('production' | 'sandbox')
//
// Idempotency & multi-tenant safety
// ────────────────────────────────────────────────────────────────────
// QBO endpoints are scoped al `/v3/company/{realmId}/...` path. NO hay
// risk de cross-tenant query (cada bearer token está bound al realmId).
// `Idempotency-Key` header support QBO acepta para POST/PUT — handled en
// adapter Fase 20.2 (no aquí).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const QB = 'quickbooks:';
const QBO_PRODUCTION_BASE = 'https://quickbooks.api.intuit.com';
const QBO_SANDBOX_BASE    = 'https://sandbox-quickbooks.api.intuit.com';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export type QuickBooksEntityName =
  | 'Bill' | 'Customer' | 'Employee' | 'Estimate' | 'Invoice'
  | 'Item' | 'Payment' | 'Purchase' | 'Vendor';

export type QuickBooksReportName = 'TransactionList';

/** Reference targets — QBO entities + system tables que pueden referenciarse. */
export type QuickBooksReferenceTarget =
  | QuickBooksEntityName
  | 'Account' | 'PaymentMethod' | 'Term' | 'TaxCode' | 'Class'
  | 'Department' | 'Currency' | 'ShipMethod';

export type QuickBooksNativeType =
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

export interface QuickBooksFieldInfo {
  /** Field name as expected by QBO API (case-preserved). */
  name:             string;
  /** Display label for UI. */
  label:            string;
  /** Namespaced — ej. 'quickbooks:String'. */
  nativeType:       string;
  /** Raw native type. */
  type:             QuickBooksNativeType;
  /** True si required en POST (create). */
  required?:        boolean;
  /** True si server-managed (Id, SyncToken, MetaData, computed totals). */
  systemManaged?:   boolean;
  /** True si computed/calculated server-side (read-only en outbound). */
  computed?:        boolean;
  /** Max length para String types. */
  maxLength?:       number;
  /** ENUM allowed values cuando type='Enum'. */
  enumValues?:      readonly string[];
  /** Reference target entity / system table cuando type='ReferenceType'. */
  referenceTarget?: QuickBooksReferenceTarget | readonly QuickBooksReferenceTarget[];
  /** True si array (multivalue) — typical para Line, LinkedTxn. */
  array?:           boolean;
  /** Description / help text. */
  description?:     string;
}

export interface QuickBooksEntityInfo {
  /** Entity name (matches QBO API resource path proper case). */
  name:           QuickBooksEntityName;
  /** URL segment (lowercase singular — paridad qbFetch path). */
  pathSegment:    string;
  /** Display label. */
  label:          string;
  /** Brief description. */
  description:    string;
  /** True si supports create (POST entity). */
  supportsCreate: boolean;
  /** True si supports update (POST + sparse=true). */
  supportsUpdate: boolean;
  /** True si supports delete. */
  supportsDelete: boolean;
  /** True si supports send (email PDF). */
  supportsSend:   boolean;
  /** True si supports void (soft delete). */
  supportsVoid:   boolean;
}

export interface QuickBooksEntitySchema {
  entity:         QuickBooksEntityInfo;
  fields:         QuickBooksFieldInfo[];
  /** Identity field — siempre 'Id' en QBO. */
  identityField:  string;
  /** SyncToken field — siempre 'SyncToken' en QBO. */
  syncTokenField: string;
  /** Required fields para create (subset of fields[].name). */
  requiredFields: string[];
}

export interface QuickBooksReportInfo {
  name:        QuickBooksReportName;
  /** URL segment under `/reports/` (proper case). */
  pathSegment: string;
  label:       string;
  description: string;
}

export interface QuickBooksReportSchema {
  report:  QuickBooksReportInfo;
  filters: QuickBooksFieldInfo[];
}

export interface QuickBooksCompanyInfo {
  /** Company / organization legal name. */
  legalName:             string;
  /** Display / public-facing name (may equal legalName). */
  companyName?:          string;
  /** Country (ISO Alpha-2 in some tenants, free text in others). */
  country?:              string;
  /** Default currency (ISO 4217 — USD, EUR, etc.). */
  currency?:             string;
  /** Realm ID echoed from creds. */
  realmId:               string;
  /** Environment echoed from creds. */
  environment:           'production' | 'sandbox';
  /** ISO timestamp company created. */
  createdAt?:            string;
  /** Fiscal year start month (January, February, ...). */
  fiscalYearStartMonth?: string;
  /** Supported languages. */
  supportedLanguages?:   string;
}

// ────────────────────────────────────────────────────────────────────
// Native type catalog — QBO type → namespaced
// ────────────────────────────────────────────────────────────────────

/**
 * Map de QuickBooksNativeType → namespaced key. Este es el contract
 * usado por adapters / UI (ej. `quickbooks:ReferenceType`). Catálogo de
 * 25 tipos canónicos.
 */
const NATIVE_TYPE_KEYS: ReadonlySet<QuickBooksNativeType> = new Set([
  // System
  'IDType', 'SyncToken', 'MetaData', 'CustomField', 'Domain',
  // Primitive
  'String', 'MaxLengthString', 'Numeric', 'PositiveNumeric',
  'Boolean', 'Date', 'DateTime', 'URI',
  // Reference
  'ReferenceType',
  // Composite contact
  'EmailAddress', 'PhoneNumber', 'PhysicalAddress',
  // Memo wrapper
  'MemoRef',
  // Line detail
  'Line', 'AccountBasedExpenseLineDetail', 'ItemBasedExpenseLineDetail',
  'SalesItemLineDetail', 'LinkedTxn',
  // Tax
  'TxnTaxDetail',
  // Enum
  'Enum',
]);

/**
 * Mapea un QuickBooksNativeType a `quickbooks:<type>`. Returns null para
 * tipos desconocidos — caller debe fallback defensivo.
 *
 * Examples:
 *   'String'        → 'quickbooks:String'
 *   'ReferenceType' → 'quickbooks:ReferenceType'
 *   'unknown'       → null
 */
export function quickbooksTypeToNativeKey(type: string): string | null {
  if (typeof type !== 'string') return null;
  if (!NATIVE_TYPE_KEYS.has(type as QuickBooksNativeType)) return null;
  return `${QB}${type}`;
}

// ────────────────────────────────────────────────────────────────────
// Identifier / realm validation — defensive guards
// ────────────────────────────────────────────────────────────────────

/**
 * QBO entity name validation. Los nombres son case-sensitive y cerrados
 * al set de 9 entities soportadas — cualquier crafted input
 * ('Account', 'JournalEntry', etc.) se rejecta porque NO está en scope.
 */
export function isValidQuickBooksEntity(name: string): name is QuickBooksEntityName {
  if (typeof name !== 'string') return false;
  return ENTITY_BY_NAME.has(name as QuickBooksEntityName);
}

/**
 * QBO report name validation — sólo TransactionList por scope.
 */
export function isValidQuickBooksReport(name: string): name is QuickBooksReportName {
  if (typeof name !== 'string') return false;
  return REPORT_BY_NAME.has(name as QuickBooksReportName);
}

/**
 * QBO field name validation — defensive guard sobre user-provided field
 * names que llegan al QBQL assembler. Permite letters, digits, underscore
 * y dot (path notation para nested — ej. `BillAddr.Line1`). Length cap 100.
 *
 * NO permite: semicolon, quotes, parens, espacios, double-dash, block-comment
 * delimiters, otros chars metacaracteres SQL/QBQL.
 * Critical defense en QBQL execution path (Fase 20.2 adapter).
 */
export function isValidQuickBooksField(name: string): boolean {
  if (typeof name !== 'string') return false;
  if (name.length < 1 || name.length > 100) return false;
  return /^[A-Za-z][A-Za-z0-9_.]*$/.test(name);
}

/**
 * QBO realmId validation. Realm IDs son numéricos (digit-only) hasta 20
 * chars (típicamente 13-16). Cualquier non-digit input se rechaza —
 * defensive guard contra path injection en `GET /v3/company/{realmId}/...`.
 */
export function isValidRealmId(realmId: string): boolean {
  if (typeof realmId !== 'string') return false;
  if (realmId.length < 1 || realmId.length > 20) return false;
  return /^[0-9]+$/.test(realmId);
}

// ────────────────────────────────────────────────────────────────────
// Entity catalog — 9 entities hardcoded from QBO Accounting API v3
// ────────────────────────────────────────────────────────────────────

const SYSTEM_FIELDS_RW: ReadonlyArray<QuickBooksFieldInfo> = [
  { name: 'Id',        label: 'ID',        nativeType: `${QB}IDType`,    type: 'IDType',    systemManaged: true },
  { name: 'SyncToken', label: 'Sync Token', nativeType: `${QB}SyncToken`, type: 'SyncToken', systemManaged: true, description: 'Required en update — fetched antes de POST.' },
  { name: 'MetaData',  label: 'Metadata',  nativeType: `${QB}MetaData`,  type: 'MetaData',  systemManaged: true, computed: true },
];

/**
 * Catálogo declarativo. Cada entry mapea entity → schema. Mantenido inline
 * desde Intuit Accounting API v3 docs.
 */
const ENTITY_CATALOG: ReadonlyArray<QuickBooksEntitySchema> = [
  // ═══ Bill ═══════════════════════════════════════════════════════
  {
    entity: {
      name: 'Bill', pathSegment: 'bill', label: 'Bill',
      description: 'Accounts payable transaction (vendor invoice).',
      supportsCreate: true, supportsUpdate: true, supportsDelete: true,
      supportsSend: false,  supportsVoid: false,
    },
    identityField: 'Id', syncTokenField: 'SyncToken',
    requiredFields: ['VendorRef', 'Line'],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'domain',               label: 'Domain',                nativeType: `${QB}Domain`,        type: 'Domain',        systemManaged: true },
      { name: 'sparse',               label: 'Sparse',                nativeType: `${QB}Boolean`,       type: 'Boolean',       systemManaged: true, description: 'Set to true por update assembler para sparse merge semantics.' },
      { name: 'TxnDate',              label: 'Transaction Date',      nativeType: `${QB}Date`,          type: 'Date' },
      { name: 'DueDate',              label: 'Due Date',              nativeType: `${QB}Date`,          type: 'Date' },
      { name: 'DocNumber',            label: 'Document Number',       nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 21 },
      { name: 'PrivateNote',          label: 'Private Note',          nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 4000 },
      { name: 'Memo',                 label: 'Memo',                  nativeType: `${QB}String`,        type: 'String' },
      { name: 'VendorRef',            label: 'Vendor',                nativeType: `${QB}ReferenceType`, type: 'ReferenceType', required: true, referenceTarget: 'Vendor' },
      { name: 'APAccountRef',         label: 'AP Account',            nativeType: `${QB}ReferenceType`, type: 'ReferenceType', referenceTarget: 'Account' },
      { name: 'Line',                 label: 'Line Items',            nativeType: `${QB}Line`,          type: 'Line', required: true, array: true },
      { name: 'TotalAmt',             label: 'Total Amount',          nativeType: `${QB}Numeric`,       type: 'Numeric', computed: true },
      { name: 'Balance',              label: 'Balance',               nativeType: `${QB}Numeric`,       type: 'Numeric', computed: true },
      { name: 'DepartmentRef',        label: 'Department',            nativeType: `${QB}ReferenceType`, type: 'ReferenceType', referenceTarget: 'Department' },
      { name: 'CurrencyRef',          label: 'Currency',              nativeType: `${QB}ReferenceType`, type: 'ReferenceType', referenceTarget: 'Currency' },
      { name: 'ExchangeRate',         label: 'Exchange Rate',         nativeType: `${QB}Numeric`,       type: 'Numeric' },
      { name: 'GlobalTaxCalculation', label: 'Global Tax Calculation', nativeType: `${QB}Enum`,         type: 'Enum', enumValues: ['TaxExcluded', 'TaxInclusive', 'NotApplicable'] },
      { name: 'LinkedTxn',            label: 'Linked Transactions',   nativeType: `${QB}LinkedTxn`,     type: 'LinkedTxn', array: true, computed: true },
      { name: 'TxnTaxDetail',         label: 'Tax Detail',            nativeType: `${QB}TxnTaxDetail`,  type: 'TxnTaxDetail' },
    ],
  },

  // ═══ Customer ═══════════════════════════════════════════════════
  {
    entity: {
      name: 'Customer', pathSegment: 'customer', label: 'Customer',
      description: 'Buyer of products/services. Canonical accounting view.',
      supportsCreate: true, supportsUpdate: true, supportsDelete: false,
      supportsSend: false,  supportsVoid: false,
    },
    identityField: 'Id', syncTokenField: 'SyncToken',
    requiredFields: ['DisplayName'],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'DisplayName',           label: 'Display Name',           nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', required: true, maxLength: 500, description: 'Unique across customers + jobs.' },
      { name: 'GivenName',             label: 'Given Name',             nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 100 },
      { name: 'MiddleName',            label: 'Middle Name',            nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 100 },
      { name: 'FamilyName',            label: 'Family Name',            nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 100 },
      { name: 'CompanyName',           label: 'Company Name',           nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 50 },
      { name: 'Title',                 label: 'Title',                  nativeType: `${QB}String`,          type: 'String' },
      { name: 'Suffix',                label: 'Suffix',                 nativeType: `${QB}String`,          type: 'String' },
      { name: 'PrimaryEmailAddr',      label: 'Email',                  nativeType: `${QB}EmailAddress`,    type: 'EmailAddress' },
      { name: 'PrimaryPhone',          label: 'Phone',                  nativeType: `${QB}PhoneNumber`,     type: 'PhoneNumber' },
      { name: 'AlternatePhone',        label: 'Alternate Phone',        nativeType: `${QB}PhoneNumber`,     type: 'PhoneNumber' },
      { name: 'Mobile',                label: 'Mobile',                 nativeType: `${QB}PhoneNumber`,     type: 'PhoneNumber' },
      { name: 'Fax',                   label: 'Fax',                    nativeType: `${QB}PhoneNumber`,     type: 'PhoneNumber' },
      { name: 'WebAddr',               label: 'Web Address',            nativeType: `${QB}URI`,             type: 'URI' },
      { name: 'BillAddr',              label: 'Billing Address',        nativeType: `${QB}PhysicalAddress`, type: 'PhysicalAddress' },
      { name: 'ShipAddr',              label: 'Shipping Address',       nativeType: `${QB}PhysicalAddress`, type: 'PhysicalAddress' },
      { name: 'Notes',                 label: 'Notes',                  nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 2000 },
      { name: 'Active',                label: 'Active',                 nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'Job',                   label: 'Is Job',                 nativeType: `${QB}Boolean`,         type: 'Boolean', description: 'True si es sub-customer (job) de otro Customer.' },
      { name: 'ParentRef',             label: 'Parent Customer',        nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Customer' },
      { name: 'Level',                 label: 'Level',                  nativeType: `${QB}Numeric`,         type: 'Numeric', systemManaged: true, computed: true, description: 'Depth en Customer-Job hierarchy (0 = top).' },
      { name: 'Balance',               label: 'Balance',                nativeType: `${QB}Numeric`,         type: 'Numeric', computed: true },
      { name: 'BalanceWithJobs',       label: 'Balance With Jobs',      nativeType: `${QB}Numeric`,         type: 'Numeric', computed: true },
      { name: 'CurrencyRef',           label: 'Currency',               nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Currency' },
      { name: 'DefaultTaxCodeRef',     label: 'Default Tax Code',       nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'TaxCode' },
      { name: 'PreferredDeliveryMethod', label: 'Preferred Delivery',   nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['Print', 'Email', 'None'] },
    ],
  },

  // ═══ Employee ═══════════════════════════════════════════════════
  {
    entity: {
      name: 'Employee', pathSegment: 'employee', label: 'Employee',
      description: 'Person on payroll.',
      supportsCreate: true, supportsUpdate: true, supportsDelete: false,
      supportsSend: false,  supportsVoid: false,
    },
    identityField: 'Id', syncTokenField: 'SyncToken',
    requiredFields: ['GivenName', 'FamilyName'],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'GivenName',        label: 'Given Name',        nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', required: true, maxLength: 100 },
      { name: 'FamilyName',       label: 'Family Name',       nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', required: true, maxLength: 100 },
      { name: 'MiddleName',       label: 'Middle Name',       nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 100 },
      { name: 'DisplayName',      label: 'Display Name',      nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 500 },
      { name: 'Active',           label: 'Active',            nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'PrimaryEmailAddr', label: 'Email',             nativeType: `${QB}EmailAddress`,    type: 'EmailAddress' },
      { name: 'PrimaryPhone',     label: 'Phone',             nativeType: `${QB}PhoneNumber`,     type: 'PhoneNumber' },
      { name: 'Mobile',           label: 'Mobile',            nativeType: `${QB}PhoneNumber`,     type: 'PhoneNumber' },
      { name: 'BirthDate',        label: 'Birth Date',        nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'Gender',           label: 'Gender',            nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['Male', 'Female'] },
      { name: 'HiredDate',        label: 'Hired Date',        nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'ReleasedDate',     label: 'Released Date',     nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'SSN',              label: 'SSN',               nativeType: `${QB}String`,          type: 'String', description: 'Social Security Number — sensitive PII.' },
      { name: 'PrimaryAddr',      label: 'Primary Address',   nativeType: `${QB}PhysicalAddress`, type: 'PhysicalAddress' },
      { name: 'BillableTime',     label: 'Billable Time',     nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'BillRate',         label: 'Bill Rate',         nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'CostRate',         label: 'Cost Rate',         nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'EmployeeNumber',   label: 'Employee Number',   nativeType: `${QB}String`,          type: 'String' },
      { name: 'EmployeeType',     label: 'Employee Type',     nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['Regular', 'Contractor', 'Officer', 'Owner'] },
    ],
  },

  // ═══ Estimate ═══════════════════════════════════════════════════
  {
    entity: {
      name: 'Estimate', pathSegment: 'estimate', label: 'Estimate',
      description: 'Quote / proposal for goods or services.',
      supportsCreate: true, supportsUpdate: true, supportsDelete: true,
      supportsSend: true,   supportsVoid: false,
    },
    identityField: 'Id', syncTokenField: 'SyncToken',
    requiredFields: ['CustomerRef', 'Line'],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'DocNumber',             label: 'Document Number',     nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 21 },
      { name: 'TxnDate',               label: 'Transaction Date',    nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'ExpirationDate',        label: 'Expiration Date',     nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'AcceptedBy',            label: 'Accepted By',         nativeType: `${QB}String`,          type: 'String' },
      { name: 'AcceptedDate',          label: 'Accepted Date',       nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'DueDate',               label: 'Due Date',            nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'ShipDate',              label: 'Ship Date',           nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'TrackingNum',           label: 'Tracking Number',     nativeType: `${QB}String`,          type: 'String' },
      { name: 'CustomerRef',           label: 'Customer',            nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', required: true, referenceTarget: 'Customer' },
      { name: 'CustomerMemo',          label: 'Customer Memo',       nativeType: `${QB}MemoRef`,         type: 'MemoRef' },
      { name: 'Line',                  label: 'Line Items',          nativeType: `${QB}Line`,            type: 'Line', required: true, array: true },
      { name: 'BillAddr',              label: 'Billing Address',     nativeType: `${QB}PhysicalAddress`, type: 'PhysicalAddress' },
      { name: 'ShipAddr',              label: 'Shipping Address',    nativeType: `${QB}PhysicalAddress`, type: 'PhysicalAddress' },
      { name: 'ShipFromAddr',          label: 'Ship From Address',   nativeType: `${QB}PhysicalAddress`, type: 'PhysicalAddress' },
      { name: 'BillEmail',             label: 'Bill Email',          nativeType: `${QB}EmailAddress`,    type: 'EmailAddress' },
      { name: 'ClassRef',              label: 'Class',               nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Class' },
      { name: 'DepartmentRef',         label: 'Department',          nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Department' },
      { name: 'ShipMethodRef',         label: 'Ship Method',         nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'ShipMethod' },
      { name: 'PrintStatus',           label: 'Print Status',        nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['NotSet', 'NeedToPrint', 'PrintComplete'] },
      { name: 'EmailStatus',           label: 'Email Status',        nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['NotSet', 'NeedToSend', 'EmailSent'] },
      { name: 'TxnStatus',             label: 'Transaction Status',  nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['Pending', 'Accepted', 'Closed', 'Rejected', 'Converted'] },
      { name: 'TotalAmt',              label: 'Total Amount',        nativeType: `${QB}Numeric`,         type: 'Numeric', computed: true },
      { name: 'ApplyTaxAfterDiscount', label: 'Apply Tax After Discount', nativeType: `${QB}Boolean`,    type: 'Boolean' },
      { name: 'PrivateNote',           label: 'Private Note',        nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 4000 },
      { name: 'CurrencyRef',           label: 'Currency',            nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Currency' },
      { name: 'ExchangeRate',          label: 'Exchange Rate',       nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'TxnTaxDetail',          label: 'Tax Detail',          nativeType: `${QB}TxnTaxDetail`,    type: 'TxnTaxDetail' },
    ],
  },

  // ═══ Invoice ════════════════════════════════════════════════════
  {
    entity: {
      name: 'Invoice', pathSegment: 'invoice', label: 'Invoice',
      description: 'Sales transaction — core revenue document.',
      supportsCreate: true, supportsUpdate: true, supportsDelete: true,
      supportsSend: true,   supportsVoid: true,
    },
    identityField: 'Id', syncTokenField: 'SyncToken',
    requiredFields: ['CustomerRef', 'Line'],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'DocNumber',                    label: 'Document Number',          nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 21 },
      { name: 'TxnDate',                      label: 'Transaction Date',         nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'DueDate',                      label: 'Due Date',                 nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'ShipDate',                     label: 'Ship Date',                nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'TrackingNum',                  label: 'Tracking Number',          nativeType: `${QB}String`,          type: 'String' },
      { name: 'CustomerRef',                  label: 'Customer',                 nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', required: true, referenceTarget: 'Customer' },
      { name: 'CustomerMemo',                 label: 'Customer Memo',            nativeType: `${QB}MemoRef`,         type: 'MemoRef' },
      { name: 'Line',                         label: 'Line Items',               nativeType: `${QB}Line`,            type: 'Line', required: true, array: true },
      { name: 'BillAddr',                     label: 'Billing Address',          nativeType: `${QB}PhysicalAddress`, type: 'PhysicalAddress' },
      { name: 'ShipAddr',                     label: 'Shipping Address',         nativeType: `${QB}PhysicalAddress`, type: 'PhysicalAddress' },
      { name: 'ShipFromAddr',                 label: 'Ship From Address',        nativeType: `${QB}PhysicalAddress`, type: 'PhysicalAddress' },
      { name: 'BillEmail',                    label: 'Bill Email',               nativeType: `${QB}EmailAddress`,    type: 'EmailAddress' },
      { name: 'BillEmailCc',                  label: 'Bill Email CC',            nativeType: `${QB}EmailAddress`,    type: 'EmailAddress' },
      { name: 'BillEmailBcc',                 label: 'Bill Email BCC',           nativeType: `${QB}EmailAddress`,    type: 'EmailAddress' },
      { name: 'ClassRef',                     label: 'Class',                    nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Class' },
      { name: 'DepartmentRef',                label: 'Department',               nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Department' },
      { name: 'ShipMethodRef',                label: 'Ship Method',              nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'ShipMethod' },
      { name: 'DepositToAccountRef',          label: 'Deposit To Account',       nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Account' },
      { name: 'TotalAmt',                     label: 'Total Amount',             nativeType: `${QB}Numeric`,         type: 'Numeric', computed: true },
      { name: 'HomeTotalAmt',                 label: 'Home Total Amount',        nativeType: `${QB}Numeric`,         type: 'Numeric', computed: true },
      { name: 'Balance',                      label: 'Balance',                  nativeType: `${QB}Numeric`,         type: 'Numeric', computed: true },
      { name: 'Deposit',                      label: 'Deposit',                  nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'AllowOnlineCreditCardPayment', label: 'Allow Online CC Payment',  nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'AllowOnlineACHPayment',        label: 'Allow Online ACH Payment', nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'ApplyTaxAfterDiscount',        label: 'Apply Tax After Discount', nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'PrintStatus',                  label: 'Print Status',             nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['NotSet', 'NeedToPrint', 'PrintComplete'] },
      { name: 'EmailStatus',                  label: 'Email Status',             nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['NotSet', 'NeedToSend', 'EmailSent'] },
      { name: 'PrivateNote',                  label: 'Private Note',             nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 4000 },
      { name: 'CurrencyRef',                  label: 'Currency',                 nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Currency' },
      { name: 'ExchangeRate',                 label: 'Exchange Rate',            nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'LinkedTxn',                    label: 'Linked Transactions',      nativeType: `${QB}LinkedTxn`,       type: 'LinkedTxn', array: true, computed: true },
      { name: 'TxnTaxDetail',                 label: 'Tax Detail',               nativeType: `${QB}TxnTaxDetail`,    type: 'TxnTaxDetail' },
    ],
  },

  // ═══ Item ═══════════════════════════════════════════════════════
  {
    entity: {
      name: 'Item', pathSegment: 'item', label: 'Item',
      description: 'Product/service catalog entry. Read-only en QB executor scope.',
      supportsCreate: false, supportsUpdate: false, supportsDelete: false,
      supportsSend: false,   supportsVoid: false,
    },
    identityField: 'Id', syncTokenField: 'SyncToken',
    requiredFields: [],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'Name',                 label: 'Name',                 nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 100, description: 'Required en create (no expuesto en current scope read-only).' },
      { name: 'Description',          label: 'Description',          nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 4000 },
      { name: 'Active',               label: 'Active',               nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'SubItem',              label: 'Sub-Item',             nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'ParentRef',            label: 'Parent Item',          nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Item' },
      { name: 'Level',                label: 'Level',                nativeType: `${QB}Numeric`,         type: 'Numeric', systemManaged: true, computed: true },
      { name: 'FullyQualifiedName',   label: 'Fully Qualified Name', nativeType: `${QB}String`,          type: 'String', systemManaged: true, computed: true },
      { name: 'Taxable',              label: 'Taxable',              nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'Type',                 label: 'Type',                 nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['Inventory', 'Service', 'NonInventory', 'Group', 'Bundle', 'Category'] },
      { name: 'IncomeAccountRef',     label: 'Income Account',       nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Account' },
      { name: 'ExpenseAccountRef',    label: 'Expense Account',      nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Account' },
      { name: 'AssetAccountRef',      label: 'Asset Account',        nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Account' },
      { name: 'UnitPrice',            label: 'Unit Price',           nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'PurchaseCost',         label: 'Purchase Cost',        nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'TrackQtyOnHand',       label: 'Track Quantity',       nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'QtyOnHand',            label: 'Quantity On Hand',     nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'InvStartDate',         label: 'Inventory Start Date', nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'ManPartNum',           label: 'Manufacturer Part #',  nativeType: `${QB}String`,          type: 'String' },
      { name: 'Sku',                  label: 'SKU',                  nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 100 },
      { name: 'TaxClassificationRef', label: 'Tax Classification',   nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'TaxCode' },
    ],
  },

  // ═══ Payment ════════════════════════════════════════════════════
  {
    entity: {
      name: 'Payment', pathSegment: 'payment', label: 'Payment',
      description: 'Customer payment — cash in.',
      supportsCreate: true, supportsUpdate: true, supportsDelete: true,
      supportsSend: true,   supportsVoid: true,
    },
    identityField: 'Id', syncTokenField: 'SyncToken',
    requiredFields: ['CustomerRef', 'TotalAmt'],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'PaymentRefNum',        label: 'Payment Ref Number',    nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 21 },
      { name: 'TxnDate',              label: 'Transaction Date',      nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'TotalAmt',             label: 'Total Amount',          nativeType: `${QB}PositiveNumeric`, type: 'PositiveNumeric', required: true },
      { name: 'UnappliedAmt',         label: 'Unapplied Amount',      nativeType: `${QB}Numeric`,         type: 'Numeric', computed: true },
      { name: 'ProcessPayment',       label: 'Process Payment',       nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'CustomerRef',          label: 'Customer',              nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', required: true, referenceTarget: 'Customer' },
      { name: 'DepositToAccountRef',  label: 'Deposit To Account',    nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Account' },
      { name: 'ARAccountRef',         label: 'AR Account',            nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Account' },
      { name: 'PaymentMethodRef',     label: 'Payment Method',        nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'PaymentMethod' },
      { name: 'PrivateNote',          label: 'Private Note',          nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 4000 },
      { name: 'CurrencyRef',          label: 'Currency',              nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Currency' },
      { name: 'ExchangeRate',         label: 'Exchange Rate',         nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'Line',                 label: 'Applied Lines',         nativeType: `${QB}Line`,            type: 'Line', array: true, description: 'Aplicación a invoices.' },
    ],
  },

  // ═══ Purchase ═══════════════════════════════════════════════════
  {
    entity: {
      name: 'Purchase', pathSegment: 'purchase', label: 'Purchase',
      description: 'Cash/Check/Credit-Card expense detail. Read-only en QB executor scope.',
      supportsCreate: false, supportsUpdate: false, supportsDelete: false,
      supportsSend: false,   supportsVoid: false,
    },
    identityField: 'Id', syncTokenField: 'SyncToken',
    requiredFields: [],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'TxnDate',          label: 'Transaction Date',      nativeType: `${QB}Date`,            type: 'Date' },
      { name: 'DocNumber',        label: 'Document Number',       nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 21 },
      { name: 'PrivateNote',      label: 'Private Note',          nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 4000 },
      { name: 'Line',             label: 'Line Items',            nativeType: `${QB}Line`,            type: 'Line', array: true, description: 'Required en create (no expuesto en current scope read-only).' },
      { name: 'AccountRef',       label: 'Account',               nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Account', description: 'Required en create.' },
      { name: 'EntityRef',        label: 'Entity',                nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: ['Customer', 'Vendor', 'Employee'] },
      { name: 'PaymentType',      label: 'Payment Type',          nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['Cash', 'Check', 'CreditCard'] },
      { name: 'TotalAmt',         label: 'Total Amount',          nativeType: `${QB}Numeric`,         type: 'Numeric', computed: true },
      { name: 'PaymentMethodRef', label: 'Payment Method',        nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'PaymentMethod' },
      { name: 'DepartmentRef',    label: 'Department',            nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Department' },
      { name: 'CurrencyRef',      label: 'Currency',              nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Currency' },
      { name: 'ExchangeRate',     label: 'Exchange Rate',         nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'PrintStatus',      label: 'Print Status',          nativeType: `${QB}Enum`,            type: 'Enum', enumValues: ['NotSet', 'NeedToPrint', 'PrintComplete'] },
      { name: 'Credit',           label: 'Credit',                nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'TxnSource',        label: 'Transaction Source',    nativeType: `${QB}String`,          type: 'String' },
      { name: 'TxnTaxDetail',     label: 'Tax Detail',            nativeType: `${QB}TxnTaxDetail`,    type: 'TxnTaxDetail' },
    ],
  },

  // ═══ Vendor ═════════════════════════════════════════════════════
  {
    entity: {
      name: 'Vendor', pathSegment: 'vendor', label: 'Vendor',
      description: 'Supplier — counterparty en accounts payable.',
      supportsCreate: true, supportsUpdate: true, supportsDelete: false,
      supportsSend: false,  supportsVoid: false,
    },
    identityField: 'Id', syncTokenField: 'SyncToken',
    requiredFields: ['DisplayName'],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'DisplayName',      label: 'Display Name',     nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', required: true, maxLength: 100 },
      { name: 'GivenName',        label: 'Given Name',       nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 100 },
      { name: 'FamilyName',       label: 'Family Name',      nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 100 },
      { name: 'MiddleName',       label: 'Middle Name',      nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 100 },
      { name: 'CompanyName',      label: 'Company Name',     nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 50 },
      { name: 'Title',            label: 'Title',            nativeType: `${QB}String`,          type: 'String' },
      { name: 'Suffix',           label: 'Suffix',           nativeType: `${QB}String`,          type: 'String' },
      { name: 'PrimaryEmailAddr', label: 'Email',            nativeType: `${QB}EmailAddress`,    type: 'EmailAddress' },
      { name: 'PrimaryPhone',     label: 'Phone',            nativeType: `${QB}PhoneNumber`,     type: 'PhoneNumber' },
      { name: 'AlternatePhone',   label: 'Alternate Phone',  nativeType: `${QB}PhoneNumber`,     type: 'PhoneNumber' },
      { name: 'Mobile',           label: 'Mobile',           nativeType: `${QB}PhoneNumber`,     type: 'PhoneNumber' },
      { name: 'Fax',              label: 'Fax',              nativeType: `${QB}PhoneNumber`,     type: 'PhoneNumber' },
      { name: 'WebAddr',          label: 'Web Address',      nativeType: `${QB}URI`,             type: 'URI' },
      { name: 'BillAddr',         label: 'Billing Address',  nativeType: `${QB}PhysicalAddress`, type: 'PhysicalAddress' },
      { name: 'AcctNum',          label: 'Account Number',   nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 100 },
      { name: 'TaxIdentifier',    label: 'Tax Identifier',   nativeType: `${QB}String`,          type: 'String' },
      { name: 'BillRate',         label: 'Bill Rate',        nativeType: `${QB}Numeric`,         type: 'Numeric' },
      { name: 'Balance',          label: 'Balance',          nativeType: `${QB}Numeric`,         type: 'Numeric', computed: true },
      { name: 'Vendor1099',       label: '1099 Vendor',      nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'Active',           label: 'Active',           nativeType: `${QB}Boolean`,         type: 'Boolean' },
      { name: 'CurrencyRef',      label: 'Currency',         nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Currency' },
      { name: 'TermRef',          label: 'Payment Terms',    nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Term' },
      { name: 'APAccountRef',     label: 'AP Account',       nativeType: `${QB}ReferenceType`,   type: 'ReferenceType', referenceTarget: 'Account' },
      { name: 'Notes',            label: 'Notes',            nativeType: `${QB}MaxLengthString`, type: 'MaxLengthString', maxLength: 2000 },
    ],
  },
];

const ENTITY_BY_NAME: ReadonlyMap<QuickBooksEntityName, QuickBooksEntitySchema> = new Map(
  ENTITY_CATALOG.map((s) => [s.entity.name, s]),
);

// ────────────────────────────────────────────────────────────────────
// Report catalog — TransactionList only por scope
// ────────────────────────────────────────────────────────────────────

const REPORT_CATALOG: ReadonlyArray<QuickBooksReportSchema> = [
  {
    report: {
      name: 'TransactionList',
      pathSegment: 'TransactionList',
      label: 'Transaction List',
      description: 'General ledger transaction list — filter by date range, customer, vendor, account, etc.',
    },
    filters: [
      { name: 'start_date',           label: 'Start Date',           nativeType: `${QB}Date`,    type: 'Date' },
      { name: 'end_date',             label: 'End Date',             nativeType: `${QB}Date`,    type: 'Date' },
      { name: 'date_macro',           label: 'Date Macro',           nativeType: `${QB}Enum`,    type: 'Enum',
        enumValues: ['Today', 'Yesterday', 'ThisWeek', 'LastWeek', 'ThisMonth', 'LastMonth', 'ThisQuarter', 'LastQuarter', 'ThisFiscalQuarter', 'LastFiscalQuarter', 'ThisYear', 'LastYear', 'ThisFiscalYear', 'LastFiscalYear', 'ThisYearToDate', 'ThisQuarterToDate', 'ThisMonthToDate', 'ThisFiscalYearToDate', 'ThisFiscalQuarterToDate'] },
      { name: 'account',              label: 'Account ID(s)',        nativeType: `${QB}String`,  type: 'String', description: 'Comma-separated Account IDs.' },
      { name: 'account_type',         label: 'Account Type',         nativeType: `${QB}Enum`,    type: 'Enum',
        enumValues: ['Bank', 'AccountsReceivable', 'OtherCurrentAsset', 'FixedAsset', 'OtherAsset', 'AccountsPayable', 'CreditCard', 'OtherCurrentLiability', 'LongTermLiability', 'Equity', 'Income', 'CostOfGoodsSold', 'Expense', 'OtherIncome', 'OtherExpense'] },
      { name: 'customer',             label: 'Customer ID',          nativeType: `${QB}String`,  type: 'String' },
      { name: 'vendor',               label: 'Vendor ID',            nativeType: `${QB}String`,  type: 'String' },
      { name: 'term',                 label: 'Term ID',              nativeType: `${QB}String`,  type: 'String' },
      { name: 'memo',                 label: 'Memo',                 nativeType: `${QB}String`,  type: 'String' },
      { name: 'transaction_type',     label: 'Transaction Type',     nativeType: `${QB}Enum`,    type: 'Enum',
        enumValues: ['Invoice', 'Payment', 'Bill', 'BillPayment', 'CreditMemo', 'Estimate', 'JournalEntry', 'Purchase', 'PurchaseOrder', 'Refund', 'SalesReceipt', 'Transfer', 'Deposit', 'CreditCardPayment', 'CreditCardRefund'] },
      { name: 'department',           label: 'Department ID',        nativeType: `${QB}String`,  type: 'String' },
      { name: 'columns',              label: 'Columns',              nativeType: `${QB}String`,  type: 'String', description: 'Comma-separated column names.' },
      { name: 'summarize_column_by',  label: 'Summarize Column By',  nativeType: `${QB}Enum`,    type: 'Enum',
        enumValues: ['Total', 'Year', 'Quarter', 'Month', 'Week', 'Days', 'Vendors', 'Customers', 'Classes', 'Departments'] },
      { name: 'group_by',             label: 'Group By',             nativeType: `${QB}Enum`,    type: 'Enum',
        enumValues: ['Account', 'Customer', 'Vendor', 'Class', 'Department', 'TransactionType', 'PaymentMethod', 'Name', 'TermName'] },
      { name: 'sort_by',              label: 'Sort By',              nativeType: `${QB}String`,  type: 'String' },
      { name: 'sort_order',           label: 'Sort Order',           nativeType: `${QB}Enum`,    type: 'Enum', enumValues: ['ascend', 'descend'] },
    ],
  },
];

const REPORT_BY_NAME: ReadonlyMap<QuickBooksReportName, QuickBooksReportSchema> = new Map(
  REPORT_CATALOG.map((s) => [s.report.name, s]),
);

// ────────────────────────────────────────────────────────────────────
// Public — listEntities / getEntitySchema
// ────────────────────────────────────────────────────────────────────

/**
 * Lista las 9 entidades QBO soportadas. Devuelve copia defensiva — el
 * caller no puede mutar el catálogo interno.
 */
export function listEntities(): QuickBooksEntityInfo[] {
  return ENTITY_CATALOG.map((s) => ({ ...s.entity }));
}

/**
 * Devuelve schema completo de una entity. Throws si la entity es
 * desconocida — defensive guard contra crafted input.
 *
 * Returns deep copy de fields[] — caller no puede mutar el catálogo.
 */
export function getEntitySchema(entity: string): QuickBooksEntitySchema {
  if (!isValidQuickBooksEntity(entity)) {
    throw new Error(
      `QuickBooks getEntitySchema: unknown entity '${entity}'. ` +
      `Supported: ${ENTITY_CATALOG.map((s) => s.entity.name).join(', ')}.`,
    );
  }
  const s = ENTITY_BY_NAME.get(entity)!;
  return {
    entity:         { ...s.entity },
    fields:         s.fields.map((f) => ({ ...f })),
    identityField:  s.identityField,
    syncTokenField: s.syncTokenField,
    requiredFields: [...s.requiredFields],
  };
}

// ────────────────────────────────────────────────────────────────────
// Public — listReports / getReportSchema
// ────────────────────────────────────────────────────────────────────

export function listReports(): QuickBooksReportInfo[] {
  return REPORT_CATALOG.map((s) => ({ ...s.report }));
}

export function getReportSchema(reportName: string): QuickBooksReportSchema {
  if (!isValidQuickBooksReport(reportName)) {
    throw new Error(
      `QuickBooks getReportSchema: unknown report '${reportName}'. ` +
      `Supported: ${REPORT_CATALOG.map((s) => s.report.name).join(', ')}.`,
    );
  }
  const s = REPORT_BY_NAME.get(reportName)!;
  return {
    report:  { ...s.report },
    filters: s.filters.map((f) => ({ ...f })),
  };
}

// ────────────────────────────────────────────────────────────────────
// Auth + HTTP plumbing
// ────────────────────────────────────────────────────────────────────

/**
 * Resolve OAuth2 bearer token desde la credential. Soporta `accessToken`
 * (canonical) o `token` (legacy alias).
 */
export function getAccessToken(creds: ServiceCredentials): string {
  return String(creds.accessToken || creds.token || '');
}

/**
 * Resolve realmId (company ID) desde la credential. Soporta `realmId`
 * (canonical) o `companyId` (legacy alias). Validado vía `isValidRealmId`
 * por callers que pasan al URL path.
 */
export function getRealmId(creds: ServiceCredentials): string {
  return String(creds.realmId || creds.companyId || '');
}

/**
 * Resolve QBO API base URL based on environment. Default 'production'
 * if unspecified — paridad executor.
 */
export function getBaseUrl(creds: ServiceCredentials): string {
  return creds.environment === 'sandbox' ? QBO_SANDBOX_BASE : QBO_PRODUCTION_BASE;
}

/**
 * Build standard auth headers para QBO REST endpoints.
 */
export function quickbooksAuthHeaders(creds: ServiceCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getAccessToken(creds)}`,
    'Accept':        'application/json',
    'Content-Type':  'application/json',
  };
}

/**
 * Internal helper — HTTP GET con retry + auth header. Defensive parsing
 * del response (QBO devuelve `{ Fault: { Error: [...] } }` en errores).
 */
async function quickbooksFetch(
  path:  string,
  creds: ServiceCredentials,
  qs?:   string,
): Promise<any> {
  const realmId = getRealmId(creds);
  if (!isValidRealmId(realmId)) {
    throw new Error(`QuickBooks: invalid or missing realmId '${realmId}'.`);
  }
  if (!getAccessToken(creds)) {
    throw new Error('QuickBooks: missing OAuth2 access token.');
  }

  const base = getBaseUrl(creds);
  const url  = `${base}/v3/company/${realmId}${path}${qs ? '?' + qs : ''}`;

  const res = await retryFetch(url, { headers: quickbooksAuthHeaders(creds) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const fault = body?.Fault?.Error?.[0];
    const msg = fault?.Message || fault?.Detail || `HTTP ${res.status}`;
    throw new Error(`QuickBooks API: ${msg}`);
  }
  return body;
}

// ────────────────────────────────────────────────────────────────────
// Public — getCompanyInfo (preflight + tenant metadata)
// ────────────────────────────────────────────────────────────────────

/**
 * Preflight + tenant metadata fetch. Calls `GET /companyinfo/{realmId}`,
 * el endpoint canónico para validar OAuth2 + recuperar org info. Único
 * capability async — single round-trip.
 *
 * Used both por:
 *   · Tester preflight (Fase 20.6)
 *   · Wizard Phase B locator endpoint Phase para inicializar realm context
 *
 * Throws siempre que credentials son inválidas o realmId no concuerda —
 * NO devuelve `null` ni recovers silently.
 */
export async function getCompanyInfo(
  creds: ServiceCredentials,
): Promise<QuickBooksCompanyInfo> {
  const realmId = getRealmId(creds);
  if (!isValidRealmId(realmId)) {
    throw new Error(`QuickBooks getCompanyInfo: invalid realmId '${realmId}'.`);
  }

  const body = await quickbooksFetch(`/companyinfo/${realmId}`, creds);
  const ci = body?.CompanyInfo;
  if (!ci || typeof ci !== 'object') {
    throw new Error('QuickBooks getCompanyInfo: response missing CompanyInfo object.');
  }

  const out: QuickBooksCompanyInfo = {
    legalName:   String(ci.LegalName || ci.CompanyName || ''),
    realmId,
    environment: creds.environment === 'sandbox' ? 'sandbox' : 'production',
  };
  if (typeof ci.CompanyName === 'string')          out.companyName          = ci.CompanyName;
  if (typeof ci.Country === 'string')              out.country              = ci.Country;
  if (typeof ci.SupportedLanguages === 'string')   out.supportedLanguages   = ci.SupportedLanguages;
  if (typeof ci.FiscalYearStartMonth === 'string') out.fiscalYearStartMonth = ci.FiscalYearStartMonth;
  if (typeof ci.Currency === 'string')             out.currency             = ci.Currency;
  if (typeof ci?.MetaData?.CreateTime === 'string') out.createdAt           = ci.MetaData.CreateTime;

  return out;
}

// ────────────────────────────────────────────────────────────────────
// Re-exports para downstream adapter consumers (Fase 20.2+)
// ────────────────────────────────────────────────────────────────────

export { QBO_PRODUCTION_BASE, QBO_SANDBOX_BASE };
