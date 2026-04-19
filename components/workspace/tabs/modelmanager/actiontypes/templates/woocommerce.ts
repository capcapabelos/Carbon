// ═══════════════════════════════════════════════════════════════════
// templates/woocommerce.ts — Connector template for WooCommerce
//
// 15 actions across three resources — Customer, Product, Order —
// via WooCommerce REST API v3.  No fields are pre-seeded — the user
// decides which attributes travel in each direction via the
// "Add custom column" buttons.
//
// Ontology fit: WooCommerce is the WordPress-backed storefront.
// All three resources carry strong entity value bidirectionally —
// Customer (buyer directory), Product (catalog), Order (transaction
// ledger).  Complements Stripe (payment capture), QuickBooks (AR),
// HubSpot/Dynamics/Salesforce (CRM) at the commerce layer.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const woocommerceTemplate: ConnectorTemplate = {
  service: 'woocommerce',
  displayName: 'WooCommerce',
  description: 'Manage customers, products and orders on a WordPress WooCommerce storefront via REST API v3 — commerce layer of the modern retail stack',
  category: 'ecommerce',
  nodeNameForIcon: 'woocommerce',

  actions: [
    // ─────────────────────────────────────────────────────────
    // CUSTOMER — buyer directory
    // ─────────────────────────────────────────────────────────

    {
      resource: 'customer',
      operation: 'create',
      displayName: 'Create a Customer',
      description: 'Create a WooCommerce customer — add input columns for email/first_name/last_name/billing/shipping/meta_data, output columns to capture the returned `id`, date_created and avatar_url',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'delete',
      displayName: 'Delete a Customer',
      description: 'Remove a customer by id — add input columns to drive customerId from upstream data. Force-delete is used (customer is permanently removed, not trashed)',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'get',
      displayName: 'Get a Customer',
      description: 'Fetch a single customer by id — add output columns for email/first_name/last_name/billing/shipping/orders_count/total_spent',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'getAll',
      displayName: 'Get Many Customers',
      description: 'List customers with pagination (auto-paginates when returnAll is set) — feed a buyer-directory OT keyed on customer id (complements HubSpot/Dynamics Contacts at the commerce side)',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'update',
      displayName: 'Update a Customer',
      description: 'Modify a customer (email, billing, shipping, meta_data) — add input columns for the changes, output columns to capture the refreshed customer',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // PRODUCT — catalog entity
    // ─────────────────────────────────────────────────────────

    {
      resource: 'product',
      operation: 'create',
      displayName: 'Create a Product',
      description: 'Create a product — add input columns for name/type/regular_price/sku/description/categories/images, output columns to capture the returned `id`, permalink and stock_status',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'product',
      operation: 'delete',
      displayName: 'Delete a Product',
      description: 'Remove a product by id — add input columns to drive productId from upstream data. Force-delete bypasses trash',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'product',
      operation: 'get',
      displayName: 'Get a Product',
      description: 'Fetch a single product by id — add output columns for name/sku/price/stock_quantity/stock_status/categories',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'product',
      operation: 'getAll',
      displayName: 'Get Many Products',
      description: 'List products with pagination and filters (status, category, type, sku) — feed a catalog OT keyed on product id for pricing and inventory dashboards',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'product',
      operation: 'update',
      displayName: 'Update a Product',
      description: 'Modify a product (price, stock_quantity, description, categories, status) — add input columns for the changes, output columns to capture the refreshed product',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // ORDER — transactional ledger
    // ─────────────────────────────────────────────────────────

    {
      resource: 'order',
      operation: 'create',
      displayName: 'Create an Order',
      description: 'Create an order — add input columns for status/customer_id/billing/shipping/line_items/payment_method, output columns to capture the returned `id`, order_key, total and date_created',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'order',
      operation: 'delete',
      displayName: 'Delete an Order',
      description: 'Remove an order by id — add input columns to drive orderId from upstream data. Force-delete bypasses trash',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'order',
      operation: 'get',
      displayName: 'Get an Order',
      description: 'Fetch a single order by id — add output columns for status/total/customer_id/line_items/billing/date_paid/date_completed',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'order',
      operation: 'getAll',
      displayName: 'Get Many Orders',
      description: 'List orders with pagination and filters (status, customer, after/before dates, product) — feed a revenue-ledger OT keyed on order id for sales dashboards and AR reconciliation',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'order',
      operation: 'update',
      displayName: 'Update an Order',
      description: 'Modify an order (status, billing, line_items, customer_note) — add input columns for the changes, output columns to capture the refreshed order',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
