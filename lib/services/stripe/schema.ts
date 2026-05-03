// ═══════════════════════════════════════════════════════════════════
// lib/services/stripe/schema.ts — Fase 21.1
//
// Schema introspection layer para Stripe API v1 (REST + Bearer secret key).
// Cuatro capabilities expuestas:
//
//   · listEntities()
//       Catálogo estático de las 5 entidades core soportadas (Customer,
//       Charge, Coupon, MeterEvent, Token). Sin HTTP — Stripe schemas son
//       fijos por API version, no per-tenant (vs HubSpot custom props).
//
//   · getEntitySchema(entity)
//       Devuelve fields tipados con Stripe native types resueltos +
//       required fields + identity field (`id`). Catálogo hardcoded
//       basado en Stripe API v2024-04-10 (default pin).
//
//   · listResources()
//       Alias defensivo de listEntities — Stripe usa "resource" como
//       term canónico (vs QB "entity"). Misma data, naming alignment.
//
//   · getBalance(creds)
//       PREFLIGHT real — HTTP `GET /v1/balance`. Devuelve available[] /
//       pending[] / livemode. Único capability async — dual purpose:
//       validar credentials + inferir live/test mode del livemode flag.
//       Endpoint sin params (instant response, ideal preflight).
//
// Schema = Catálogo estático (vs SQL INFORMATION_SCHEMA o HubSpot dynamic)
// ────────────────────────────────────────────────────────────────────
// Stripe entities tienen schema FIXED por API version. NO hay endpoint
// de discovery (vs HubSpot `GET /crm/v3/properties`). Catálogo se
// mantiene aquí inline desde Stripe API docs (v2024-04-10). Custom
// metadata (max 50 keys × 500 chars) es scope handshake — incluido en
// el catálogo como Metadata native type.
//
// Native types (Stripe type system)
// ────────────────────────────────────────────────────────────────────
// Stripe usa un type system declarativo distinto a SQL/QBO. ~25 tipos:
//   System (4):       ID, Object, Created, Livemode
//   Primitive (8):    String, MaxLengthString, Numeric, PositiveNumeric,
//                     Boolean, Email, URL, Enum
//   Money (1):        Money — composito {amount: cents int, currency: ISO 4217}
//   Time (1):         Timestamp — Unix epoch seconds (int)
//   Reference (1):    StripeIdRef — opaque ID prefijo `cus_*` / `ch_*` / etc.
//   Composite (4):    Address, BillingDetails, ShippingDetails, MetadataDict
//   Array (2):        StringList, IDList
//   Special (3):      Source (legacy payment method ref), PaymentMethod,
//                     CouponDuration (forever | once | repeating)
//
// Auth (paridad executor)
// ────────────────────────────────────────────────────────────────────
//   · `creds.secretKey` — Bearer token (`sk_live_*` o `sk_test_*`)
//     Format-validated via `isValidSecretKey`. Environment inferido del
//     prefix (`sk_live_` → 'live', `sk_test_` → 'test').
//   · `creds.stripeAccountId` (opcional — Connect platform mode):
//     `Stripe-Account: acct_*` header para multi-tenant operations.
//   · `creds.apiVersion` (opcional, default DEFAULT_STRIPE_VERSION):
//     `Stripe-Version` header pinning.
//
// Form-urlencoded body (vs JSON)
// ────────────────────────────────────────────────────────────────────
// Stripe API expects `application/x-www-form-urlencoded` con dot notation
// para nested fields:
//   `address[line1]=...`
//   `metadata[key]=value`
// Helper `encodeFormBody` (Fase 21.2 adapter) lo materializa. Schema
// layer no encodea — solo describe los shapes.
//
// API version pinning
// ────────────────────────────────────────────────────────────────────
// Stripe envía `Stripe-Version` header per-call. Default pin = '2024-04-10'.
// Override via `creds.apiVersion`. Ausente → Stripe usa account default
// (puede cambiar con time → undefined behavior, evitar).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const SR = 'stripe:';
export const STRIPE_API_BASE = 'https://api.stripe.com/v1';
export const DEFAULT_STRIPE_VERSION = '2024-04-10';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export type StripeEntityName =
  | 'Customer' | 'Charge' | 'Coupon' | 'MeterEvent' | 'Token';

