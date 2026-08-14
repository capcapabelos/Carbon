// app/(app)/[slug]/catalog/seedData.ts
// Static, invented client-only catalog — three plausible databases
// (e-commerce, marketing analytics, finance) built purely from general
// data-catalog domain knowledge, not from any real schema in this repo.
// Nothing here is fetched, queried, or persisted.

import type { CatalogColumn, CatalogDatabase, CatalogSampleRow, CatalogTable, CatalogTagDef, GovernanceStatus, TableKind, TagAssignee } from './types';

// ── Column builder ──────────────────────────────────────────────────────

type ColumnSpec = {
  name: string;
  dataType: string;
  nullable?: boolean;
  pk?: boolean;
  description: string;
};

function buildColumns(tableId: string, specs: ColumnSpec[]): CatalogColumn[] {
  return specs.map((spec) => ({
    id: `${tableId}-col-${spec.name}`,
    name: spec.name,
    dataType: spec.dataType,
    nullable: spec.nullable ?? false,
    description: spec.description,
    isPrimaryKey: spec.pk,
  }));
}

// ── Table builder ────────────────────────────────────────────────────────

interface TableSpec {
  id: string;
  name: string;
  kind: TableKind;
  description: string;
  owner: string;
  rowCount: number;
  sizeBytes: number;
  updatedAt: string;
  tags: string[];
  governanceStatus: GovernanceStatus;
  columns: ColumnSpec[];
}

function buildTable(spec: TableSpec): CatalogTable {
  return {
    id: spec.id,
    name: spec.name,
    kind: spec.kind,
    description: spec.description,
    owner: spec.owner,
    rowCount: spec.rowCount,
    sizeBytes: spec.sizeBytes,
    updatedAt: spec.updatedAt,
    tags: spec.tags,
    governanceStatus: spec.governanceStatus,
    columns: buildColumns(spec.id, spec.columns),
  };
}

// ── ecommerce_prod ──────────────────────────────────────────────────────

const ORDERS = buildTable({
  id: 'ecommerce-sales-orders',
  name: 'orders',
  kind: 'table',
  description: 'One row per customer order, from placement through fulfillment.',
  owner: 'sales-eng',
  rowCount: 4_812_309,
  sizeBytes: 2_147_483_648,
  updatedAt: '2026-08-08T06:12:00Z',
  tags: ['core', 'pii-adjacent'],
  governanceStatus: 'governed',
  columns: [
    { name: 'order_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate order key.' },
    { name: 'customer_id', dataType: 'NUMBER(38,0)', description: 'FK to customers.customer_id.' },
    { name: 'order_status', dataType: 'VARCHAR(32)', description: "One of 'placed', 'fulfilled', 'cancelled', 'refunded'." },
    { name: 'order_total', dataType: 'FLOAT', description: 'Order total in `currency`, tax included.' },
    { name: 'currency', dataType: 'VARCHAR(3)', description: 'ISO 4217 currency code.' },
    { name: 'placed_at', dataType: 'TIMESTAMP_NTZ(9)', description: 'When the order was placed.' },
    { name: 'fulfilled_at', dataType: 'TIMESTAMP_NTZ(9)', nullable: true, description: 'Null until shipped.' },
  ],
});

const ORDER_ITEMS = buildTable({
  id: 'ecommerce-sales-order_items',
  name: 'order_items',
  kind: 'table',
  description: 'Line items belonging to an order — one row per product per order.',
  owner: 'sales-eng',
  rowCount: 11_203_847,
  sizeBytes: 3_758_096_384,
  updatedAt: '2026-08-08T06:12:00Z',
  tags: ['core'],
  governanceStatus: 'governed',
  columns: [
    { name: 'order_item_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate line-item key.' },
    { name: 'order_id', dataType: 'NUMBER(38,0)', description: 'FK to orders.order_id.' },
    { name: 'product_id', dataType: 'NUMBER(38,0)', description: 'FK to products.product_id.' },
    { name: 'quantity', dataType: 'NUMBER(10,0)', description: 'Units of this product on the order.' },
    { name: 'unit_price', dataType: 'FLOAT', description: 'Price per unit at time of purchase.' },
  ],
});

