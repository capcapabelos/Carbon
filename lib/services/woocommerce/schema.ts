// ═══════════════════════════════════════════════════════════════════
// lib/services/woocommerce/schema.ts — Fase 29.1
//
// Schema introspection layer para WooCommerce REST API v3
// (WordPress plugin REST endpoints, Basic auth con consumer_key:secret).
// Capabilities expuestas:
//
//   · listOperations()
//       Catálogo estático de las 13 ops handshake-driven (4 ops × 3
//       entities + 1 trigger). Sin HTTP — WC REST API endpoints son
//       catálogo cerrado por API version v3 (vs SQL INFORMATION_SCHEMA
//       dinámico, paridad con QB Fase 20.1 / Stripe Fase 21.1 entity-
//       catalog static pattern).
//
//   · getOperationSchema(opName)
//       Devuelve params tipados con WooCommerce native types resueltos +
//       required fields + identity capture mechanism. Catálogo hardcoded
//       desde woocommerce.github.io/woocommerce-rest-api-docs.
//
//   · getUpdateSchema()
//       Schema del payload Update inbound — 12 webhook topic types
//       (customer/product/order/coupon × created/updated/deleted),
//       consumido por trigger:webhook handshake adapter Fase 29.2.
//
//   · getStoreInfo(creds)
//       PREFLIGHT real — HTTP `GET /wp-json/wc/v3/system_status`. Devuelve
//       store info (environment.version/wp_version/home_url + theme +
//       active_plugins) + **store URL spoof detection** (5to spoof guard
//       del paradigm — paridad cross-fase 21.1 Stripe livemode + 22.1
//       Supabase host + 23.1 Telegram bot.id + 28.1 WhatsApp WABA).
//       Valida `response.environment.home_url === credential.url`
//       normalized post-fetch, throw `WooCommerceStoreUrlMismatchError`
//       on mismatch.
//
//   · isValidStoreUrl(url) / isValidWcEntityId(id) / isValidEmail(email)
//     / isValidSku(sku) / isValidWcStatus(status, kind)
//       Format validation helpers — store URL HTTP/HTTPS shape, entity IDs
//       numeric ≥1, RFC 5321 email, WC SKU loose alphanumeric, status
//       enum per kind (customer roles vs product statuses vs order statuses).
//
// Schema = Catálogo estático tipado
// ──────────────────────────────────
// WC REST API endpoints son schema FIXED por API version v3 — cada install
// (self-hosted WordPress) expone los mismos endpoints. Custom fields
// (`meta_data` array) son user-provided dinámicos. Hardcode 3 entities ×
// ~20-50 fields each desde docs (https://woocommerce.github.io/woocommerce
// -rest-api-docs/#customers/products/orders).
//
// Categoría arquitectónica "E-commerce REST" — primer service del paradigm
// e-commerce, paridad QuickBooks accounting/Stripe payment ENTITY-catalog.
//
// Diferenciadores únicos vs peers entity-catalog (QB/Stripe)
// ──────────────────────────────────────────────────────────
//   · **Self-hosted per-tenant** — cada WC install es URL única (vs SaaS
//     multi-tenant Stripe/QB). URL ES el tenant scope; spoof detection
//     valida store URL echo.
//   · **Auth Basic** (consumer_key:consumer_secret pre-generated en WC
//     admin) o query string fallback (HTTP no-SSL legacy edge case).
//     NOT OAuth — manual rotation paridad Stripe secret key + WhatsApp
//     app secret.
//   · **Page-based pagination** con `X-WP-Total`/`X-WP-TotalPages`
//     response headers (vs Supabase Range header / Stripe cursor-based /
//     QB STARTPOSITION). Cursor `{p, l, s: 'woocommerce'}` JSON-encoded
//     desde día 1 (lección 15.6 M.4).
//   · **Identity Path A** numeric integer (`response.id` = wp_post_id
//     underneath, vs Stripe `cus_*`/`ch_*` opaque strings).
//   · **Webhook signature** `X-WC-Webhook-Signature` HMAC-SHA256 base64
//     (vs Meta hex). Reusable cross-WordPress (Shopify/Magento future).
//
// Native types (WooCommerce type system) — 35 tipos
// ──────────────────────────────────────────────────
//   System (3):       Method, StoreUrl, Limit
//   Identifier (6):   WCEntityId, CustomerId, ProductId, OrderId,
//                     VariationId, MetaId
//   Money (3):        Price, Currency, Tax
//   Address (5):      Street, City, State, Postcode, Country
//   Contact (3):      Email, Phone, Username
//   Product-spec (5): Sku, Slug, Image, Category, Tag
//   Order-spec (4):   LineItem, Coupon, ShippingLine, FeeLine
//   Status (3):       CustomerRole, ProductStatus, OrderStatus
//   Content (3):      Text, Bool, MetaData
//
// Auth (paridad executor + tester)
// ────────────────────────────────
//   · `creds.consumerKey` — WC REST API consumer key (`ck_*`).
//     Pre-generated en WP admin > WooCommerce > Settings > Advanced >
//     REST API. Format-validated `^ck_[a-f0-9]+$`.
//   · `creds.consumerSecret` — secret pair (`cs_*`).
//   · `creds.url` — store URL (HTTPS recommended, HTTP fallback con
//     `includeCredentialsInQuery=true` para sites no-SSL).
//   · `creds.includeCredentialsInQuery` — boolean (default Basic auth);
//     true = query string (legacy HTTP-only sites).
//   · `creds.webhookSecret` — opcional para signature verification
//     (consumed by trigger adapter Fase 29.5).
//   · `creds.apiVersion` — opcional pinning (default `wc/v3`).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const WC = 'woocommerce:';
export const WOOCOMMERCE_API_VERSION = 'wc/v3';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export type WooCommerceOperationName =
  // Customer (4)
  | 'customer:create' | 'customer:update' | 'customer:get' | 'customer:getAll'
  // Product (4)
  | 'product:create'  | 'product:update'  | 'product:get'  | 'product:getAll'
  // Order (4)
  | 'order:create'    | 'order:update'    | 'order:get'    | 'order:getAll'
  // Trigger (1)
  | 'trigger:webhook';