/** Reference targets — entities + system tables que pueden referenciarse. */
export type StripeReferenceTarget =
  | StripeEntityName
  | 'PaymentMethod' | 'Source' | 'Card' | 'Account' | 'Subscription';

export type StripeNativeType =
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

export interface StripeFieldInfo {
  /** Field name as expected by Stripe API (snake_case canonical). */
  name:             string;
  /** Display label for UI. */
  label:            string;
  /** Namespaced — ej. 'stripe:String'. */
  nativeType:       string;
  /** Raw native type. */
  type:             StripeNativeType;
  /** True si required en POST (create). */
  required?:        boolean;
  /** True si server-managed (id, object, created, livemode). */
  systemManaged?:   boolean;
  /** True si computed/calculated server-side (read-only en outbound). */
  computed?:        boolean;
  /** Max length para String types. */
  maxLength?:       number;
  /** ENUM allowed values cuando type='Enum'. */
  enumValues?:      readonly string[];
  /** Reference target cuando type='StripeIdRef' o 'Source' o 'PaymentMethod'. */
  referenceTarget?: StripeReferenceTarget | readonly StripeReferenceTarget[];
  /** True si array (multivalue). */
  array?:           boolean;
  /** Description / help text. */
  description?:     string;
}

export interface StripeEntityInfo {
  /** Entity name (TitleCase — ej. 'Customer', 'Charge'). */
  name:           StripeEntityName;
  /** URL segment (lowercase plural — paridad Stripe API path). */
  pathSegment:    string;
  /** ID prefix observed en `id` field (`cus_*`, `ch_*`, etc.). */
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

export interface StripeEntitySchema {
  entity:         StripeEntityInfo;
  fields:         StripeFieldInfo[];
  /** Identity field — siempre 'id' en Stripe. */
  identityField:  string;
  /** Required fields para create (subset of fields[].name). */
  requiredFields: string[];
}

export interface StripeBalanceInfo {
  /** Available funds (per currency). */
  available:   StripeBalanceLine[];
  /** Pending funds (settling, per currency). */
  pending:     StripeBalanceLine[];
  /** True si live mode account, false si test mode. */
  livemode:    boolean;
  /** Inferred environment from key prefix. */
  environment: 'live' | 'test';
}

export interface StripeBalanceLine {
  /** Amount in smallest currency unit (cents for USD, etc.). */
  amount:   number;
  /** ISO 4217 currency code lowercase ('usd', 'eur', ...). */
  currency: string;
}

// ────────────────────────────────────────────────────────────────────
// Native type catalog
// ────────────────────────────────────────────────────────────────────

const NATIVE_TYPE_KEYS: ReadonlySet<StripeNativeType> = new Set([
  // System
  'ID', 'Object', 'Created', 'Livemode',
  // Primitive
  'String', 'MaxLengthString', 'Numeric', 'PositiveNumeric',
  'Boolean', 'Email', 'URL', 'Enum',
  // Money
  'Money',
  // Time
  'Timestamp',
  // Reference
  'StripeIdRef',
  // Composite
  'Address', 'BillingDetails', 'ShippingDetails', 'MetadataDict',
  // Array
  'StringList', 'IDList',
  // Special
  'Source', 'PaymentMethod', 'CouponDuration',
]);

/**
 * Mapea un StripeNativeType a `stripe:<type>`. Returns null para tipos
 * desconocidos — caller debe fallback defensivo.
 */
export function stripeTypeToNativeKey(type: string): string | null {
  if (typeof type !== 'string') return null;
  if (!NATIVE_TYPE_KEYS.has(type as StripeNativeType)) return null;
  return `${SR}${type}`;
}

// ────────────────────────────────────────────────────────────────────
// Identifier / key validation — defensive guards
// ────────────────────────────────────────────────────────────────────

/**
 * Stripe entity name validation — case-sensitive, cerrada al set de 5.
 */
export function isValidStripeEntity(name: string): name is StripeEntityName {
  if (typeof name !== 'string') return false;
  return ENTITY_BY_NAME.has(name as StripeEntityName);
}

/**
 * Stripe field name validation — defensive guard sobre user-provided
 * field names. Permite snake_case + dot notation para nested
 * (ej. 'address.line1', 'metadata.order_id'). Length cap 100.
 *
 * NO permite: semicolon, quotes, parens, espacios, dashes, brackets.
 */
export function isValidStripeField(name: string): boolean {
  if (typeof name !== 'string') return false;
  if (name.length < 1 || name.length > 100) return false;
  return /^[a-z][a-z0-9_.]*$/.test(name);
}

/**
 * Stripe secret key validation. Format: `sk_live_*` o `sk_test_*` con
 * suffix alfanumérico.
 *
 * Restricted publishable keys (`pk_*`) NO permitidas — handshake adapter
 * requiere full account access (server-side ops). Restricted keys
 * (`rk_*`) ARE permitidos pero scope-limited per-account.
 */
export function isValidSecretKey(key: string): boolean {
  if (typeof key !== 'string') return false;
  if (key.length < 12 || key.length > 200) return false;
  return /^(sk|rk)_(live|test)_[A-Za-z0-9]+$/.test(key);
}

/**
 * Stripe Connect account ID validation. Format: `acct_*` con suffix
 * alfanumérico. Opcional — solo se valida cuando creds.stripeAccountId
 * está set (Connect platform mode).
 */
export function isValidStripeAccount(account: string): boolean {
  if (typeof account !== 'string') return false;
  if (account.length < 6 || account.length > 64) return false;
  return /^acct_[A-Za-z0-9]+$/.test(account);
}

/**
 * Infiere environment del secret key prefix.
 *
 *   `sk_live_*` → 'live'
 *   `sk_test_*` → 'test'
 *   `rk_live_*` → 'live'
 *   `rk_test_*` → 'test'
 *
 * Returns null si la key no matchea el formato esperado.
 */
export function inferEnvironmentFromKey(key: string): 'live' | 'test' | null {
  if (!isValidSecretKey(key)) return null;
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return 'live';
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return 'test';
  return null;
}

/**
 * Stripe API version validation — formato YYYY-MM-DD.
 */
export function isValidStripeVersion(version: string): boolean {
  if (typeof version !== 'string') return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(version);
}

// ────────────────────────────────────────────────────────────────────
// Entity catalog — 5 entities core hardcoded de Stripe API v2024-04-10
// ────────────────────────────────────────────────────────────────────

const SYSTEM_FIELDS_RW: ReadonlyArray<StripeFieldInfo> = [
  { name: 'id',       label: 'ID',       nativeType: `${SR}ID`,       type: 'ID',       systemManaged: true, description: 'Opaque server-assigned identifier (entity-prefixed: cus_*, ch_*, etc.)' },
  { name: 'object',   label: 'Object',   nativeType: `${SR}Object`,   type: 'Object',   systemManaged: true, computed: true },
  { name: 'created',  label: 'Created',  nativeType: `${SR}Created`,  type: 'Created',  systemManaged: true, computed: true, description: 'Unix epoch seconds (server time)' },
  { name: 'livemode', label: 'Livemode', nativeType: `${SR}Livemode`, type: 'Livemode', systemManaged: true, computed: true, description: 'true for live mode account, false for test' },
];

const ENTITY_CATALOG: ReadonlyArray<StripeEntitySchema> = [
  // ═══ Customer ═══════════════════════════════════════════════════
  {
    entity: {
      name: 'Customer', pathSegment: 'customers', idPrefix: 'cus_',
      label: 'Customer',
      description: 'Canonical billing entity — buyers, subscribers, payment counterparts.',
      supportsCreate: true, supportsUpdate: true, supportsDelete: true,
      supportsList: true,
    },
    identityField:  'id',
    requiredFields: [],  // Stripe Customer has NO required fields — name+email are recommended
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'name',           label: 'Name',           nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', maxLength: 256 },
      { name: 'email',          label: 'Email',          nativeType: `${SR}Email`,           type: 'Email' },
      { name: 'phone',          label: 'Phone',          nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', maxLength: 20 },
      { name: 'description',    label: 'Description',    nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', maxLength: 350 },
      { name: 'address',        label: 'Address',        nativeType: `${SR}Address`,         type: 'Address' },
      { name: 'shipping',       label: 'Shipping',       nativeType: `${SR}ShippingDetails`, type: 'ShippingDetails' },
      { name: 'metadata',       label: 'Metadata',       nativeType: `${SR}MetadataDict`,    type: 'MetadataDict' },
      { name: 'balance',        label: 'Balance',        nativeType: `${SR}Numeric`,         type: 'Numeric', computed: true, description: 'Account balance in smallest currency unit (negative = credit, positive = owes)' },
      { name: 'currency',       label: 'Currency',       nativeType: `${SR}String`,          type: 'String', description: 'Default currency for invoices/charges (ISO 4217 lowercase)' },
      { name: 'default_source', label: 'Default Source', nativeType: `${SR}StripeIdRef`,     type: 'StripeIdRef', referenceTarget: 'Source' },
      { name: 'invoice_prefix', label: 'Invoice Prefix', nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', maxLength: 12 },
      { name: 'preferred_locales', label: 'Preferred Locales', nativeType: `${SR}StringList`, type: 'StringList', array: true },
      { name: 'tax_exempt',     label: 'Tax Exempt',     nativeType: `${SR}Enum`,            type: 'Enum', enumValues: ['none', 'exempt', 'reverse'] },
      { name: 'delinquent',     label: 'Delinquent',     nativeType: `${SR}Boolean`,         type: 'Boolean', computed: true, description: 'true if last invoice failed' },
      { name: 'discount',       label: 'Discount',       nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', computed: true, description: 'Active coupon discount summary' },
      { name: 'next_invoice_sequence', label: 'Next Invoice Sequence', nativeType: `${SR}Numeric`, type: 'Numeric', computed: true },
      { name: 'test_clock',     label: 'Test Clock',     nativeType: `${SR}StripeIdRef`,     type: 'StripeIdRef', description: 'Test mode only — testing time advancement' },
    ],
  },

  // ═══ Charge ═════════════════════════════════════════════════════
  {
    entity: {
      name: 'Charge', pathSegment: 'charges', idPrefix: 'ch_',
      label: 'Charge',
      description: 'Payment event — money movement record (legacy direct charge API).',
      supportsCreate: true, supportsUpdate: true, supportsDelete: false,
      supportsList: true,
    },
    identityField:  'id',
    requiredFields: ['amount', 'currency'],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'amount',           label: 'Amount',           nativeType: `${SR}Money`,           type: 'Money',           required: true, description: 'Positive integer in smallest currency unit (cents for USD)' },
      { name: 'currency',         label: 'Currency',         nativeType: `${SR}String`,          type: 'String',          required: true, maxLength: 3, description: 'ISO 4217 lowercase' },
      { name: 'source',           label: 'Source',           nativeType: `${SR}Source`,          type: 'Source',          description: 'Card token, source ID, or payment method ID' },
      { name: 'customer',         label: 'Customer',         nativeType: `${SR}StripeIdRef`,     type: 'StripeIdRef',     referenceTarget: 'Customer' },
      { name: 'description',      label: 'Description',      nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', maxLength: 1000 },
      { name: 'statement_descriptor',         label: 'Statement Descriptor',         nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', maxLength: 22 },
      { name: 'statement_descriptor_suffix',  label: 'Statement Descriptor Suffix',  nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', maxLength: 10 },
      { name: 'receipt_email',    label: 'Receipt Email',    nativeType: `${SR}Email`,           type: 'Email' },
      { name: 'capture',          label: 'Capture',          nativeType: `${SR}Boolean`,         type: 'Boolean', description: 'False = authorize-only (capture later)' },
      { name: 'shipping',         label: 'Shipping',         nativeType: `${SR}ShippingDetails`, type: 'ShippingDetails' },
      { name: 'transfer_group',   label: 'Transfer Group',   nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', maxLength: 100 },
      { name: 'on_behalf_of',     label: 'On Behalf Of',     nativeType: `${SR}StripeIdRef`,     type: 'StripeIdRef', referenceTarget: 'Account', description: 'Connect: charge appears on behalf of this connected account' },
      { name: 'application_fee_amount', label: 'Application Fee Amount', nativeType: `${SR}Numeric`, type: 'Numeric' },
      { name: 'metadata',         label: 'Metadata',         nativeType: `${SR}MetadataDict`,    type: 'MetadataDict' },
      { name: 'amount_captured',  label: 'Amount Captured',  nativeType: `${SR}Numeric`,         type: 'Numeric', computed: true },
      { name: 'amount_refunded',  label: 'Amount Refunded',  nativeType: `${SR}Numeric`,         type: 'Numeric', computed: true },
      { name: 'balance_transaction', label: 'Balance Transaction', nativeType: `${SR}StripeIdRef`, type: 'StripeIdRef', computed: true },
      { name: 'billing_details',  label: 'Billing Details',  nativeType: `${SR}BillingDetails`,  type: 'BillingDetails' },
      { name: 'captured',         label: 'Captured',         nativeType: `${SR}Boolean`,         type: 'Boolean', computed: true },
      { name: 'disputed',         label: 'Disputed',         nativeType: `${SR}Boolean`,         type: 'Boolean', computed: true },
      { name: 'failure_code',     label: 'Failure Code',     nativeType: `${SR}String`,          type: 'String',  computed: true },
      { name: 'failure_message',  label: 'Failure Message',  nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', computed: true, maxLength: 5000 },
      { name: 'paid',             label: 'Paid',             nativeType: `${SR}Boolean`,         type: 'Boolean', computed: true },
      { name: 'payment_intent',   label: 'Payment Intent',   nativeType: `${SR}StripeIdRef`,     type: 'StripeIdRef', computed: true },
      { name: 'payment_method',   label: 'Payment Method',   nativeType: `${SR}StripeIdRef`,     type: 'StripeIdRef', referenceTarget: 'PaymentMethod', computed: true },
      { name: 'receipt_number',   label: 'Receipt Number',   nativeType: `${SR}String`,          type: 'String',  computed: true },
      { name: 'receipt_url',      label: 'Receipt URL',      nativeType: `${SR}URL`,             type: 'URL',     computed: true },
      { name: 'refunded',         label: 'Refunded',         nativeType: `${SR}Boolean`,         type: 'Boolean', computed: true },
      { name: 'status',           label: 'Status',           nativeType: `${SR}Enum`,            type: 'Enum', enumValues: ['succeeded', 'pending', 'failed'], computed: true },
    ],
  },

  // ═══ Coupon ═════════════════════════════════════════════════════
  {
    entity: {
      name: 'Coupon', pathSegment: 'coupons', idPrefix: '',
      label: 'Coupon',
      description: 'Promotional discount — can be applied to invoices, subscriptions, customers.',
      supportsCreate: true, supportsUpdate: true, supportsDelete: true,
      supportsList: true,
    },
    identityField:  'id',
    requiredFields: ['duration'],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'duration',         label: 'Duration',         nativeType: `${SR}CouponDuration`, type: 'CouponDuration', required: true, enumValues: ['forever', 'once', 'repeating'] },
      { name: 'duration_in_months', label: 'Duration In Months', nativeType: `${SR}Numeric`,    type: 'Numeric', description: 'Required if duration=repeating' },
      { name: 'amount_off',       label: 'Amount Off',       nativeType: `${SR}Money`,          type: 'Money',   description: 'Mutually exclusive with percent_off' },
      { name: 'percent_off',      label: 'Percent Off',      nativeType: `${SR}Numeric`,        type: 'Numeric', description: 'Mutually exclusive with amount_off' },
      { name: 'currency',         label: 'Currency',         nativeType: `${SR}String`,         type: 'String', maxLength: 3, description: 'ISO 4217 — required if amount_off' },
      { name: 'name',             label: 'Name',             nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', maxLength: 40 },
      { name: 'redeem_by',        label: 'Redeem By',        nativeType: `${SR}Timestamp`,      type: 'Timestamp', description: 'Unix epoch — coupon expires after this time' },
      { name: 'max_redemptions',  label: 'Max Redemptions',  nativeType: `${SR}Numeric`,        type: 'Numeric' },
      { name: 'metadata',         label: 'Metadata',         nativeType: `${SR}MetadataDict`,   type: 'MetadataDict' },
      { name: 'times_redeemed',   label: 'Times Redeemed',   nativeType: `${SR}Numeric`,        type: 'Numeric', computed: true },
      { name: 'valid',            label: 'Valid',            nativeType: `${SR}Boolean`,        type: 'Boolean', computed: true, description: 'False if expired or max redemptions reached' },
      { name: 'applies_to',       label: 'Applies To',       nativeType: `${SR}IDList`,         type: 'IDList', array: true, description: 'Product IDs the coupon applies to (if restricted)' },
    ],
  },

  // ═══ MeterEvent (Billing Meters API) ═══════════════════════════
  {
    entity: {
      name: 'MeterEvent', pathSegment: 'billing/meter_events', idPrefix: 'mtr_',
      label: 'Meter Event',
      description: 'Usage event for metered billing — async stream, no entity capture (returns 200 with object echo).',
      supportsCreate: true, supportsUpdate: false, supportsDelete: false,
      supportsList:   false,  // Stripe meter events are write-only stream
    },
    identityField:  'identifier',  // event_name is for routing; identifier is dedup key
    requiredFields: ['event_name', 'payload'],
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'event_name', label: 'Event Name', nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', required: true, maxLength: 100, description: 'Pre-registered meter event name (configured in Stripe Dashboard)' },
      { name: 'payload',    label: 'Payload',    nativeType: `${SR}MetadataDict`,    type: 'MetadataDict', required: true, description: 'Must include `stripe_customer_id` + `value`' },
      { name: 'identifier', label: 'Identifier', nativeType: `${SR}MaxLengthString`, type: 'MaxLengthString', maxLength: 100, description: 'Optional dedup key (idempotent re-emit safe)' },
      { name: 'timestamp',  label: 'Timestamp',  nativeType: `${SR}Timestamp`,       type: 'Timestamp', description: 'Unix epoch — defaults to now if omitted' },
    ],
  },

  // ═══ Token (PCI Tokenization) ══════════════════════════════════
  {
    entity: {
      name: 'Token', pathSegment: 'tokens', idPrefix: 'tok_',
      label: 'Token',
      description: 'Card/bank tokenization for PCI scope reduction — single-use, exchange-only.',
      supportsCreate: true, supportsUpdate: false, supportsDelete: false,
      supportsList:   false,  // Stripe tokens are write-only (no list endpoint)
    },
    identityField:  'id',
    requiredFields: [],  // card OR bank_account is provided (mutually exclusive) — validated at adapter
    fields: [
      ...SYSTEM_FIELDS_RW,
      { name: 'card',         label: 'Card',         nativeType: `${SR}BillingDetails`,   type: 'BillingDetails', description: 'Card object (number, exp_month, exp_year, cvc) — mutually exclusive with bank_account' },
      { name: 'bank_account', label: 'Bank Account', nativeType: `${SR}BillingDetails`,   type: 'BillingDetails', description: 'Bank account object (country, currency, account_number, routing_number) — mutually exclusive with card' },
      { name: 'pii',          label: 'PII',          nativeType: `${SR}MaxLengthString`,  type: 'MaxLengthString', maxLength: 12, description: 'For PII tokenization (rare)' },
      { name: 'customer',     label: 'Customer',     nativeType: `${SR}StripeIdRef`,      type: 'StripeIdRef', referenceTarget: 'Customer', description: 'Connect: customer ID for re-tokenization on connected account' },
      { name: 'used',         label: 'Used',         nativeType: `${SR}Boolean`,          type: 'Boolean',     computed: true, description: 'True if exchanged for permanent payment method' },
      { name: 'type',         label: 'Type',         nativeType: `${SR}Enum`,             type: 'Enum', enumValues: ['card', 'bank_account', 'pii'], computed: true },
    ],
  },
];

const ENTITY_BY_NAME: ReadonlyMap<StripeEntityName, StripeEntitySchema> = new Map(
  ENTITY_CATALOG.map((s) => [s.entity.name, s]),
);

// ────────────────────────────────────────────────────────────────────
// Public — listEntities / getEntitySchema / listResources
// ────────────────────────────────────────────────────────────────────

/**
 * Lista las 5 entities core soportadas. Devuelve copia defensiva.
 */
export function listEntities(): StripeEntityInfo[] {
  return ENTITY_CATALOG.map((s) => ({ ...s.entity }));
}

/** Alias defensivo de listEntities — Stripe canonical term es "resource". */
export function listResources(): StripeEntityInfo[] {
  return listEntities();
}

/**
 * Devuelve schema completo de una entity. Throws si la entity es
 * desconocida — defensive guard contra crafted input.
 */
export function getEntitySchema(entity: string): StripeEntitySchema {
  if (!isValidStripeEntity(entity)) {
    throw new Error(
      `Stripe getEntitySchema: unknown entity '${entity}'. ` +
      `Supported: ${ENTITY_CATALOG.map((s) => s.entity.name).join(', ')}.`,
    );
  }
  const s = ENTITY_BY_NAME.get(entity)!;
  return {
    entity:         { ...s.entity },
    fields:         s.fields.map((f) => ({ ...f })),
    identityField:  s.identityField,
    requiredFields: [...s.requiredFields],
  };
}

// ────────────────────────────────────────────────────────────────────
// Auth + HTTP plumbing
// ────────────────────────────────────────────────────────────────────

/** Resolve secret key desde la credential. */
export function getSecretKey(creds: ServiceCredentials): string {
  return String(creds.secretKey || creds.apiKey || creds.token || '');
}

/** Resolve Connect account ID (opcional). */
export function getStripeAccount(creds: ServiceCredentials): string {
  return String(creds.stripeAccountId || creds.accountId || '');
}

/** Resolve API version pinning (default `2024-04-10`). */
export function getStripeVersion(creds: ServiceCredentials): string {
  const v = creds.apiVersion || creds.stripeVersion;
  if (typeof v === 'string' && isValidStripeVersion(v)) return v;
  return DEFAULT_STRIPE_VERSION;
}

/**
 * Build standard auth headers para Stripe REST endpoints.
 *
 * Standard: `Authorization`, `Stripe-Version`, `Accept`.
 * Optional: `Stripe-Account` (Connect platform mode), `Idempotency-Key`
 * (POST/PUT — caller passes vía `idempotencyKey` arg).
 */
export function stripeAuthHeaders(
  creds:           ServiceCredentials,
  idempotencyKey?: string,
): Record<string, string> {
  const h: Record<string, string> = {
    'Authorization': `Bearer ${getSecretKey(creds)}`,
    'Stripe-Version': getStripeVersion(creds),
    'Accept':         'application/json',
  };
  const account = getStripeAccount(creds);
  if (account) {
    h['Stripe-Account'] = account;
  }
  if (idempotencyKey) {
    h['Idempotency-Key'] = idempotencyKey;
  }
  return h;
}

/**
 * Internal helper — HTTP GET con retry + auth header. Defensive parsing
 * del response (Stripe error envelope: `{error: {type, message, code, param}}`).
 */
async function stripeFetch(
  path:  string,
  creds: ServiceCredentials,
  qs?:   string,
): Promise<any> {
  const key = getSecretKey(creds);
  if (!isValidSecretKey(key)) {
    throw new Error(`Stripe: invalid or missing secret key (expected sk_live_* or sk_test_*).`);
  }
  const account = getStripeAccount(creds);
  if (account && !isValidStripeAccount(account)) {
    throw new Error(`Stripe: invalid Stripe-Account header value '${account}' (expected acct_*).`);
  }

  const url = `${STRIPE_API_BASE}${path}${qs ? '?' + qs : ''}`;
  const res = await retryFetch(url, { headers: stripeAuthHeaders(creds) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = body?.error;
    const msg = err?.message || err?.code || `HTTP ${res.status}`;
    throw new Error(`Stripe API: ${msg}`);
  }
  return body;
}

// ────────────────────────────────────────────────────────────────────
// Public — getBalance (preflight + tenant metadata)
// ────────────────────────────────────────────────────────────────────

/**
 * Preflight + tenant metadata fetch. Calls `GET /v1/balance`, el
 * endpoint canónico para validar secret key + recuperar livemode flag.
 * Único capability async — single round-trip. Sin params.
 *
 * Used both por:
 *   · Tester preflight (Fase 21.5)
 *   · Wizard Phase B locator endpoint para inicializar account context
 *
 * Throws siempre que credentials son inválidas — NO devuelve null ni
 * recovers silently. Friendly error mapping en caller (tester).
 */
export async function getBalance(
  creds: ServiceCredentials,
): Promise<StripeBalanceInfo> {
  const key = getSecretKey(creds);
  if (!isValidSecretKey(key)) {
    throw new Error(`Stripe getBalance: invalid or missing secret key.`);
  }

  const body = await stripeFetch('/balance', creds);
  if (!body || typeof body !== 'object') {
    throw new Error('Stripe getBalance: response missing balance object.');
  }

  const inferred = inferEnvironmentFromKey(key) ?? 'live';
  const liveFlag = body.livemode === true;
  // Sanity check: livemode flag should match key prefix inference.
  // Mismatch suggests crafted/spoofed response — fail-loud.
  if (liveFlag !== (inferred === 'live')) {
    throw new Error(
      `Stripe getBalance: livemode mismatch — key suggests '${inferred}' but ` +
      `response.livemode=${liveFlag}. Possible spoofed response or key tampering.`,
    );
  }

  const parseLines = (raw: unknown): StripeBalanceLine[] => {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((l): l is { amount: unknown; currency: unknown } =>
        !!l && typeof l === 'object'
        && (typeof (l as any).amount === 'number')
        && (typeof (l as any).currency === 'string'),
      )
      .map((l) => ({
        amount:   Number((l as any).amount),
        currency: String((l as any).currency).toLowerCase(),
      }));
  };

  return {
    available:   parseLines(body.available),
    pending:     parseLines(body.pending),
    livemode:    liveFlag,
    environment: liveFlag ? 'live' : 'test',
  };
}