const PAYMENTS = buildTable({
  id: 'ecommerce-sales-payments',
  name: 'payments',
  kind: 'table',
  description: 'Payment attempts against an order, one row per attempt.',
  owner: 'payments-team',
  rowCount: 5_004_112,
  sizeBytes: 1_073_741_824,
  updatedAt: '2026-08-07T22:40:00Z',
  tags: ['core', 'financial'],
  governanceStatus: 'governed',
  columns: [
    { name: 'payment_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate payment key.' },
    { name: 'order_id', dataType: 'NUMBER(38,0)', description: 'FK to orders.order_id.' },
    { name: 'amount', dataType: 'FLOAT', description: 'Amount charged, in the order currency.' },
    { name: 'payment_method', dataType: 'VARCHAR(32)', description: "'card', 'wallet', or 'bank_transfer'." },
    { name: 'status', dataType: 'VARCHAR(16)', description: "'succeeded', 'failed', or 'pending'." },
    { name: 'paid_at', dataType: 'TIMESTAMP_NTZ(9)', nullable: true, description: 'Null while pending.' },
  ],
});

const ORDER_SUMMARY = buildTable({
  id: 'ecommerce-sales-order_summary',
  name: 'order_summary',
  kind: 'view',
  description: 'One row per order — item count and total, pre-joined for dashboards.',
  owner: 'analytics-eng',
  rowCount: 4_812_309,
  sizeBytes: 0,
  updatedAt: '2026-08-08T06:15:00Z',
  tags: ['reporting'],
  governanceStatus: 'governed',
  columns: [
    { name: 'order_id', dataType: 'NUMBER(38,0)', pk: true, description: 'FK to orders.order_id.' },
    { name: 'customer_id', dataType: 'NUMBER(38,0)', description: 'FK to customers.customer_id.' },
    { name: 'item_count', dataType: 'NUMBER(10,0)', description: 'Distinct line items on the order.' },
    { name: 'order_total', dataType: 'FLOAT', description: 'Order total, tax included.' },
    { name: 'order_status', dataType: 'VARCHAR(32)', description: 'Current fulfillment status.' },
  ],
});

const PRODUCTS = buildTable({
  id: 'ecommerce-catalog-products',
  name: 'products',
  kind: 'table',
  description: 'The sellable product catalog.',
  owner: 'catalog-team',
  rowCount: 84_211,
  sizeBytes: 268_435_456,
  updatedAt: '2026-08-06T11:00:00Z',
  tags: ['core'],
  governanceStatus: 'governed',
  columns: [
    { name: 'product_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate product key.' },
    { name: 'sku', dataType: 'VARCHAR(64)', description: 'Stock-keeping unit, unique per product.' },
    { name: 'name', dataType: 'VARCHAR(255)', description: 'Product display name.' },
    { name: 'category_id', dataType: 'NUMBER(38,0)', description: 'FK to categories.category_id.' },
    { name: 'price', dataType: 'FLOAT', description: 'Current list price.' },
    { name: 'is_active', dataType: 'BOOLEAN', description: 'Whether the product is currently sellable.' },
    { name: 'created_at', dataType: 'TIMESTAMP_NTZ(9)', description: 'When the product was first listed.' },
  ],
});

const CATEGORIES = buildTable({
  id: 'ecommerce-catalog-categories',
  name: 'categories',
  kind: 'table',
  description: 'Product category taxonomy, self-referencing for subcategories.',
  owner: 'catalog-team',
  rowCount: 512,
  sizeBytes: 524_288,
  updatedAt: '2026-07-29T09:20:00Z',
  tags: [],
  governanceStatus: 'governed',
  columns: [
    { name: 'category_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate category key.' },
    { name: 'name', dataType: 'VARCHAR(128)', description: 'Category display name.' },
    { name: 'parent_category_id', dataType: 'NUMBER(38,0)', nullable: true, description: 'Null for top-level categories.' },
  ],
});

