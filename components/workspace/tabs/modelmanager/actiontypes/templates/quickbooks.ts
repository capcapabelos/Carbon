// ═══════════════════════════════════════════════════════════════════
// templates/quickbooks.ts — Connector template for QuickBooks Online
//
// 42 actions across ten resources — Bill, Customer, Employee,
// Estimate, Invoice, Item, Payment, Purchase, Transaction and
// Vendor.  No fields are pre-seeded — the user decides which
// attributes travel in each direction via the "Add custom column"
// buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const quickbooksTemplate: ConnectorTemplate = {
  service: 'quickbooks',
  displayName: 'QuickBooks Online',
  description: 'Read and write accounting records — customers, vendors, invoices, bills, estimates, payments and employees — with SyncToken optimistic locking',
  category: 'other',
  nodeNameForIcon: 'quickbooks',

  actions: [
    // ─────────────────────────────────────────────────────────
    // BILL — vendor invoices (AP)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'bill',
      operation: 'create',
      displayName: 'Create a Bill',
      description: 'Create a vendor bill — add input columns for VendorRef/line items/dueDate, output columns to capture the returned Id and SyncToken',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'bill',
      operation: 'delete',
      displayName: 'Delete a Bill',
      description: 'Delete an unpaid bill by id — add input columns to drive billId and SyncToken from upstream data',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'bill',
      operation: 'get',
      displayName: 'Get a Bill',
      description: 'Fetch a single bill by id — add output columns for Id/TotalAmt/Balance/DueDate/VendorRef/Line',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'bill',
      operation: 'getAll',
      displayName: 'Get Many Bills',
      description: 'List bills with QBO Query pagination — feed an AP ledger OT keyed on bill Id',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'bill',
      operation: 'update',
      displayName: 'Update a Bill',
      description: 'Modify a bill — requires SyncToken for optimistic locking. Add input columns for the changes, output to capture the refreshed bill',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // CUSTOMER — B2B/B2C counterparties
    // ─────────────────────────────────────────────────────────

    {
      resource: 'customer',
      operation: 'create',
      displayName: 'Create a Customer',
      description: 'Create a customer — add input columns for DisplayName/CompanyName/Email/Phone, output columns to capture the returned Id and SyncToken',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'get',
      displayName: 'Get a Customer',
      description: 'Fetch a single customer by id — add output columns per field to read',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'getAll',
      displayName: 'Get Many Customers',
      description: 'List customers with QBO Query pagination — feed a BusinessPartner directory OT keyed on customer Id',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'customer',
      operation: 'update',
      displayName: 'Update a Customer',
      description: 'Modify a customer — requires SyncToken. Add input columns for the changes, output to capture the refreshed customer',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // EMPLOYEE — payroll personnel
    // ─────────────────────────────────────────────────────────

    {
      resource: 'employee',
      operation: 'create',
      displayName: 'Create an Employee',
      description: 'Create an employee — add input columns for GivenName/FamilyName/Email/SSN, output columns to capture the returned Id',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'employee',
      operation: 'get',
      displayName: 'Get an Employee',
      description: 'Fetch a single employee by id — add output columns per field to read',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'employee',
      operation: 'getAll',
      displayName: 'Get Many Employees',
      description: 'List employees — feed an Employee directory OT keyed on Id',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'employee',
      operation: 'update',
      displayName: 'Update an Employee',
      description: 'Modify an employee — requires SyncToken. Add input columns for the changes',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // ESTIMATE — pre-sales quotes
    // ─────────────────────────────────────────────────────────

    {
      resource: 'estimate',
      operation: 'create',
      displayName: 'Create an Estimate',
      description: 'Create a pre-sales quote — add input columns for CustomerRef/line items, output columns to capture the returned Id',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'estimate',
      operation: 'delete',
      displayName: 'Delete an Estimate',
      description: 'Delete an estimate by id — add input columns for estimateId/SyncToken',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'estimate',
      operation: 'get',
      displayName: 'Get an Estimate',
      description: 'Fetch a single estimate by id (optionally as PDF download) — add output columns per field',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'estimate',
      operation: 'getAll',
      displayName: 'Get Many Estimates',
      description: 'List estimates — feed a sales-opportunity pipeline OT',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'estimate',
      operation: 'send',
      displayName: 'Send an Estimate',
      description: 'Email an estimate to a recipient — add input columns for estimateId/email address',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'estimate',
      operation: 'update',
      displayName: 'Update an Estimate',
      description: 'Modify an estimate — requires SyncToken. Add input columns for the changes',
      direction: 'readwrite',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // INVOICE — customer invoices (AR) — core of the ledger
    // ─────────────────────────────────────────────────────────

    {
      resource: 'invoice',
      operation: 'create',
      displayName: 'Create an Invoice',
      description: 'Create a customer invoice — add input columns for CustomerRef/line items/dueDate, output columns to capture the returned Id, DocNumber and SyncToken (the canonical AR-ledger write)',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'invoice',
      operation: 'delete',
      displayName: 'Delete an Invoice',
      description: 'Delete an invoice by id — add input columns for invoiceId/SyncToken. Prefer `void` for audit-preserving behaviour',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'invoice',
      operation: 'get',
      displayName: 'Get an Invoice',
      description: 'Fetch a single invoice by id (optionally as PDF download) — add output columns for Id/DocNumber/TotalAmt/Balance/DueDate/Line',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'invoice',
      operation: 'getAll',
      displayName: 'Get Many Invoices',
      description: 'List invoices with QBO Query pagination — feed an AR ledger OT keyed on invoice Id (aging reports, DSO analytics)',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'invoice',
      operation: 'send',
      displayName: 'Send an Invoice',
      description: 'Email an invoice to the customer — add input columns for invoiceId/email address',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'invoice',
      operation: 'update',
      displayName: 'Update an Invoice',
      description: 'Modify an invoice — requires SyncToken. Add input columns for the changes, output to capture the refreshed invoice',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'invoice',
      operation: 'void',
      displayName: 'Void an Invoice',
      description: 'Void an invoice (mark non-collectible, preserves audit trail — preferred over delete) — add input columns for invoiceId/SyncToken',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // ITEM — products/services master data (read-only)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'item',
      operation: 'get',
      displayName: 'Get an Item',
      description: 'Fetch a single item/product/service by id — add output columns for Name/Sku/UnitPrice/Type',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'item',
      operation: 'getAll',
      displayName: 'Get Many Items',
      description: 'List items (read-only master data) — feed a product catalog OT keyed on item Id',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // PAYMENT — cash receipts & disbursements
    // ─────────────────────────────────────────────────────────

    {
      resource: 'payment',
      operation: 'create',
      displayName: 'Create a Payment',
      description: 'Record a payment (receipt settles open AR invoices) — add input columns for CustomerRef/TotalAmt/paymentDate/LineRef to invoices, output columns to capture Id/SyncToken',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'payment',
      operation: 'delete',
      displayName: 'Delete a Payment',
      description: 'Delete a payment by id — add input columns for paymentId/SyncToken',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'payment',
      operation: 'get',
      displayName: 'Get a Payment',
      description: 'Fetch a single payment by id — add output columns for Id/TotalAmt/CustomerRef/PaymentDate',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'payment',
      operation: 'getAll',
      displayName: 'Get Many Payments',
      description: 'List payments — feed a payment/cash-flow ledger OT keyed on payment Id',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'payment',
      operation: 'send',
      displayName: 'Send a Payment Receipt',
      description: 'Email a payment receipt to the customer — add input columns for paymentId/email',
      direction: 'write',
      fields: [],
    },
    {
      resource: 'payment',
      operation: 'update',
      displayName: 'Update a Payment',
      description: 'Modify a payment — requires SyncToken. Add input columns for the changes',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'payment',
      operation: 'void',
      displayName: 'Void a Payment',
      description: 'Void a payment (reverse without deletion, preserves audit trail) — add input columns for paymentId/SyncToken',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // PURCHASE — receiving records (read-only)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'purchase',
      operation: 'get',
      displayName: 'Get a Purchase',
      description: 'Fetch a single purchase/expense record by id — add output columns per field',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'purchase',
      operation: 'getAll',
      displayName: 'Get Many Purchases',
      description: 'List purchase/expense records — feed an expense OT for spend analytics',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // TRANSACTION — reporting (multi-record matrix)
    // ─────────────────────────────────────────────────────────

    {
      resource: 'transaction',
      operation: 'getReport',
      displayName: 'Get a Transaction Report',
      description: 'Run a QBO transaction report with filters (date range / account / customer / vendor) — output is a matrix of rows, typically a snapshot for analytics OTs rather than entity mirror',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // VENDOR — suppliers
    // ─────────────────────────────────────────────────────────

    {
      resource: 'vendor',
      operation: 'create',
      displayName: 'Create a Vendor',
      description: 'Create a vendor — add input columns for DisplayName/CompanyName/Email/Phone, output columns to capture the returned Id and SyncToken',
      direction: 'readwrite',
      fields: [],
    },
    {
      resource: 'vendor',
      operation: 'get',
      displayName: 'Get a Vendor',
      description: 'Fetch a single vendor by id — add output columns per field to read',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'vendor',
      operation: 'getAll',
      displayName: 'Get Many Vendors',
      description: 'List vendors — feed a Vendor directory OT keyed on vendor Id',
      direction: 'read',
      fields: [],
    },
    {
      resource: 'vendor',
      operation: 'update',
      displayName: 'Update a Vendor',
      description: 'Modify a vendor — requires SyncToken. Add input columns for the changes',
      direction: 'readwrite',
      fields: [],
    },
  ],
};
