// lib/nodes/quickbooks/QuickBooks.node.ts
import type { INodeTypeDescription } from '@/lib/canvas/types/index';
const quickbooksIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNTAwIDI1MDAiPjxjaXJjbGUgY3g9IjEyNTAiIGN5PSIxMjUwIiByPSIxMjUwIiBmaWxsPSIjMmNhMDFjIi8+PHBhdGggZmlsbD0iI2ZmZiIgZD0iTTMwMS4zIDEyNDkuNmMuMSAyODIuNiAyMjggNTEyLjQgNTEwLjYgNTE0LjloNzIuM3YtMTg4LjloLTcyLjNjLTE3NS4yIDQ3LjgtMzU1LjktNTUuNS00MDMuNi0yMzAuNy0uNC0xLjQtLjctMi44LTEuMS00LjItNDkuMS0xNzcuNSA1My43LTM2MS40IDIzMC42LTQxMi41aDM2LjFhMzIyIDMyMiAwIDAgMSAxMzcuNSAwSDk4N3YxMDAyLjljLS45IDEwNi4xIDg0LjQgMTkyLjkgMTkwLjUgMTkzLjlWNzI5LjZIODEzYy0yODQuNiAxLjUtNTE0IDIzMy40LTUxMi41IDUxOHYuMXptMTM4Ny41LTUxOS44aC03Mi4zdjE5OC45aDcyLjNjMTc0LjgtNDcuNyAzNTUuMSA1NS4zIDQwMi44IDIzMCAuNCAxLjMuNyAyLjcgMS4xIDQgNDguOCAxNzYuOS01My43IDM2MC4xLTIyOS45IDQxMS4xaC0zNi4xYTMyMiAzMjIgMCAwIDEtMTM3LjUgMGgtMTc1LjZWNTcxYy45LTEwNi4xLTg0LjQtMTkyLjktMTkwLjUtMTkzLjl2MTM5Ny40aDM2NC41YzI4Ny4xLTQuNSA1MTYuMi0yNDAuOCA1MTEuOC01MjcuOS00LjQtMjgwLjgtMjMwLjktNTA3LjQtNTExLjgtNTExLjh6Ii8+PC9zdmc+';