const INVENTORY_SNAPSHOTS = buildTable({
  id: 'ecommerce-catalog-inventory_snapshots',
  name: 'inventory_snapshots',
  kind: 'table',
  description: 'Daily inventory count per product per warehouse.',
  owner: 'ops-eng',
  rowCount: 30_628_900,
  sizeBytes: 6_442_450_944,
  updatedAt: '2026-08-08T02:00:00Z',
  tags: ['high-volume'],
  governanceStatus: 'unclassified',
  columns: [
    { name: 'snapshot_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate snapshot key.' },
    { name: 'product_id', dataType: 'NUMBER(38,0)', description: 'FK to products.product_id.' },
    { name: 'warehouse_code', dataType: 'VARCHAR(16)', description: 'Fulfillment warehouse identifier.' },
    { name: 'quantity_on_hand', dataType: 'NUMBER(10,0)', description: 'Units in stock at snapshot time.' },
    { name: 'snapshot_date', dataType: 'DATE', description: 'Date the count was taken.' },
  ],
});

const CUSTOMERS = buildTable({
  id: 'ecommerce-customers-customers',
  name: 'customers',
  kind: 'table',
  description: 'Registered customer accounts.',
  owner: 'growth-team',
  rowCount: 1_940_882,
  sizeBytes: 805_306_368,
  updatedAt: '2026-08-07T18:00:00Z',
  tags: ['pii', 'core'],
  governanceStatus: 'governed',
  columns: [
    { name: 'customer_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate customer key.' },
    { name: 'email', dataType: 'VARCHAR(255)', description: 'Account email — PII.' },
    { name: 'full_name', dataType: 'VARCHAR(255)', description: 'Customer display name — PII.' },
    { name: 'country', dataType: 'VARCHAR(2)', description: 'ISO 3166-1 alpha-2 country code.' },
    { name: 'signed_up_at', dataType: 'TIMESTAMP_NTZ(9)', description: 'Account creation timestamp.' },
    { name: 'marketing_opt_in', dataType: 'BOOLEAN', description: 'Consent flag for marketing email.' },
  ],
});

const CUSTOMER_ADDRESSES = buildTable({
  id: 'ecommerce-customers-customer_addresses',
  name: 'customer_addresses',
  kind: 'table',
  description: 'Shipping and billing addresses on file per customer.',
  owner: 'growth-team',
  rowCount: 2_611_045,
  sizeBytes: 1_073_741_824,
  updatedAt: '2026-08-05T14:30:00Z',
  tags: ['pii'],
  governanceStatus: 'governed',
  columns: [
    { name: 'address_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate address key.' },
    { name: 'customer_id', dataType: 'NUMBER(38,0)', description: 'FK to customers.customer_id.' },
    { name: 'line1', dataType: 'VARCHAR(255)', description: 'Street address — PII.' },
    { name: 'city', dataType: 'VARCHAR(128)', description: 'City.' },
    { name: 'postal_code', dataType: 'VARCHAR(16)', description: 'Postal / ZIP code.' },
    { name: 'country', dataType: 'VARCHAR(2)', description: 'ISO 3166-1 alpha-2 country code.' },
    { name: 'is_default', dataType: 'BOOLEAN', description: 'Whether this is the default address.' },
  ],
});