export type WooCommerceNativeType =
  // System (3)
  | 'Method' | 'StoreUrl' | 'Limit'
  // Identifier (6)
  | 'WCEntityId' | 'CustomerId' | 'ProductId' | 'OrderId' | 'VariationId' | 'MetaId'
  // Money (3)
  | 'Price' | 'Currency' | 'Tax'
  // Address (5)
  | 'Street' | 'City' | 'State' | 'Postcode' | 'Country'
  // Contact (3)
  | 'Email' | 'Phone' | 'Username'
  // Product-specific (5)
  | 'Sku' | 'Slug' | 'Image' | 'Category' | 'Tag'
  // Order-specific (4)
  | 'LineItem' | 'Coupon' | 'ShippingLine' | 'FeeLine'
  // Status (3)
  | 'CustomerRole' | 'ProductStatus' | 'OrderStatus'
  // Content (3)
  | 'Text' | 'Bool' | 'MetaData';

export type WooCommerceWebhookTopic =
  | 'customer.created' | 'customer.updated' | 'customer.deleted'
  | 'product.created'  | 'product.updated'  | 'product.deleted'
  | 'order.created'    | 'order.updated'    | 'order.deleted'
  | 'coupon.created'   | 'coupon.updated'   | 'coupon.deleted'
  | 'unknown';

// WC status enums (per Meta docs)
export const CUSTOMER_ROLES: ReadonlyArray<string> = [
  'customer', 'shop_manager', 'administrator', 'editor', 'author', 'contributor', 'subscriber',
];
export const PRODUCT_STATUSES: ReadonlyArray<string> = ['draft', 'pending', 'private', 'publish'];
export const ORDER_STATUSES: ReadonlyArray<string> = [
  'pending', 'processing', 'on-hold', 'completed', 'cancelled', 'refunded', 'failed', 'trash',
];

export interface WooCommerceFieldDescriptor {
  /** Field key as exposed in API request body (snake_case from WC API). */
  name:           string;
  /** WC native type (whatsapp-style namespaced). */
  nativeType:     WooCommerceNativeType;
  /** True if required for the operation. */
  required:       boolean;
  /** Allowed values for Enum-like types (ProductStatus, OrderStatus, etc.). */
  enumValues?:    ReadonlyArray<string>;
  /** Max length when applicable. */
  maxLength?:     number;
  /** User-facing description (shown in UI). */
  description:    string;
}

export interface WooCommerceOperationSchema {
  name:                WooCommerceOperationName;
  /** WC REST endpoint path template. Verb-resource shape (`/customers`,
   *  `/customers/{id}`, etc.). */
  endpointPath:        string;
  httpMethod:          'POST' | 'GET' | 'PUT' | 'DELETE';
  resource:            string;
  operation:           string;
  /** Recommended contract (sync con backend ACTION_PROFILES Fase 29.2). */
  contract:            'reciprocal' | 'outbound' | 'inbound';
  /** Identity capture mechanism (`response.id` numeric). */
  identityCapture:     'response.id' | 'composite.update' | 'none';
  hasInbound:          boolean;
  hasOutbound:         boolean;
  fields:              ReadonlyArray<WooCommerceFieldDescriptor>;
}

export interface WooCommerceStoreInfo {
  /** Environment metadata (WC version, WP version, PHP, home URL — subject of spoof detection). */
  environment: {
    version:    string;
    wp_version: string;
    home_url:   string;
    php_version?: string;
  };
  /** Active theme info (informational). */
  theme?: {
    name?:    string;
    version?: string;
  };
  /** Active plugins count (informational). */
  active_plugins?: unknown[];
}

// ────────────────────────────────────────────────────────────────────
// Errors
// ────────────────────────────────────────────────────────────────────

export class WooCommerceStoreUrlMismatchError extends Error {
  constructor(
    public readonly credsUrl:    string,
    public readonly responseUrl: string,
  ) {
    super(
      `WooCommerce store URL mismatch: credential=${credsUrl} ` +
      `vs response.environment.home_url=${responseUrl} ` +
      `(possible cross-tenant response intercept or credential tampering)`,
    );
    this.name = 'WooCommerceStoreUrlMismatchError';
  }
}

