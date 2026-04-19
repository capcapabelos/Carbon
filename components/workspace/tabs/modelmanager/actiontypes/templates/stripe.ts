// ═══════════════════════════════════════════════════════════════════
// templates/stripe.ts — Connector template for Stripe
//
// 20 actions across eight resources — Balance, Charge, Coupon,
// Customer, CustomerCard, MeterEvent, Source, Token — via Stripe
// REST API v1.  No fields are pre-seeded — the user decides which
// attributes travel in each direction via the "Add custom column"
// buttons.
//
// Scope note: this node covers payment-capture + customer-billing
// core.  PaymentIntent (3DS/SCA), Invoice, Subscription,
// Product/Price, Refund, Payout and BalanceTransaction are NOT
// exposed today — subscription billing and AR reconciliation live
// outside this surface.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const stripeTemplate: ConnectorTemplate = {
  service: 'stripe',
  displayName: 'Stripe',
  description: 'Capture payments, manage billing customers, tokens, cards and coupons via Stripe — payment layer of the modern commerce stack',
  category: 'ecommerce',
  nodeNameForIcon: 'stripe',

  actions: [
    // ─────────────────────────────────────────────────────────
    // BALANCE — tenant-level ledger view
    // ─────────────────────────────────────────────────────────

    {
      resource: 'balance',
      operation: 'get',
      displayName: 'Get Account Balance',
      description: 'Fetch available and pending balances across currencies — add output columns per balance field to feed a treasury-posture OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CHARGE — payment capture (legacy but still widely used)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'charge',
      operation: 'create',
      displayName: 'Create a Charge',
      description: 'Capture a payment — add input columns for customerId/amount/currency/source/description/metadata, output columns to capture the returned `ch_*` Id, status and receipt_url. For modern 3DS/SCA flows prefer PaymentIntent (not exposed today)',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'charge',
      operation: 'get',
      displayName: 'Get a Charge',
      description: 'Fetch a single charge by `ch_*` Id — add output columns for amount/currency/status/customer/paid/captured/receipt_url',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'charge',
      operation: 'getAll',
      displayName: 'Get Many Charges',
      description: 'List charges with cursor pagination — feed a revenue-analytics OT keyed on `ch_*` Id for cash-flow dashboards',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'charge',
      operation: 'update',
      displayName: 'Update a Charge',
      description: 'Modify charge metadata or description — add input columns to drive the changes, output columns to capture the refreshed charge',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // COUPON — discount campaigns
    // ─────────────────────────────────────────────────────────

    {
      resource: 'coupon',
      operation: 'create',
      displayName: 'Create a Coupon',
      description: 'Create a discount coupon (fixed amount or percentage, one-off or recurring) — add input columns for id/duration/amount_off/percent_off, output columns to capture the created coupon',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'coupon',
      operation: 'getAll',
      displayName: 'Get Many Coupons',
      description: 'List coupons with cursor pagination — feed a promo-campaign OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CUSTOMER — billing entity
    // ─────────────────────────────────────────────────────────

    {
      resource: 'customer',
      operation: 'create',
      displayName: 'Create a Customer',
      description: 'Create a Stripe billing customer — add input columns for email/name/phone/description/metadata, output columns to capture the returned `cus_*` Id, balance and default_source',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'delete',
      displayName: 'Delete a Customer',
      description: 'Remove a Stripe customer by `cus_*` Id — add input columns to drive the customerId from upstream data',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'get',
      displayName: 'Get a Customer',
      description: 'Fetch a single customer by `cus_*` Id — add output columns for email/name/balance/default_source/metadata',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'getAll',
      displayName: 'Get Many Customers',
      description: 'List customers with cursor pagination — feed a billing-directory OT keyed on `cus_*` Id (complements HubSpot/Dynamics CRM Contacts)',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'update',
      displayName: 'Update a Customer',
      description: 'Modify a customer (email, default_source, metadata, description) — add input columns for the changes, output columns to capture the refreshed customer',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CUSTOMER CARD — saved payment methods
    // ─────────────────────────────────────────────────────────

    {
      resource: 'customerCard',
      operation: 'add',
      displayName: 'Add a Card to a Customer',
      description: 'Attach a card (via token) to a customer — add input columns for customerId/token, output columns to capture the returned `card_*` Id, last4, brand, exp_month/year',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'customerCard',
      operation: 'get',
      displayName: 'Get a Customer Card',
      description: 'Fetch a card by customerId + cardId — add output columns for brand/last4/exp/funding/country',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'customerCard',
      operation: 'remove',
      displayName: 'Remove a Customer Card',
      description: 'Detach a card from a customer — add input columns for customerId/cardId',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // METER EVENT — usage-based billing
    // ─────────────────────────────────────────────────────────

    {
      resource: 'meterEvent',
      operation: 'create',
      displayName: 'Create a Meter Event',
      description: 'Record a usage event for metered billing — add input columns for event_name/payload (stripe_customer_id + value). Fire-and-forget; Stripe aggregates for invoice generation',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // SOURCE — payment method sources (ACH, SEPA, redirect-based)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'source',
      operation: 'create',
      displayName: 'Create a Source',
      description: 'Create a payment source (card, ACH credit transfer, SEPA, etc.) — add input columns for type/currency/owner, output columns to capture the returned `src_*` Id and status',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'source',
      operation: 'delete',
      displayName: 'Delete a Source',
      description: 'Detach a source from a customer — add input columns for customerId/sourceId',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'source',
      operation: 'get',
      displayName: 'Get a Source',
      description: 'Fetch a source by `src_*` Id — add output columns for type/status/owner/amount/currency',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // TOKEN — single-use payment tokens
    // ─────────────────────────────────────────────────────────

    {
      resource: 'token',
      operation: 'create',
      displayName: 'Create a Token',
      description: 'Tokenize card or bank account data (single-use) — add input columns for card[number]/card[exp]/card[cvc], output columns to capture the returned `tok_*` Id. Typically used to attach to a customer or charge',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