const SUPPORT_TICKETS = buildTable({
  id: 'ecommerce-customers-support_tickets',
  name: 'customer_support_tickets',
  kind: 'table',
  description: 'Support ticket history, synced nightly from the helpdesk system.',
  owner: 'support-ops',
  rowCount: 318_204,
  sizeBytes: 134_217_728,
  updatedAt: '2026-08-08T05:00:00Z',
  tags: ['pii-adjacent'],
  governanceStatus: 'unclassified',
  columns: [
    { name: 'ticket_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate ticket key.' },
    { name: 'customer_id', dataType: 'NUMBER(38,0)', description: 'FK to customers.customer_id.' },
    { name: 'subject', dataType: 'VARCHAR(255)', description: 'Ticket subject line.' },
    { name: 'status', dataType: 'VARCHAR(16)', description: "'open', 'pending', or 'closed'." },
    { name: 'opened_at', dataType: 'TIMESTAMP_NTZ(9)', description: 'When the ticket was filed.' },
  ],
});

// ── marketing_analytics ─────────────────────────────────────────────────

const CAMPAIGNS = buildTable({
  id: 'marketing-campaigns-campaigns',
  name: 'campaigns',
  kind: 'table',
  description: 'Marketing campaign definitions across all channels.',
  owner: 'marketing-analytics',
  rowCount: 1_204,
  sizeBytes: 2_097_152,
  updatedAt: '2026-08-04T10:00:00Z',
  tags: ['core'],
  governanceStatus: 'governed',
  columns: [
    { name: 'campaign_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate campaign key.' },
    { name: 'name', dataType: 'VARCHAR(255)', description: 'Campaign display name.' },
    { name: 'channel', dataType: 'VARCHAR(32)', description: "'email', 'social', 'search', or 'display'." },
    { name: 'budget', dataType: 'FLOAT', description: 'Allocated budget in USD.' },
    { name: 'starts_on', dataType: 'DATE', description: 'Campaign start date.' },
    { name: 'ends_on', dataType: 'DATE', nullable: true, description: 'Null for always-on campaigns.' },
  ],
});

const CAMPAIGN_EVENTS = buildTable({
  id: 'marketing-campaigns-campaign_events',
  name: 'campaign_events',
  kind: 'table',
  description: 'Raw event stream from ad platforms — impressions, clicks, spend.',
  owner: 'marketing-analytics',
  rowCount: 58_204_611,
  sizeBytes: 12_884_901_888,
  updatedAt: '2026-08-08T04:00:00Z',
  tags: ['high-volume', 'raw'],
  governanceStatus: 'unclassified',
  columns: [
    { name: 'event_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate event key.' },
    { name: 'campaign_id', dataType: 'NUMBER(38,0)', description: 'FK to campaigns.campaign_id.' },
    { name: 'event_type', dataType: 'VARCHAR(32)', description: "'impression', 'click', or 'spend'." },
    { name: 'occurred_at', dataType: 'TIMESTAMP_NTZ(9)', description: 'Event timestamp from the ad platform.' },
    { name: 'cost', dataType: 'FLOAT', description: 'Cost attributed to this event, USD.' },
  ],
});

const CAMPAIGN_AUDIENCES = buildTable({
  id: 'marketing-campaigns-campaign_audiences',
  name: 'campaign_audiences',
  kind: 'table',
  description: 'Audience segments targeted by each campaign.',
  owner: 'marketing-analytics',
  rowCount: 3_882,
  sizeBytes: 4_194_304,
  updatedAt: '2026-08-01T16:00:00Z',
  tags: [],
  governanceStatus: 'unclassified',
  columns: [
    { name: 'audience_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate audience key.' },
    { name: 'campaign_id', dataType: 'NUMBER(38,0)', description: 'FK to campaigns.campaign_id.' },
    { name: 'segment_name', dataType: 'VARCHAR(128)', description: 'Human-readable segment name.' },
    { name: 'size', dataType: 'NUMBER(38,0)', description: 'Estimated audience size.' },
  ],
});