export class WooCommerceApiError extends Error {
  constructor(
    public readonly status:    number,
    public readonly message:   string,
    public readonly errorCode?: string,
    public readonly errorData?: unknown,
  ) {
    super(`WooCommerce API ${status}: ${message}`);
    this.name = 'WooCommerceApiError';
  }
}

// ────────────────────────────────────────────────────────────────────
// Format validation helpers
// ────────────────────────────────────────────────────────────────────

/**
 * Store URL — HTTP/HTTPS, no path, optional port. Trailing slash stripped
 * before normalize. Defensive: 4-512 chars total, must start with http://
 * or https://.
 */
const STORE_URL_RE = /^https?:\/\/[a-zA-Z0-9.\-_]+(:\d{1,5})?(\/.*)?$/;

export function isValidStoreUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.length < 8 || trimmed.length > 512) return false;
  return STORE_URL_RE.test(trimmed);
}

/**
 * Normalize store URL — strip trailing slash, lowercase scheme + host
 * (path case-preserved). Used by spoof detection to compare creds.url
 * vs response.environment.home_url.
 */
export function normalizeStoreUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    // lowercase scheme + host; preserve path case
    return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${u.pathname.replace(/\/$/, '')}${u.search}`;
  } catch {
    return trimmed.toLowerCase();
  }
}

/**
 * WC entity ID — positive integer (wp_post_id underneath). Numeric or
 * string-numeric accepted defensively.
 */
export function isValidWcEntityId(id: unknown): id is string | number {
  if (typeof id === 'number') return Number.isInteger(id) && id >= 1;
  if (typeof id === 'string') return /^[1-9]\d*$/.test(id.trim());
  return false;
}

/**
 * RFC 5321 simplified email — local@domain, allow most printable ASCII
 * in local part, dot-separated domain with TLD ≥2 chars. Defensive ≤320 chars.
 */
const EMAIL_RE = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;

export function isValidEmail(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (trimmed.length === 0 || trimmed.length > 320) return false;
  return EMAIL_RE.test(trimmed);
}

/**
 * WC SKU — loose alphanumeric + hyphen + underscore + dot, 1-100 chars.
 * Real SKUs vary widely (vendor-specific) so accept conservatively.
 */
const SKU_RE = /^[A-Za-z0-9._\-]{1,100}$/;

export function isValidSku(sku: unknown): sku is string {
  if (typeof sku !== 'string') return false;
  return SKU_RE.test(sku.trim());
}

/**
 * Validate WC consumer_key shape — `ck_<32+ hex chars>` per WC spec.
 * Defensive accept ck_ prefix + 16-128 hex chars (some sites use
 * shorter keys in dev).
 */
const CONSUMER_KEY_RE = /^ck_[a-f0-9]{16,128}$/i;

export function isValidConsumerKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  return CONSUMER_KEY_RE.test(key.trim());
}

const CONSUMER_SECRET_RE = /^cs_[a-f0-9]{16,128}$/i;

export function isValidConsumerSecret(secret: unknown): secret is string {
  if (typeof secret !== 'string') return false;
  return CONSUMER_SECRET_RE.test(secret.trim());
}

/**
 * Status enum validators per kind. Loose case-insensitive match para
 * forgiveness en static UI bindings.
 */
export function isValidWcStatus(
  value:  unknown,
  kind:   'customer' | 'product' | 'order',
): value is string {
  if (typeof value !== 'string') return false;
  const v = value.trim().toLowerCase();
  if (kind === 'customer') return CUSTOMER_ROLES.includes(v);
  if (kind === 'product')  return PRODUCT_STATUSES.includes(v);
  if (kind === 'order')    return ORDER_STATUSES.includes(v);
  return false;
}

// ────────────────────────────────────────────────────────────────────
// Catalog — 13 handshake operations
// ────────────────────────────────────────────────────────────────────

function field(
  name:        string,
  nativeType:  WooCommerceNativeType,
  required:    boolean,
  description: string,
  extra:       Partial<Pick<WooCommerceFieldDescriptor, 'enumValues' | 'maxLength'>> = {},
): WooCommerceFieldDescriptor {
  return { name, nativeType, required, description, ...extra };
}

// ── Customer fields ──
const CUSTOMER_CREATE_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('email', 'Email', true,
    'Customer email — RFC 5321 format, ≤320 chars. WP unique per-store.',
    { maxLength: 320 }),
  field('first_name', 'Text', false, 'Customer first name.', { maxLength: 100 }),
  field('last_name',  'Text', false, 'Customer last name.',  { maxLength: 100 }),
  field('username',   'Username', false,
    'WP username — generated from email if omitted. Unique per-store.',
    { maxLength: 60 }),
  field('password',   'Text', false,
    'Customer account password (write-only, not returned in responses). ≥6 chars recommended.',
    { maxLength: 256 }),
  field('role', 'CustomerRole', false,
    'WP role — defaults to "customer". Other roles require admin privileges.',
    { enumValues: CUSTOMER_ROLES }),
  field('billing',  'MetaData', false,
    'Billing address object — {first_name, last_name, company, address_1, address_2, city, state, postcode, country, email, phone}.'),
  field('shipping', 'MetaData', false,
    'Shipping address object — same shape as billing.'),
  field('meta_data', 'MetaData', false,
    'Array of {key, value} custom fields (WP post_meta).'),
];

const CUSTOMER_UPDATE_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('id', 'CustomerId', true, 'Customer ID to update — wp_user_id.'),
  ...CUSTOMER_CREATE_FIELDS.filter((f) => f.name !== 'email').map((f) => ({ ...f, required: false })),
  // email is optional on update
  field('email', 'Email', false, 'Update email — RFC 5321 format.', { maxLength: 320 }),
];

const CUSTOMER_GET_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('id', 'CustomerId', true, 'Customer ID — wp_user_id.'),
];

const CUSTOMER_GET_ALL_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('per_page', 'Limit', false, 'Items per page (1-100, default 10).'),
  field('page', 'Limit', false, 'Page number (1-indexed, default 1).'),
  field('search', 'Text', false, 'Search keyword (matches email/name/username).'),
  field('email',  'Email', false, 'Filter by exact email.'),
  field('role',   'CustomerRole', false, 'Filter by role.', { enumValues: [...CUSTOMER_ROLES, 'all'] }),
  field('orderby', 'Text', false,
    'Sort attribute — id/include/name/registered_date/email.',
    { enumValues: ['id', 'include', 'name', 'registered_date'] }),
  field('order',   'Text', false, 'Sort direction.', { enumValues: ['asc', 'desc'] }),
];

// ── Product fields ──
const PRODUCT_CREATE_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('name', 'Text', true,
    'Product name — primary catalog field (≤200 chars typical).', { maxLength: 200 }),
  field('slug', 'Slug', false,
    'URL slug — auto-generated from name if omitted. Lowercase, hyphenated.',
    { maxLength: 200 }),
  field('type', 'Text', false,
    'Product type — simple/grouped/external/variable. Default "simple".',
    { enumValues: ['simple', 'grouped', 'external', 'variable'] }),
  field('status', 'ProductStatus', false,
    'Publication status. Default "publish".',
    { enumValues: PRODUCT_STATUSES }),
  field('description',       'Text', false, 'Long description (HTML allowed).'),
  field('short_description', 'Text', false, 'Excerpt (HTML allowed).'),
  field('sku', 'Sku', false,
    'Unique stock keeping unit (max 100 chars). Recommended for inventory tracking.',
    { maxLength: 100 }),
  field('regular_price', 'Price', false, 'Regular price as decimal string (e.g. "19.99").'),
  field('sale_price',    'Price', false, 'Sale price as decimal string.'),
  field('manage_stock',  'Bool',  false, 'Toggle inventory tracking.'),
  field('stock_quantity', 'Limit', false, 'Inventory count (when manage_stock=true).'),
  field('weight',         'Text', false, 'Product weight (units per WP settings).'),
  field('dimensions', 'MetaData', false,
    'Dimensions object — {length, width, height} as decimal strings.'),
  field('categories', 'Category', false, 'Array of {id} category references.'),
  field('tags',       'Tag', false,      'Array of {id} or {name} tag references.'),
  field('images',     'Image', false,    'Array of {src, name, alt} image objects.'),
  field('attributes', 'MetaData', false,
    'Array of attribute objects — {id, name, options[], variation, visible}.'),
  field('meta_data', 'MetaData', false, 'Array of {key, value} custom fields.'),
];

const PRODUCT_UPDATE_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('id', 'ProductId', true, 'Product ID to update — wp_post_id.'),
  ...PRODUCT_CREATE_FIELDS.map((f) => ({ ...f, required: false })),
];

const PRODUCT_GET_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('id', 'ProductId', true, 'Product ID.'),
];

const PRODUCT_GET_ALL_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('per_page', 'Limit', false, 'Items per page (1-100).'),
  field('page',     'Limit', false, 'Page number (1-indexed).'),
  field('search',   'Text', false, 'Search keyword.'),
  field('status',   'ProductStatus', false, 'Filter by status.',
    { enumValues: [...PRODUCT_STATUSES, 'any'] }),
  field('sku',      'Sku', false, 'Filter by exact SKU.'),
  field('category', 'Category', false, 'Filter by category id (numeric string).'),
  field('tag',      'Tag', false, 'Filter by tag id.'),
  field('orderby',  'Text', false, 'Sort attribute.',
    { enumValues: ['date', 'id', 'include', 'title', 'slug', 'price', 'popularity', 'rating'] }),
  field('order',    'Text', false, 'Sort direction.', { enumValues: ['asc', 'desc'] }),
];

// ── Order fields ──
const ORDER_CREATE_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('customer_id', 'CustomerId', false,
    'Customer ID (0 for guest orders).'),
  field('status', 'OrderStatus', false,
    'Order status. Default "pending".',
    { enumValues: ORDER_STATUSES }),
  field('currency', 'Currency', false,
    'ISO 4217 currency code (e.g. USD, EUR). Defaults to store currency.'),
  field('payment_method',       'Text', false, 'Payment method ID (e.g. "bacs", "stripe").'),
  field('payment_method_title', 'Text', false, 'Payment method human-readable title.'),
  field('set_paid', 'Bool', false,
    'Mark order paid post-create (sets transaction date).'),
  field('billing',  'MetaData', false, 'Billing address — same shape as customer.billing.'),
  field('shipping', 'MetaData', false, 'Shipping address — same shape as customer.shipping.'),
  field('line_items', 'LineItem', true,
    'Array of {product_id, variation_id?, quantity, subtotal?, total?, meta_data?}. ' +
    'Connects order to products (REL→Product). Required for non-empty orders.'),
  field('shipping_lines', 'ShippingLine', false,
    'Array of {method_id, method_title, total} shipping cost lines.'),
  field('fee_lines',     'FeeLine', false,
    'Array of {name, total, tax_class?} fee lines.'),
  field('coupon_lines',  'Coupon', false,
    'Array of {code} applied coupons — WC validates server-side.'),
  field('customer_note', 'Text',   false, 'Customer-facing note.'),
  field('meta_data', 'MetaData', false, 'Array of {key, value} custom fields.'),
];

const ORDER_UPDATE_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('id', 'OrderId', true, 'Order ID to update — wp_post_id.'),
  ...ORDER_CREATE_FIELDS.filter((f) => f.name !== 'line_items').map((f) => ({ ...f, required: false })),
  // line_items optional on update (typically status changes only)
  field('line_items', 'LineItem', false,
    'Array of line items — adding requires existing-order context. Status changes typically don\'t modify lines.'),
];

const ORDER_GET_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('id', 'OrderId', true, 'Order ID.'),
];

const ORDER_GET_ALL_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  field('per_page', 'Limit', false, 'Items per page (1-100).'),
  field('page',     'Limit', false, 'Page number (1-indexed).'),
  field('search',   'Text', false, 'Search keyword (order_key/customer name).'),
  field('status',   'OrderStatus', false, 'Filter by status.',
    { enumValues: [...ORDER_STATUSES, 'any'] }),
  field('customer', 'CustomerId', false, 'Filter by customer ID.'),
  field('product',  'ProductId', false,  'Filter by product ID (orders containing the product).'),
  field('after',    'Text', false, 'ISO 8601 datetime — orders created after.'),
  field('before',   'Text', false, 'ISO 8601 datetime — orders created before.'),
  field('orderby',  'Text', false, 'Sort attribute.',
    { enumValues: ['date', 'id', 'include', 'title', 'slug'] }),
  field('order',    'Text', false, 'Sort direction.', { enumValues: ['asc', 'desc'] }),
];

// ── Webhook fields ──
const WEBHOOK_FIELDS: ReadonlyArray<WooCommerceFieldDescriptor> = [
  // trigger:webhook is INBOUND — fields surfaced by the parser from
  // WC webhook payload + headers (X-WC-Webhook-Topic discriminates entity+action)
  field('topic',    'Text', true,
    'Webhook topic (e.g. "order.updated") — discriminates entity + lifecycle action.'),
  field('entity',   'Text', true,
    'Resource entity — customer/product/order/coupon (parsed from topic).'),
  field('action',   'Text', true,
    'Lifecycle action — created/updated/deleted (parsed from topic).'),
  field('id',       'WCEntityId', false,
    'Entity ID from webhook payload — numeric integer (wp_post_id).'),
  field('source',   'StoreUrl', false,
    'Source store URL (X-WC-Webhook-Source header) for cross-tenant audit.'),
  field('signature', 'Text', false,
    'X-WC-Webhook-Signature header — HMAC-SHA256 base64 of body con webhook.secret.'),
  field('delivery_id', 'Text', false,
    'X-WC-Webhook-Delivery-ID header — UUID per delivery for idempotency.'),
];

const OPERATION_CATALOG: Readonly<Record<WooCommerceOperationName, WooCommerceOperationSchema>> = {
  // Customer
  'customer:create': {
    name: 'customer:create', endpointPath: '/customers', httpMethod: 'POST',
    resource: 'customer', operation: 'create', contract: 'reciprocal',
    identityCapture: 'response.id',
    hasInbound: true, hasOutbound: true,
    fields: CUSTOMER_CREATE_FIELDS,
  },
  'customer:update': {
    name: 'customer:update', endpointPath: '/customers/{id}', httpMethod: 'PUT',
    resource: 'customer', operation: 'update', contract: 'reciprocal',
    identityCapture: 'response.id',
    hasInbound: true, hasOutbound: true,
    fields: CUSTOMER_UPDATE_FIELDS,
  },
  'customer:get': {
    name: 'customer:get', endpointPath: '/customers/{id}', httpMethod: 'GET',
    resource: 'customer', operation: 'get', contract: 'inbound',
    identityCapture: 'none',
    hasInbound: true, hasOutbound: false,
    fields: CUSTOMER_GET_FIELDS,
  },
  'customer:getAll': {
    name: 'customer:getAll', endpointPath: '/customers', httpMethod: 'GET',
    resource: 'customer', operation: 'getAll', contract: 'inbound',
    identityCapture: 'none',
    hasInbound: true, hasOutbound: false,
    fields: CUSTOMER_GET_ALL_FIELDS,
  },
  // Product
  'product:create': {
    name: 'product:create', endpointPath: '/products', httpMethod: 'POST',
    resource: 'product', operation: 'create', contract: 'reciprocal',
    identityCapture: 'response.id',
    hasInbound: true, hasOutbound: true,
    fields: PRODUCT_CREATE_FIELDS,
  },
  'product:update': {
    name: 'product:update', endpointPath: '/products/{id}', httpMethod: 'PUT',
    resource: 'product', operation: 'update', contract: 'reciprocal',
    identityCapture: 'response.id',
    hasInbound: true, hasOutbound: true,
    fields: PRODUCT_UPDATE_FIELDS,
  },
  'product:get': {
    name: 'product:get', endpointPath: '/products/{id}', httpMethod: 'GET',
    resource: 'product', operation: 'get', contract: 'inbound',
    identityCapture: 'none',
    hasInbound: true, hasOutbound: false,
    fields: PRODUCT_GET_FIELDS,
  },
  'product:getAll': {
    name: 'product:getAll', endpointPath: '/products', httpMethod: 'GET',
    resource: 'product', operation: 'getAll', contract: 'inbound',
    identityCapture: 'none',
    hasInbound: true, hasOutbound: false,
    fields: PRODUCT_GET_ALL_FIELDS,
  },
  // Order
  'order:create': {
    name: 'order:create', endpointPath: '/orders', httpMethod: 'POST',
    resource: 'order', operation: 'create', contract: 'reciprocal',
    identityCapture: 'response.id',
    hasInbound: true, hasOutbound: true,
    fields: ORDER_CREATE_FIELDS,
  },
  'order:update': {
    name: 'order:update', endpointPath: '/orders/{id}', httpMethod: 'PUT',
    resource: 'order', operation: 'update', contract: 'reciprocal',
    identityCapture: 'response.id',
    hasInbound: true, hasOutbound: true,
    fields: ORDER_UPDATE_FIELDS,
  },
  'order:get': {
    name: 'order:get', endpointPath: '/orders/{id}', httpMethod: 'GET',
    resource: 'order', operation: 'get', contract: 'inbound',
    identityCapture: 'none',
    hasInbound: true, hasOutbound: false,
    fields: ORDER_GET_FIELDS,
  },
  'order:getAll': {
    name: 'order:getAll', endpointPath: '/orders', httpMethod: 'GET',
    resource: 'order', operation: 'getAll', contract: 'inbound',
    identityCapture: 'none',
    hasInbound: true, hasOutbound: false,
    fields: ORDER_GET_ALL_FIELDS,
  },
  // Trigger
  'trigger:webhook': {
    name: 'trigger:webhook', endpointPath: '/webhook', httpMethod: 'POST',
    resource: 'trigger', operation: 'webhook', contract: 'inbound',
    identityCapture: 'composite.update',
    hasInbound: true, hasOutbound: false,
    fields: WEBHOOK_FIELDS,
  },
};

/**
 * List the 13 handshake-driven operations + 1 trigger. Sin HTTP — catálogo estático.
 */
export function listOperations(): WooCommerceOperationSchema[] {
  return Object.values(OPERATION_CATALOG).map((op) => ({ ...op }));
}

export function getOperationSchema(opName: string): WooCommerceOperationSchema {
  const op = OPERATION_CATALOG[opName as WooCommerceOperationName];
  if (!op) {
    throw new Error(
      `WooCommerce getOperationSchema: unknown operation '${opName}'. ` +
      `Supported: ${Object.keys(OPERATION_CATALOG).join(', ')}.`,
    );
  }
  return { ...op };
}

export function isValidWooCommerceOperation(opName: string): boolean {
  return opName in OPERATION_CATALOG;
}

// ────────────────────────────────────────────────────────────────────
// Update payload schema (trigger:webhook inbound parser)
// ────────────────────────────────────────────────────────────────────

export const WEBHOOK_TOPICS: ReadonlyArray<Exclude<WooCommerceWebhookTopic, 'unknown'>> = [
  'customer.created', 'customer.updated', 'customer.deleted',
  'product.created',  'product.updated',  'product.deleted',
  'order.created',    'order.updated',    'order.deleted',
  'coupon.created',   'coupon.updated',   'coupon.deleted',
];

export interface WooCommerceUpdateSchema {
  /** All 12 webhook topics declared by WC REST API. */
  topics:     ReadonlyArray<Exclude<WooCommerceWebhookTopic, 'unknown'>>;
  /** Entity sub-types (4: customer/product/order/coupon). */
  entities:   ReadonlyArray<string>;
  /** Lifecycle actions (3: created/updated/deleted). */
  actions:    ReadonlyArray<string>;
  /** Fields the adapter parser will surface for the OT inbound bindings. */
  flatFields: ReadonlyArray<WooCommerceFieldDescriptor>;
}

export function getUpdateSchema(): WooCommerceUpdateSchema {
  return {
    topics: WEBHOOK_TOPICS,
    entities: ['customer', 'product', 'order', 'coupon'],
    actions:  ['created', 'updated', 'deleted'],
    flatFields: WEBHOOK_FIELDS,
  };
}

/**
 * Discriminate WC webhook topic from header value (`X-WC-Webhook-Topic`).
 * Returns 'unknown' for unrecognized topics (defensive — Meta may add new
 * lifecycle events future).
 */
export function discriminateWebhookTopic(topic: unknown): WooCommerceWebhookTopic {
  if (typeof topic !== 'string') return 'unknown';
  const t = topic.trim().toLowerCase();
  if ((WEBHOOK_TOPICS as ReadonlyArray<string>).includes(t)) {
    return t as WooCommerceWebhookTopic;
  }
  return 'unknown';
}

/**
 * Parse webhook topic into {entity, action} tuple. Returns null when topic
 * malformed.
 *
 * Examples:
 *   'order.updated' → {entity: 'order', action: 'updated'}
 *   'product.created' → {entity: 'product', action: 'created'}
 *   'unknown.foo' → null (not in WEBHOOK_TOPICS)
 */
export function parseWebhookTopic(topic: unknown): { entity: string; action: string } | null {
  const discriminated = discriminateWebhookTopic(topic);
  if (discriminated === 'unknown') return null;
  const [entity, action] = discriminated.split('.');
  if (!entity || !action) return null;
  return { entity, action };
}

// ────────────────────────────────────────────────────────────────────
// Native type catalog — for adapter nativeTypeToCanonical mapping
// ────────────────────────────────────────────────────────────────────

/**
 * WooCommerce native types listing (for backend adapter `nativeTypes()`
 * introspection). Each entry namespaced `woocommerce:<TypeName>`. 35 total.
 */
export function listNativeTypes(): ReadonlyArray<{ nativeType: string; canonical: string }> {
  return [
    // System (3)
    { nativeType: `${WC}Method`,        canonical: 'String'  },
    { nativeType: `${WC}StoreUrl`,      canonical: 'URL'     },
    { nativeType: `${WC}Limit`,         canonical: 'Integer' },
    // Identifier (6)
    { nativeType: `${WC}WCEntityId`,    canonical: 'Long'    },
    { nativeType: `${WC}CustomerId`,    canonical: 'Long'    },
    { nativeType: `${WC}ProductId`,     canonical: 'Long'    },
    { nativeType: `${WC}OrderId`,       canonical: 'Long'    },
    { nativeType: `${WC}VariationId`,   canonical: 'Long'    },
    { nativeType: `${WC}MetaId`,        canonical: 'Long'    },
    // Money (3)
    { nativeType: `${WC}Price`,         canonical: 'String'  },  // decimal as string per WC convention
    { nativeType: `${WC}Currency`,      canonical: 'String'  },  // ISO 4217 3-char
    { nativeType: `${WC}Tax`,           canonical: 'String'  },  // decimal as string
    // Address (5)
    { nativeType: `${WC}Street`,        canonical: 'String'  },
    { nativeType: `${WC}City`,          canonical: 'String'  },
    { nativeType: `${WC}State`,         canonical: 'String'  },
    { nativeType: `${WC}Postcode`,      canonical: 'String'  },
    { nativeType: `${WC}Country`,       canonical: 'String'  },  // ISO 3166-1 alpha-2
    // Contact (3)
    { nativeType: `${WC}Email`,         canonical: 'String'  },
    { nativeType: `${WC}Phone`,         canonical: 'String'  },
    { nativeType: `${WC}Username`,      canonical: 'String'  },
    // Product-specific (5)
    { nativeType: `${WC}Sku`,           canonical: 'String'  },
    { nativeType: `${WC}Slug`,          canonical: 'String'  },
    { nativeType: `${WC}Image`,         canonical: 'Object'  },
    { nativeType: `${WC}Category`,      canonical: 'Object'  },
    { nativeType: `${WC}Tag`,           canonical: 'Object'  },
    // Order-specific (4)
    { nativeType: `${WC}LineItem`,      canonical: 'Object'  },
    { nativeType: `${WC}Coupon`,        canonical: 'Object'  },
    { nativeType: `${WC}ShippingLine`,  canonical: 'Object'  },
    { nativeType: `${WC}FeeLine`,       canonical: 'Object'  },
    // Status (3)
    { nativeType: `${WC}CustomerRole`,  canonical: 'Enum'    },
    { nativeType: `${WC}ProductStatus`, canonical: 'Enum'    },
    { nativeType: `${WC}OrderStatus`,   canonical: 'Enum'    },
    // Content (3)
    { nativeType: `${WC}Text`,          canonical: 'Text'    },
    { nativeType: `${WC}Bool`,          canonical: 'Boolean' },
    { nativeType: `${WC}MetaData`,      canonical: 'Object'  },
  ];
}

// ────────────────────────────────────────────────────────────────────
// Auth helpers
// ────────────────────────────────────────────────────────────────────

function getStoreUrl(creds: ServiceCredentials): string {
  return String(creds.url || creds.siteUrl || '').trim().replace(/\/+$/, '');
}

function getConsumerKey(creds: ServiceCredentials): string {
  return String(creds.consumerKey || '').trim();
}

function getConsumerSecret(creds: ServiceCredentials): string {
  return String(creds.consumerSecret || '').trim();
}

function getApiVersion(creds: ServiceCredentials): string {
  const raw = String(creds.apiVersion || WOOCOMMERCE_API_VERSION).trim();
  return /^wc\/v\d+$/.test(raw) ? raw : WOOCOMMERCE_API_VERSION;
}

function buildUrl(creds: ServiceCredentials, path: string): string {
  const base = getStoreUrl(creds);
  const ver  = getApiVersion(creds);
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}/wp-json/${ver}${cleanPath}`;
}