export const quickBooksNode: INodeTypeDescription = {
  displayName: 'QuickBooks Online',
  name: 'quickbooks',
  icon: quickbooksIcon,
  group: ['transform'],
  version: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume the QuickBooks Online API',
  defaults: { name: 'QuickBooks Online' },
  inputs: ['main'],
  outputs: ['main'],
  usableAsTool: true,
  credentials: [
    {
      name: 'quickBooksOAuth2Api',
      required: true,
    },
  ],
  properties: [
    // ── Resource ──
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        { name: 'Bill', value: 'bill' },
        { name: 'Customer', value: 'customer' },
        { name: 'Employee', value: 'employee' },
        { name: 'Estimate', value: 'estimate' },
        { name: 'Invoice', value: 'invoice' },
        { name: 'Item', value: 'item' },
        { name: 'Payment', value: 'payment' },
        { name: 'Purchase', value: 'purchase' },
        { name: 'Transaction', value: 'transaction' },
        { name: 'Vendor', value: 'vendor' },
      ],
      default: 'customer',
    },

    // ═══════════════════════════════════════════
    //                  BILL
    // ═══════════════════════════════════════════
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['bill'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a bill', action: 'Create a bill' },
        { name: 'Delete', value: 'delete', description: 'Delete a bill', action: 'Delete a bill' },
        { name: 'Get', value: 'get', description: 'Get a bill', action: 'Get a bill' },
        { name: 'Get Many', value: 'getAll', description: 'Get many bills', action: 'Get many bills' },
        { name: 'Update', value: 'update', description: 'Update a bill', action: 'Update a bill' },
      ],
      default: 'create',
    },
    {
      displayName: 'Vendor Reference',
      name: 'VendorRef',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['bill'], operation: ['create'] } },
      description: 'The ID of the vendor for this bill',
    },
    {
      displayName: 'Line Items',
      name: 'Line',
      type: 'fixedCollection',
      typeOptions: { multipleValues: true },
      default: {},
      displayOptions: { show: { resource: ['bill'], operation: ['create'] } },
      options: [
        {
          name: 'lineValues',
          displayName: 'Line',
          values: [
            { displayName: 'Detail Type', name: 'DetailType', type: 'options', options: [{ name: 'Account Based', value: 'AccountBasedExpenseLineDetail' }, { name: 'Item Based', value: 'ItemBasedExpenseLineDetail' }], default: 'AccountBasedExpenseLineDetail' },
            { displayName: 'Amount', name: 'Amount', type: 'number', default: 0 },
            { displayName: 'Description', name: 'Description', type: 'string', default: '' },
            { displayName: 'Account ID', name: 'accountId', type: 'string', default: '' },
            { displayName: 'Item ID', name: 'itemId', type: 'string', default: '' },
          ],
        },
      ],
    },
    {
      displayName: 'Bill ID',
      name: 'billId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['bill'], operation: ['get', 'delete', 'update'] } },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['bill'], operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { resource: ['bill'], operation: ['getAll'], returnAll: [false] } },
    },

    // ═══════════════════════════════════════════
    //               CUSTOMER
    // ═══════════════════════════════════════════
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['customer'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a customer', action: 'Create a customer' },
        { name: 'Get', value: 'get', description: 'Get a customer', action: 'Get a customer' },
        { name: 'Get Many', value: 'getAll', description: 'Get many customers', action: 'Get many customers' },
        { name: 'Update', value: 'update', description: 'Update a customer', action: 'Update a customer' },
      ],
      default: 'create',
    },
    {
      displayName: 'Display Name',
      name: 'displayName',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['customer'], operation: ['create'] } },
    },
    {
      displayName: 'Additional Fields',
      name: 'additionalFields',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: { show: { resource: ['customer'], operation: ['create'] } },
      options: [
        { displayName: 'Company Name', name: 'CompanyName', type: 'string', default: '' },
        { displayName: 'Display Name', name: 'DisplayName', type: 'string', default: '' },
        { displayName: 'Email', name: 'PrimaryEmailAddr', type: 'string', default: '' },
        { displayName: 'Family Name', name: 'FamilyName', type: 'string', default: '' },
        { displayName: 'Given Name', name: 'GivenName', type: 'string', default: '' },
        { displayName: 'Phone', name: 'PrimaryPhone', type: 'string', default: '' },
      ],
    },
    {
      displayName: 'Customer ID',
      name: 'customerId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['customer'], operation: ['get', 'update'] } },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['customer'], operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { resource: ['customer'], operation: ['getAll'], returnAll: [false] } },
    },

    // ═══════════════════════════════════════════
    //               EMPLOYEE
    // ═══════════════════════════════════════════
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['employee'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create an employee', action: 'Create an employee' },
        { name: 'Get', value: 'get', description: 'Get an employee', action: 'Get an employee' },
        { name: 'Get Many', value: 'getAll', description: 'Get many employees', action: 'Get many employees' },
        { name: 'Update', value: 'update', description: 'Update an employee', action: 'Update an employee' },
      ],
      default: 'create',
    },
    {
      displayName: 'Family Name',
      name: 'FamilyName',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['employee'], operation: ['create'] } },
    },
    {
      displayName: 'Given Name',
      name: 'GivenName',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['employee'], operation: ['create'] } },
    },
    {
      displayName: 'Employee ID',
      name: 'employeeId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['employee'], operation: ['get', 'update'] } },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['employee'], operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { resource: ['employee'], operation: ['getAll'], returnAll: [false] } },
    },

    // ═══════════════════════════════════════════
    //               ESTIMATE
    // ═══════════════════════════════════════════
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['estimate'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create an estimate', action: 'Create an estimate' },
        { name: 'Delete', value: 'delete', description: 'Delete an estimate', action: 'Delete an estimate' },
        { name: 'Get', value: 'get', description: 'Get an estimate', action: 'Get an estimate' },
        { name: 'Get Many', value: 'getAll', description: 'Get many estimates', action: 'Get many estimates' },
        { name: 'Send', value: 'send', description: 'Send an estimate', action: 'Send an estimate' },
        { name: 'Update', value: 'update', description: 'Update an estimate', action: 'Update an estimate' },
      ],
      default: 'create',
    },
    {
      displayName: 'Customer Reference',
      name: 'CustomerRef',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['estimate'], operation: ['create'] } },
    },
    {
      displayName: 'Estimate ID',
      name: 'estimateId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['estimate'], operation: ['get', 'delete', 'send', 'update'] } },
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['estimate'], operation: ['send'] } },
    },
    {
      displayName: 'Download',
      name: 'download',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['estimate'], operation: ['get'] } },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['estimate'], operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { resource: ['estimate'], operation: ['getAll'], returnAll: [false] } },
    },

    // ═══════════════════════════════════════════
    //               INVOICE
    // ═══════════════════════════════════════════
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['invoice'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create an invoice', action: 'Create an invoice' },
        { name: 'Delete', value: 'delete', description: 'Delete an invoice', action: 'Delete an invoice' },
        { name: 'Get', value: 'get', description: 'Get an invoice', action: 'Get an invoice' },
        { name: 'Get Many', value: 'getAll', description: 'Get many invoices', action: 'Get many invoices' },
        { name: 'Send', value: 'send', description: 'Send an invoice', action: 'Send an invoice' },
        { name: 'Update', value: 'update', description: 'Update an invoice', action: 'Update an invoice' },
        { name: 'Void', value: 'void', description: 'Void an invoice', action: 'Void an invoice' },
      ],
      default: 'create',
    },
    {
      displayName: 'Customer Reference',
      name: 'CustomerRef',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['invoice'], operation: ['create'] } },
    },
    {
      displayName: 'Invoice ID',
      name: 'invoiceId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['invoice'], operation: ['get', 'delete', 'send', 'update', 'void'] } },
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['invoice'], operation: ['send'] } },
    },
    {
      displayName: 'Download',
      name: 'download',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['invoice'], operation: ['get'] } },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['invoice'], operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { resource: ['invoice'], operation: ['getAll'], returnAll: [false] } },
    },

    // ═══════════════════════════════════════════
    //                 ITEM
    // ═══════════════════════════════════════════
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['item'] } },
      options: [
        { name: 'Get', value: 'get', description: 'Get an item', action: 'Get an item' },
        { name: 'Get Many', value: 'getAll', description: 'Get many items', action: 'Get many items' },
      ],
      default: 'get',
    },
    {
      displayName: 'Item ID',
      name: 'itemId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['item'], operation: ['get'] } },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['item'], operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { resource: ['item'], operation: ['getAll'], returnAll: [false] } },
    },

    // ═══════════════════════════════════════════
    //               PAYMENT
    // ═══════════════════════════════════════════
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['payment'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a payment', action: 'Create a payment' },
        { name: 'Delete', value: 'delete', description: 'Delete a payment', action: 'Delete a payment' },
        { name: 'Get', value: 'get', description: 'Get a payment', action: 'Get a payment' },
        { name: 'Get Many', value: 'getAll', description: 'Get many payments', action: 'Get many payments' },
        { name: 'Send', value: 'send', description: 'Send a payment', action: 'Send a payment' },
        { name: 'Update', value: 'update', description: 'Update a payment', action: 'Update a payment' },
        { name: 'Void', value: 'void', description: 'Void a payment', action: 'Void a payment' },
      ],
      default: 'create',
    },
    {
      displayName: 'Customer Reference',
      name: 'CustomerRef',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['payment'], operation: ['create'] } },
    },
    {
      displayName: 'Total Amount',
      name: 'TotalAmt',
      type: 'number',
      default: 0,
      required: true,
      displayOptions: { show: { resource: ['payment'], operation: ['create'] } },
    },
    {
      displayName: 'Payment ID',
      name: 'paymentId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['payment'], operation: ['get', 'delete', 'send', 'update', 'void'] } },
    },
    {
      displayName: 'Email',
      name: 'email',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['payment'], operation: ['send'] } },
    },
    {
      displayName: 'Download',
      name: 'download',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['payment'], operation: ['get'] } },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['payment'], operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { resource: ['payment'], operation: ['getAll'], returnAll: [false] } },
    },

    // ═══════════════════════════════════════════
    //               PURCHASE
    // ═══════════════════════════════════════════
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['purchase'] } },
      options: [
        { name: 'Get', value: 'get', description: 'Get a purchase', action: 'Get a purchase' },
        { name: 'Get Many', value: 'getAll', description: 'Get many purchases', action: 'Get many purchases' },
      ],
      default: 'get',
    },
    {
      displayName: 'Purchase ID',
      name: 'purchaseId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['purchase'], operation: ['get'] } },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['purchase'], operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { resource: ['purchase'], operation: ['getAll'], returnAll: [false] } },
    },

    // ═══════════════════════════════════════════
    //             TRANSACTION
    // ═══════════════════════════════════════════
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['transaction'] } },
      options: [
        { name: 'Get Report', value: 'getReport', description: 'Get a transaction report', action: 'Get a transaction report' },
      ],
      default: 'getReport',
    },
    {
      displayName: 'Simplify',
      name: 'simple',
      type: 'boolean',
      default: true,
      displayOptions: { show: { resource: ['transaction'], operation: ['getReport'] } },
      description: 'Whether to return a simplified version of the response',
    },
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Filter',
      default: {},
      displayOptions: { show: { resource: ['transaction'], operation: ['getReport'] } },
      options: [
        { displayName: 'Columns', name: 'columns', type: 'string', default: '', description: 'Comma-separated column names' },
        { displayName: 'Customer', name: 'customer', type: 'string', default: '' },
        { displayName: 'Date Macro', name: 'date_macro', type: 'string', default: '' },
        { displayName: 'Department', name: 'department', type: 'string', default: '' },
        { displayName: 'End Date', name: 'end_date', type: 'dateTime', default: '' },
        { displayName: 'Memo', name: 'memo', type: 'string', default: '' },
        { displayName: 'Start Date', name: 'start_date', type: 'dateTime', default: '' },
        { displayName: 'Term', name: 'term', type: 'string', default: '' },
        { displayName: 'Transaction Type', name: 'transaction_type', type: 'string', default: '' },
        { displayName: 'Vendor', name: 'vendor', type: 'string', default: '' },
      ],
    },

    // ═══════════════════════════════════════════
    //                VENDOR
    // ═══════════════════════════════════════════
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: { show: { resource: ['vendor'] } },
      options: [
        { name: 'Create', value: 'create', description: 'Create a vendor', action: 'Create a vendor' },
        { name: 'Get', value: 'get', description: 'Get a vendor', action: 'Get a vendor' },
        { name: 'Get Many', value: 'getAll', description: 'Get many vendors', action: 'Get many vendors' },
        { name: 'Update', value: 'update', description: 'Update a vendor', action: 'Update a vendor' },
      ],
      default: 'create',
    },
    {
      displayName: 'Display Name',
      name: 'displayName',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['vendor'], operation: ['create'] } },
    },
    {
      displayName: 'Vendor ID',
      name: 'vendorId',
      type: 'string',
      default: '',
      required: true,
      displayOptions: { show: { resource: ['vendor'], operation: ['get', 'update'] } },
    },
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      displayOptions: { show: { resource: ['vendor'], operation: ['getAll'] } },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 50,
      typeOptions: { minValue: 1 },
      displayOptions: { show: { resource: ['vendor'], operation: ['getAll'], returnAll: [false] } },
    },
  ],
};