const PAGE_VIEWS = buildTable({
  id: 'marketing-web-page_views',
  name: 'page_views',
  kind: 'table',
  description: 'Raw page-view events from the web tracking pixel.',
  owner: 'web-platform',
  rowCount: 402_884_119,
  sizeBytes: 34_359_738_368,
  updatedAt: '2026-08-08T06:00:00Z',
  tags: ['high-volume', 'raw'],
  governanceStatus: 'unclassified',
  columns: [
    { name: 'view_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate view key.' },
    { name: 'session_id', dataType: 'VARCHAR(64)', description: 'FK to sessions.session_id.' },
    { name: 'url_path', dataType: 'VARCHAR(1024)', description: 'Path portion of the viewed URL.' },
    { name: 'viewed_at', dataType: 'TIMESTAMP_NTZ(9)', description: 'When the page was viewed.' },
    { name: 'duration_seconds', dataType: 'NUMBER(10,0)', nullable: true, description: 'Null if the user bounced immediately.' },
  ],
});

const SESSIONS = buildTable({
  id: 'marketing-web-sessions',
  name: 'sessions',
  kind: 'table',
  description: 'One row per browsing session, stitched from page views.',
  owner: 'web-platform',
  rowCount: 61_204_887,
  sizeBytes: 8_589_934_592,
  updatedAt: '2026-08-08T06:05:00Z',
  tags: ['core'],
  governanceStatus: 'governed',
  columns: [
    { name: 'session_id', dataType: 'VARCHAR(64)', pk: true, description: 'Client-generated session identifier.' },
    { name: 'customer_id', dataType: 'NUMBER(38,0)', nullable: true, description: 'Null for anonymous sessions.' },
    { name: 'device_type', dataType: 'VARCHAR(16)', description: "'desktop', 'mobile', or 'tablet'." },
    { name: 'started_at', dataType: 'TIMESTAMP_NTZ(9)', description: 'Session start.' },
    { name: 'ended_at', dataType: 'TIMESTAMP_NTZ(9)', nullable: true, description: 'Null for sessions still in progress.' },
  ],
});

const CONVERSIONS = buildTable({
  id: 'marketing-web-conversions',
  name: 'conversions',
  kind: 'table',
  description: 'Conversion events attributed to a session — signups, purchases.',
  owner: 'marketing-analytics',
  rowCount: 2_048_611,
  sizeBytes: 402_653_184,
  updatedAt: '2026-08-08T05:30:00Z',
  tags: ['core'],
  governanceStatus: 'governed',
  columns: [
    { name: 'conversion_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate conversion key.' },
    { name: 'session_id', dataType: 'VARCHAR(64)', description: 'FK to sessions.session_id.' },
    { name: 'conversion_type', dataType: 'VARCHAR(32)', description: "'signup', 'purchase', or 'trial_start'." },
    { name: 'value', dataType: 'FLOAT', description: 'Attributed dollar value, if any.' },
    { name: 'converted_at', dataType: 'TIMESTAMP_NTZ(9)', description: 'Conversion timestamp.' },
  ],
});

const FUNNEL_SUMMARY = buildTable({
  id: 'marketing-web-funnel_summary',
  name: 'funnel_summary',
  kind: 'view',
  description: 'Session counts and conversion rate per funnel step, refreshed hourly.',
  owner: 'marketing-analytics',
  rowCount: 12,
  sizeBytes: 0,
  updatedAt: '2026-08-08T06:00:00Z',
  tags: ['reporting'],
  governanceStatus: 'governed',
  columns: [
    { name: 'funnel_step', dataType: 'VARCHAR(64)', pk: true, description: 'Named funnel stage.' },
    { name: 'session_count', dataType: 'NUMBER(38,0)', description: 'Sessions reaching this step.' },
    { name: 'conversion_rate', dataType: 'FLOAT', description: 'Fraction advancing to the next step.' },
  ],
});

// ── finance_reporting ────────────────────────────────────────────────────