function buildAuthHeaders(creds: ServiceCredentials): Record<string, string> {
  const key    = getConsumerKey(creds);
  const secret = getConsumerSecret(creds);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!creds.includeCredentialsInQuery) {
    const encoded = Buffer.from(`${key}:${secret}`).toString('base64');
    headers.Authorization = `Basic ${encoded}`;
  }
  return headers;
}

function maybeAppendQueryAuth(creds: ServiceCredentials, urlWithQs: string): string {
  if (!creds.includeCredentialsInQuery) return urlWithQs;
  const sep = urlWithQs.includes('?') ? '&' : '?';
  const key    = encodeURIComponent(getConsumerKey(creds));
  const secret = encodeURIComponent(getConsumerSecret(creds));
  return `${urlWithQs}${sep}consumer_key=${key}&consumer_secret=${secret}`;
}

// ────────────────────────────────────────────────────────────────────
// Public — getStoreInfo (preflight + spoof detection)
// ────────────────────────────────────────────────────────────────────

/**
 * Fetch store metadata from `/wp-json/wc/v3/system_status`. Dual purpose:
 *   1. Validate consumer_key/secret pair authenticity (401 if invalid).
 *   2. **Store URL spoof detection** — `response.environment.home_url`
 *      normalized echo must match `creds.url` normalized. Mismatch →
 *      throw `WooCommerceStoreUrlMismatchError` (cross-tenant abuse
 *      defense — paridad cross-fase: Telegram bot.id Fase 23.1, Stripe
 *      livemode 21.1, Supabase host 22.1, WhatsApp WABA 28.1 — 5to spoof
 *      guard del paradigm).
 *
 * Throws:
 *   · Generic Error si format invalid o credential incomplete
 *   · `WooCommerceApiError(status, message, errorCode?, errorData?)`
 *     for 4xx/5xx
 *   · `WooCommerceStoreUrlMismatchError(credsUrl, responseUrl)` cuando spoof
 */