const TRANSACTIONS = buildTable({
  id: 'finance-ledger-transactions',
  name: 'transactions',
  kind: 'table',
  description: 'Posted general-ledger transactions.',
  owner: 'finance-eng',
  rowCount: 9_204_558,
  sizeBytes: 2_684_354_560,
  updatedAt: '2026-08-08T01:00:00Z',
  tags: ['financial', 'core'],
  governanceStatus: 'governed',
  columns: [
    { name: 'transaction_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate transaction key.' },
    { name: 'account_code', dataType: 'VARCHAR(16)', description: 'Chart-of-accounts code.' },
    { name: 'amount', dataType: 'FLOAT', description: 'Signed amount — positive for debit.' },
    { name: 'currency', dataType: 'VARCHAR(3)', description: 'ISO 4217 currency code.' },
    { name: 'transaction_type', dataType: 'VARCHAR(32)', description: "'sale', 'refund', 'fee', or 'adjustment'." },
    { name: 'posted_at', dataType: 'TIMESTAMP_NTZ(9)', description: 'Posting timestamp.' },
  ],
});

const INVOICES = buildTable({
  id: 'finance-ledger-invoices',
  name: 'invoices',
  kind: 'table',
  description: 'Outstanding and settled customer invoices.',
  owner: 'finance-eng',
  rowCount: 612_884,
  sizeBytes: 268_435_456,
  updatedAt: '2026-08-07T20:00:00Z',
  tags: ['financial'],
  governanceStatus: 'governed',
  columns: [
    { name: 'invoice_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate invoice key.' },
    { name: 'customer_id', dataType: 'NUMBER(38,0)', description: 'FK to customers.customer_id.' },
    { name: 'amount_due', dataType: 'FLOAT', description: 'Remaining balance.' },
    { name: 'due_date', dataType: 'DATE', description: 'Payment due date.' },
    { name: 'status', dataType: 'VARCHAR(16)', description: "'open', 'paid', or 'overdue'." },
  ],
});

const JOURNAL_ENTRIES = buildTable({
  id: 'finance-ledger-journal_entries',
  name: 'journal_entries',
  kind: 'table',
  description: 'Manual journal entries made by the accounting team.',
  owner: 'accounting',
  rowCount: 48_204,
  sizeBytes: 16_777_216,
  updatedAt: '2026-08-06T15:00:00Z',
  tags: ['financial'],
  governanceStatus: 'unclassified',
  columns: [
    { name: 'entry_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate entry key.' },
    { name: 'account_code', dataType: 'VARCHAR(16)', description: 'Chart-of-accounts code.' },
    { name: 'debit', dataType: 'FLOAT', description: 'Debit amount, 0 if this leg is a credit.' },
    { name: 'credit', dataType: 'FLOAT', description: 'Credit amount, 0 if this leg is a debit.' },
    { name: 'entry_date', dataType: 'DATE', description: 'Date the entry was booked.' },
  ],
});

const MONTHLY_REVENUE = buildTable({
  id: 'finance-reporting-monthly_revenue',
  name: 'monthly_revenue',
  kind: 'view',
  description: 'Gross revenue, refunds and net revenue rolled up by month.',
  owner: 'finance-eng',
  rowCount: 36,
  sizeBytes: 0,
  updatedAt: '2026-08-01T04:00:00Z',
  tags: ['reporting', 'financial'],
  governanceStatus: 'governed',
  columns: [
    { name: 'month', dataType: 'DATE', pk: true, description: 'First day of the reporting month.' },
    { name: 'gross_revenue', dataType: 'FLOAT', description: 'Total revenue before refunds.' },
    { name: 'refunds', dataType: 'FLOAT', description: 'Total refunded amount.' },
    { name: 'net_revenue', dataType: 'FLOAT', description: 'gross_revenue minus refunds.' },
  ],
});

const EXPENSE_CATEGORIES = buildTable({
  id: 'finance-reporting-expense_categories',
  name: 'expense_categories',
  kind: 'table',
  description: 'Legacy expense category list — superseded by account_code on transactions.',
  owner: 'accounting',
  rowCount: 42,
  sizeBytes: 65_536,
  updatedAt: '2025-11-02T09:00:00Z',
  tags: ['legacy'],
  governanceStatus: 'deprecated',
  columns: [
    { name: 'category_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate category key.' },
    { name: 'name', dataType: 'VARCHAR(128)', description: 'Category display name.' },
    { name: 'is_active', dataType: 'BOOLEAN', description: 'Unused since the 2025 chart-of-accounts migration.' },
  ],
});

const BUDGET_FORECASTS = buildTable({
  id: 'finance-reporting-budget_forecasts',
  name: 'budget_forecasts',
  kind: 'table',
  description: 'Quarterly budget forecasts by department — replaced by the FP&A planning tool.',
  owner: 'accounting',
  rowCount: 288,
  sizeBytes: 131_072,
  updatedAt: '2025-09-15T12:00:00Z',
  tags: ['legacy'],
  governanceStatus: 'deprecated',
  columns: [
    { name: 'forecast_id', dataType: 'NUMBER(38,0)', pk: true, description: 'Surrogate forecast key.' },
    { name: 'fiscal_quarter', dataType: 'VARCHAR(8)', description: "e.g. 'FY26-Q1'." },
    { name: 'department', dataType: 'VARCHAR(64)', description: 'Owning department.' },
    { name: 'forecast_amount', dataType: 'FLOAT', description: 'Forecasted spend, USD.' },
  ],
});

// ── Databases ─────────────────────────────────────────────────────────

export const SEED_DATABASES: CatalogDatabase[] = [
  {
    id: 'ecommerce_prod',
    name: 'ecommerce_prod',
    description: 'Production e-commerce platform — orders, customers, product catalog.',
    schemas: [
      { id: 'ecommerce-sales', name: 'sales', description: 'Orders, payments and fulfillment.', tables: [ORDERS, ORDER_ITEMS, PAYMENTS, ORDER_SUMMARY] },
      { id: 'ecommerce-catalog', name: 'catalog', description: 'Product catalog and inventory.', tables: [PRODUCTS, CATEGORIES, INVENTORY_SNAPSHOTS] },
      { id: 'ecommerce-customers', name: 'customers', description: 'Customer accounts and support history.', tables: [CUSTOMERS, CUSTOMER_ADDRESSES, SUPPORT_TICKETS] },
    ],
  },
  {
    id: 'marketing_analytics',
    name: 'marketing_analytics',
    description: 'Campaign performance and on-site behavioral analytics.',
    schemas: [
      { id: 'marketing-campaigns', name: 'campaigns', description: 'Campaign definitions and ad-platform events.', tables: [CAMPAIGNS, CAMPAIGN_EVENTS, CAMPAIGN_AUDIENCES] },
      { id: 'marketing-web', name: 'web', description: 'Web tracking, sessions and conversions.', tables: [PAGE_VIEWS, SESSIONS, CONVERSIONS, FUNNEL_SUMMARY] },
    ],
  },
  {
    id: 'finance_reporting',
    name: 'finance_reporting',
    description: 'Ledger, invoicing and revenue reporting for finance.',
    schemas: [
      { id: 'finance-ledger', name: 'ledger', description: 'Posted transactions and invoices.', tables: [TRANSACTIONS, INVOICES, JOURNAL_ENTRIES] },
      { id: 'finance-reporting', name: 'reporting', description: 'Rolled-up revenue reporting.', tables: [MONTHLY_REVENUE, EXPENSE_CATEGORIES, BUDGET_FORECASTS] },
    ],
  },
];

// ── Sample rows (Preview tab) ────────────────────────────────────────────
// Deterministic, not random — the same seed always renders the same rows,
// so the page never shows a client/server hydration mismatch.

function sampleValue(column: CatalogColumn, rowIndex: number): string | number | boolean | null {
  if (column.nullable && rowIndex % 5 === 4) return null;
  if (column.isPrimaryKey) return 1000 + rowIndex;

  const t = column.dataType;
  if (t.startsWith('NUMBER')) return (rowIndex + 1) * 7 + 3;
  if (t.startsWith('FLOAT')) return Math.round(((rowIndex + 1) * 12.5 + 3) * 100) / 100;
  if (t === 'BOOLEAN') return rowIndex % 2 === 0;
  if (t.startsWith('TIMESTAMP')) return `2026-0${(rowIndex % 6) + 1}-${String(10 + rowIndex).padStart(2, '0')}T0${rowIndex % 9}:00:00Z`;
  if (t === 'DATE') return `2026-0${(rowIndex % 6) + 1}-${String(10 + rowIndex).padStart(2, '0')}`;
  return `${column.name}_${rowIndex + 1}`;
}