export async function getStoreInfo(creds: ServiceCredentials): Promise<WooCommerceStoreInfo> {
  const storeUrl = getStoreUrl(creds);
  if (!storeUrl) {
    throw new Error('WooCommerce getStoreInfo: store URL is required');
  }
  if (!isValidStoreUrl(storeUrl)) {
    throw new Error(
      `WooCommerce getStoreInfo: store URL format invalid (expected http(s)://host[:port][/path], got "${storeUrl}")`,
    );
  }
  const consumerKey    = getConsumerKey(creds);
  const consumerSecret = getConsumerSecret(creds);
  if (!consumerKey || !consumerSecret) {
    throw new Error('WooCommerce getStoreInfo: consumerKey and consumerSecret are required');
  }

  let url = buildUrl(creds, '/system_status');
  url = maybeAppendQueryAuth(creds, url);
  const headers = buildAuthHeaders(creds);

  const res = await retryFetch(url, { method: 'GET', headers });

  let body: any;
  try {
    body = await res.json();
  } catch (err) {
    throw new WooCommerceApiError(
      res.status,
      `invalid JSON response — ${(err as Error).message}`,
    );
  }

  if (!res.ok) {
    throw new WooCommerceApiError(
      res.status,
      String(body?.message ?? `HTTP ${res.status}`),
      typeof body?.code === 'string' ? body.code : undefined,
      body?.data,
    );
  }

  const info = body as WooCommerceStoreInfo;
  const homeUrl = info?.environment?.home_url;
  if (typeof homeUrl !== 'string' || !homeUrl.trim()) {
    throw new WooCommerceApiError(res.status, 'getStoreInfo response missing environment.home_url');
  }

  // Spoof detection — credential URL must match response.environment.home_url
  const credsUrlNorm = normalizeStoreUrl(storeUrl);
  const respUrlNorm  = normalizeStoreUrl(homeUrl);
  if (credsUrlNorm !== respUrlNorm) {
    throw new WooCommerceStoreUrlMismatchError(credsUrlNorm, respUrlNorm);
  }

  return info;
}

// ────────────────────────────────────────────────────────────────────
// Re-exports útiles para Fase 29.2 adapter + tester
// ────────────────────────────────────────────────────────────────────

export {
  getStoreUrl, getConsumerKey, getConsumerSecret, getApiVersion,
  buildUrl, buildAuthHeaders, maybeAppendQueryAuth,
};