function buildSampleRows(table: CatalogTable, count = 6): CatalogSampleRow[] {
  return Array.from({ length: count }, (_, rowIndex) => {
    const row: CatalogSampleRow = {};
    for (const column of table.columns) row[column.name] = sampleValue(column, rowIndex);
    return row;
  });
}

export const SAMPLE_ROWS_BY_TABLE_ID: Record<string, CatalogSampleRow[]> = Object.fromEntries(
  SEED_DATABASES.flatMap((db) => db.schemas.flatMap((schema) => schema.tables.map((table) => [table.id, buildSampleRows(table)]))),
);

// ── Group registry (TagFormModal's "roles or groups" picker) ───────────
// Plausible named groups, same invented-but-realistic spirit as the rest
// of this seed data — no relation to the real, persisted Groups feature
// (components/workspace/tabs/organization/GroupsSection.tsx, backed by
// workspace_groups in Supabase). That one is live org data; this one is a
// static option list for a visual-only modal.

export const SEED_GROUPS: TagAssignee[] = [
  { id: 'group:data-engineering', label: 'Data Engineering', kind: 'group' },
  { id: 'group:analytics', label: 'Analytics', kind: 'group' },
  { id: 'group:finance', label: 'Finance', kind: 'group' },
  { id: 'group:security-compliance', label: 'Security & Compliance', kind: 'group' },
];

// ── Tag registry (Governance › Tags) ────────────────────────────────────
// One definition per bare string already used in SEED_DATABASES' `tags:
// []` arrays — every existing tag resolves to a real registry entry, none
// orphaned. Colors are Carbon's own palette (see TAG_COLOR_OPTIONS),
// distinct per tag purely so the Tags home reads at a glance. Assignees
// are empty except where restricting who can apply the tag is itself part
// of the tag's point (pii, pii-adjacent, financial).

export const SEED_TAGS: CatalogTagDef[] = [
  { id: 'core', name: 'core', color: 'blue', description: 'Foundational tables other assets depend on.', assignees: [] },
  {
    id: 'pii',
    name: 'pii',
    color: 'red',
    description: 'Contains personally identifiable information — access is restricted.',
    assignees: [
      { id: 'role:owner', label: 'Owner', kind: 'role' },
      { id: 'role:admin', label: 'Admin', kind: 'role' },
      { id: 'group:security-compliance', label: 'Security & Compliance', kind: 'group' },
    ],
  },
  {
    id: 'pii-adjacent',
    name: 'pii-adjacent',
    color: 'purple',
    description: "Doesn't hold PII directly, but sits next to tables that do.",
    assignees: [{ id: 'group:security-compliance', label: 'Security & Compliance', kind: 'group' }],
  },
  {
    id: 'financial',
    name: 'financial',
    color: 'teal',
    description: 'Financial or billing data subject to extra review.',
    assignees: [{ id: 'group:finance', label: 'Finance', kind: 'group' }],
  },
  { id: 'reporting', name: 'reporting', color: 'cyan', description: 'Feeds dashboards and scheduled reports.', assignees: [] },
  { id: 'high-volume', name: 'high-volume', color: 'green', description: 'Large tables — mind the cost of a full scan.', assignees: [] },
  { id: 'raw', name: 'raw', color: 'cool-gray', description: 'Unprocessed ingestion output, not yet curated.', assignees: [] },
  { id: 'legacy', name: 'legacy', color: 'gray', description: "Kept for compatibility; new work shouldn't depend on it.", assignees: [] },
];
