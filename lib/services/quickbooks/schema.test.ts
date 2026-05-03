// ═══════════════════════════════════════════════════════════════════
// lib/services/quickbooks/schema.test.ts — Fase 20.1
//
// Mockea `globalThis.fetch` (que es lo que `retryFetch` invoca por
// dentro) para cubrir capabilities + type translation + auth helpers.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAccessToken,
  getBaseUrl,
  getCompanyInfo,
  getEntitySchema,
  getRealmId,
  getReportSchema,
  isValidQuickBooksEntity,
  isValidQuickBooksField,
  isValidQuickBooksReport,
  isValidRealmId,
  listEntities,
  listReports,
  QBO_PRODUCTION_BASE,
  QBO_SANDBOX_BASE,
  quickbooksAuthHeaders,
  quickbooksTypeToNativeKey,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_CREDS: ServiceCredentials = {
  accessToken: 'oauth-token-x',
  realmId:     '1234567890',
  environment: 'production',
};
const FAKE_SANDBOX: ServiceCredentials = {
  accessToken: 'oauth-token-x',
  realmId:     '1234567890',
  environment: 'sandbox',
};

const realFetch = globalThis.fetch;

interface MockResponseInit {
  status?:  number;
  body?:    unknown;
  headers?: Record<string, string>;
}
function makeRes(opts: MockResponseInit = {}): Response {
  const status  = opts.status ?? 200;
  const headers = new Headers(opts.headers ?? {});
  return {
    ok:      status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => headers.get(k) },
    json:    async () => opts.body ?? {},
    text:    async () => JSON.stringify(opts.body ?? {}),
  } as unknown as Response;
}

beforeEach(() => { globalThis.fetch = realFetch; });
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// listEntities — static catalog
// ════════════════════════════════════════════════════════════════════

describe('listEntities', () => {
  it('returns the 9 supported entities', () => {
    const ents = listEntities();
    expect(ents).toHaveLength(9);
    expect(ents.map((e) => e.name).sort()).toEqual([
      'Bill', 'Customer', 'Employee', 'Estimate', 'Invoice',
      'Item', 'Payment', 'Purchase', 'Vendor',
    ]);
  });

  it('every entry has name + pathSegment + label + supports* flags', () => {
    for (const e of listEntities()) {
      expect(e.name).toBeTruthy();
      expect(e.pathSegment).toBe(e.name.toLowerCase());
      expect(e.label).toBeTruthy();
      expect(typeof e.supportsCreate).toBe('boolean');
      expect(typeof e.supportsUpdate).toBe('boolean');
      expect(typeof e.supportsDelete).toBe('boolean');
      expect(typeof e.supportsSend).toBe('boolean');
      expect(typeof e.supportsVoid).toBe('boolean');
    }
  });

  it('Item and Purchase are read-only (no create/update/delete/send/void)', () => {
    const ents = listEntities();
    const item = ents.find((e) => e.name === 'Item')!;
    const purchase = ents.find((e) => e.name === 'Purchase')!;
    expect(item.supportsCreate).toBe(false);
    expect(item.supportsUpdate).toBe(false);
    expect(item.supportsDelete).toBe(false);
    expect(purchase.supportsCreate).toBe(false);
    expect(purchase.supportsUpdate).toBe(false);
    expect(purchase.supportsDelete).toBe(false);
  });

  it('Invoice and Payment support void (soft delete)', () => {
    const ents = listEntities();
    expect(ents.find((e) => e.name === 'Invoice')!.supportsVoid).toBe(true);
    expect(ents.find((e) => e.name === 'Payment')!.supportsVoid).toBe(true);
  });

  it('Estimate, Invoice, Payment support send', () => {
    const ents = listEntities();
    expect(ents.find((e) => e.name === 'Estimate')!.supportsSend).toBe(true);
    expect(ents.find((e) => e.name === 'Invoice')!.supportsSend).toBe(true);
    expect(ents.find((e) => e.name === 'Payment')!.supportsSend).toBe(true);
  });

  it('returns defensive copy (mutations no afectan futuras llamadas)', () => {
    const a = listEntities();
    a[0].label = 'Mutated';
    const b = listEntities();
    expect(b[0].label).not.toBe('Mutated');
  });
});

// ════════════════════════════════════════════════════════════════════
// getEntitySchema
// ════════════════════════════════════════════════════════════════════

describe('getEntitySchema', () => {
  it('returns schema with entity + fields + identityField + syncTokenField + requiredFields', () => {
    const s = getEntitySchema('Customer');
    expect(s.entity.name).toBe('Customer');
    expect(s.identityField).toBe('Id');
    expect(s.syncTokenField).toBe('SyncToken');
    expect(s.requiredFields).toContain('DisplayName');
    expect(s.fields.length).toBeGreaterThan(10);
  });

  it('throws on unknown entity', () => {
    expect(() => getEntitySchema('Account')).toThrow(/unknown entity/);
    expect(() => getEntitySchema('')).toThrow(/unknown entity/);
    expect(() => getEntitySchema('JournalEntry')).toThrow(/unknown entity/);
  });

  it('throws on case mismatch (case-sensitive)', () => {
    expect(() => getEntitySchema('customer')).toThrow(/unknown entity/);
    expect(() => getEntitySchema('CUSTOMER')).toThrow(/unknown entity/);
  });

  it('Bill has VendorRef + Line as required', () => {
    const s = getEntitySchema('Bill');
    expect(s.requiredFields).toEqual(['VendorRef', 'Line']);
    expect(s.fields.find((f) => f.name === 'VendorRef')!.required).toBe(true);
    expect(s.fields.find((f) => f.name === 'Line')!.required).toBe(true);
  });

  it('Customer DisplayName has maxLength 500', () => {
    const s = getEntitySchema('Customer');
    const dn = s.fields.find((f) => f.name === 'DisplayName')!;
    expect(dn.maxLength).toBe(500);
    expect(dn.required).toBe(true);
  });

  it('Employee Gender has Enum with exact values', () => {
    const s = getEntitySchema('Employee');
    const g = s.fields.find((f) => f.name === 'Gender')!;
    expect(g.type).toBe('Enum');
    expect(g.enumValues).toEqual(['Male', 'Female']);
  });

  it('Employee EmployeeType enum includes Regular/Contractor/Officer/Owner', () => {
    const s = getEntitySchema('Employee');
    const et = s.fields.find((f) => f.name === 'EmployeeType')!;
    expect(et.enumValues).toEqual(['Regular', 'Contractor', 'Officer', 'Owner']);
  });

  it('Item Type enum covers Inventory/Service/NonInventory/Group/Bundle/Category', () => {
    const s = getEntitySchema('Item');
    const t = s.fields.find((f) => f.name === 'Type')!;
    expect(t.enumValues).toContain('Inventory');
    expect(t.enumValues).toContain('Service');
    expect(t.enumValues).toContain('NonInventory');
    expect(t.enumValues).toContain('Group');
    expect(t.enumValues).toContain('Bundle');
    expect(t.enumValues).toContain('Category');
  });

  it('Invoice has CustomerRef + Line as required', () => {
    const s = getEntitySchema('Invoice');
    expect(s.requiredFields).toEqual(['CustomerRef', 'Line']);
  });

  it('Invoice fields include core revenue computed Totals', () => {
    const s = getEntitySchema('Invoice');
    const totalAmt = s.fields.find((f) => f.name === 'TotalAmt')!;
    expect(totalAmt.computed).toBe(true);
    const balance = s.fields.find((f) => f.name === 'Balance')!;
    expect(balance.computed).toBe(true);
  });

  it('Payment TotalAmt is required + PositiveNumeric', () => {
    const s = getEntitySchema('Payment');
    const t = s.fields.find((f) => f.name === 'TotalAmt')!;
    expect(t.required).toBe(true);
    expect(t.type).toBe('PositiveNumeric');
  });

  it('Vendor Vendor1099 + Active are Boolean type', () => {
    const s = getEntitySchema('Vendor');
    expect(s.fields.find((f) => f.name === 'Vendor1099')!.type).toBe('Boolean');
    expect(s.fields.find((f) => f.name === 'Active')!.type).toBe('Boolean');
  });

  it('Bill VendorRef references Vendor', () => {
    const s = getEntitySchema('Bill');
    const ref = s.fields.find((f) => f.name === 'VendorRef')!;
    expect(ref.type).toBe('ReferenceType');
    expect(ref.referenceTarget).toBe('Vendor');
  });

  it('Purchase EntityRef accepts Customer/Vendor/Employee (multi-target)', () => {
    const s = getEntitySchema('Purchase');
    const er = s.fields.find((f) => f.name === 'EntityRef')!;
    expect(Array.isArray(er.referenceTarget)).toBe(true);
    expect(er.referenceTarget).toContain('Customer');
    expect(er.referenceTarget).toContain('Vendor');
    expect(er.referenceTarget).toContain('Employee');
  });

  it('every schema includes Id + SyncToken + MetaData system fields', () => {
    for (const ent of ['Bill', 'Customer', 'Employee', 'Estimate', 'Invoice', 'Item', 'Payment', 'Purchase', 'Vendor']) {
      const s = getEntitySchema(ent);
      expect(s.fields.find((f) => f.name === 'Id')).toBeDefined();
      expect(s.fields.find((f) => f.name === 'Id')!.systemManaged).toBe(true);
      expect(s.fields.find((f) => f.name === 'SyncToken')).toBeDefined();
      expect(s.fields.find((f) => f.name === 'SyncToken')!.systemManaged).toBe(true);
      expect(s.fields.find((f) => f.name === 'MetaData')).toBeDefined();
      expect(s.fields.find((f) => f.name === 'MetaData')!.systemManaged).toBe(true);
    }
  });

  it('returns deep-copy fields (mutations no afectan catalog)', () => {
    const a = getEntitySchema('Customer');
    a.fields[0].label = 'Mutated';
    a.requiredFields.push('Hacked');
    const b = getEntitySchema('Customer');
    expect(b.fields[0].label).not.toBe('Mutated');
    expect(b.requiredFields).not.toContain('Hacked');
  });

  it('every field has nativeType prefixed with `quickbooks:`', () => {
    for (const ent of ['Bill', 'Customer', 'Employee', 'Estimate', 'Invoice', 'Item', 'Payment', 'Purchase', 'Vendor']) {
      const s = getEntitySchema(ent);
      for (const f of s.fields) {
        expect(f.nativeType).toMatch(/^quickbooks:/);
      }
    }
  });

  it('Estimate TxnStatus enum has 5 values', () => {
    const s = getEntitySchema('Estimate');
    const st = s.fields.find((f) => f.name === 'TxnStatus')!;
    expect(st.enumValues).toEqual(['Pending', 'Accepted', 'Closed', 'Rejected', 'Converted']);
  });

  it('Bill GlobalTaxCalculation has 3 values', () => {
    const s = getEntitySchema('Bill');
    const gtc = s.fields.find((f) => f.name === 'GlobalTaxCalculation')!;
    expect(gtc.enumValues).toEqual(['TaxExcluded', 'TaxInclusive', 'NotApplicable']);
  });

  it('Customer PreferredDeliveryMethod has 3 values', () => {
    const s = getEntitySchema('Customer');
    const pdm = s.fields.find((f) => f.name === 'PreferredDeliveryMethod')!;
    expect(pdm.enumValues).toEqual(['Print', 'Email', 'None']);
  });

  it('Purchase PaymentType has Cash/Check/CreditCard', () => {
    const s = getEntitySchema('Purchase');
    const pt = s.fields.find((f) => f.name === 'PaymentType')!;
    expect(pt.enumValues).toEqual(['Cash', 'Check', 'CreditCard']);
  });

  it('Item PrintStatus / EmailStatus enums NotSet/NeedToPrint/PrintComplete', () => {
    const s = getEntitySchema('Estimate');
    const ps = s.fields.find((f) => f.name === 'PrintStatus')!;
    const es = s.fields.find((f) => f.name === 'EmailStatus')!;
    expect(ps.enumValues).toEqual(['NotSet', 'NeedToPrint', 'PrintComplete']);
    expect(es.enumValues).toEqual(['NotSet', 'NeedToSend', 'EmailSent']);
  });

  it('Customer DefaultTaxCodeRef references TaxCode', () => {
    const s = getEntitySchema('Customer');
    const ref = s.fields.find((f) => f.name === 'DefaultTaxCodeRef')!;
    expect(ref.referenceTarget).toBe('TaxCode');
  });

  it('Vendor TermRef references Term, APAccountRef references Account', () => {
    const s = getEntitySchema('Vendor');
    expect(s.fields.find((f) => f.name === 'TermRef')!.referenceTarget).toBe('Term');
    expect(s.fields.find((f) => f.name === 'APAccountRef')!.referenceTarget).toBe('Account');
  });

  it('Line fields are array=true', () => {
    for (const ent of ['Bill', 'Estimate', 'Invoice', 'Payment', 'Purchase']) {
      const s = getEntitySchema(ent);
      const line = s.fields.find((f) => f.name === 'Line')!;
      expect(line.array).toBe(true);
    }
  });

  it('LinkedTxn fields are array=true and computed', () => {
    for (const ent of ['Bill', 'Invoice']) {
      const s = getEntitySchema(ent);
      const lt = s.fields.find((f) => f.name === 'LinkedTxn');
      if (lt) {
        expect(lt.array).toBe(true);
        expect(lt.computed).toBe(true);
      }
    }
  });

  it('Customer Level is system-managed + computed', () => {
    const s = getEntitySchema('Customer');
    const lvl = s.fields.find((f) => f.name === 'Level')!;
    expect(lvl.systemManaged).toBe(true);
    expect(lvl.computed).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// listReports / getReportSchema
// ════════════════════════════════════════════════════════════════════

describe('listReports', () => {
  it('returns TransactionList only en current scope', () => {
    const reports = listReports();
    expect(reports).toHaveLength(1);
    expect(reports[0].name).toBe('TransactionList');
    expect(reports[0].pathSegment).toBe('TransactionList');
  });

  it('returns defensive copy', () => {
    const a = listReports();
    a[0].label = 'Mutated';
    const b = listReports();
    expect(b[0].label).not.toBe('Mutated');
  });
});

describe('getReportSchema', () => {
  it('returns TransactionList schema with filters', () => {
    const s = getReportSchema('TransactionList');
    expect(s.report.name).toBe('TransactionList');
    expect(s.filters.length).toBeGreaterThan(10);
  });

  it('includes start_date / end_date as Date type', () => {
    const s = getReportSchema('TransactionList');
    expect(s.filters.find((f) => f.name === 'start_date')!.type).toBe('Date');
    expect(s.filters.find((f) => f.name === 'end_date')!.type).toBe('Date');
  });

  it('date_macro enum includes Today/Yesterday/ThisMonth/etc.', () => {
    const s = getReportSchema('TransactionList');
    const dm = s.filters.find((f) => f.name === 'date_macro')!;
    expect(dm.type).toBe('Enum');
    expect(dm.enumValues).toContain('Today');
    expect(dm.enumValues).toContain('ThisMonth');
    expect(dm.enumValues).toContain('LastFiscalYear');
  });

  it('transaction_type enum includes Invoice/Payment/Bill/etc.', () => {
    const s = getReportSchema('TransactionList');
    const tt = s.filters.find((f) => f.name === 'transaction_type')!;
    expect(tt.enumValues).toContain('Invoice');
    expect(tt.enumValues).toContain('Payment');
    expect(tt.enumValues).toContain('Bill');
  });

  it('account_type enum covers core account categories', () => {
    const s = getReportSchema('TransactionList');
    const at = s.filters.find((f) => f.name === 'account_type')!;
    expect(at.enumValues).toContain('Bank');
    expect(at.enumValues).toContain('AccountsReceivable');
    expect(at.enumValues).toContain('Income');
    expect(at.enumValues).toContain('Expense');
  });

  it('sort_order enum is ascend/descend', () => {
    const s = getReportSchema('TransactionList');
    const so = s.filters.find((f) => f.name === 'sort_order')!;
    expect(so.enumValues).toEqual(['ascend', 'descend']);
  });

  it('throws on unknown report', () => {
    expect(() => getReportSchema('BalanceSheet')).toThrow(/unknown report/);
    expect(() => getReportSchema('')).toThrow(/unknown report/);
    expect(() => getReportSchema('ProfitAndLoss')).toThrow(/unknown report/);
  });

  it('returns deep-copy filters', () => {
    const a = getReportSchema('TransactionList');
    a.filters[0].label = 'Mutated';
    const b = getReportSchema('TransactionList');
    expect(b.filters[0].label).not.toBe('Mutated');
  });
});

// ════════════════════════════════════════════════════════════════════
// quickbooksTypeToNativeKey
// ════════════════════════════════════════════════════════════════════

describe('quickbooksTypeToNativeKey', () => {
  it.each([
    ['IDType',          'quickbooks:IDType'],
    ['SyncToken',       'quickbooks:SyncToken'],
    ['String',          'quickbooks:String'],
    ['MaxLengthString', 'quickbooks:MaxLengthString'],
    ['Numeric',         'quickbooks:Numeric'],
    ['PositiveNumeric', 'quickbooks:PositiveNumeric'],
    ['Boolean',         'quickbooks:Boolean'],
    ['Date',            'quickbooks:Date'],
    ['DateTime',        'quickbooks:DateTime'],
    ['ReferenceType',   'quickbooks:ReferenceType'],
    ['EmailAddress',    'quickbooks:EmailAddress'],
    ['PhoneNumber',     'quickbooks:PhoneNumber'],
    ['PhysicalAddress', 'quickbooks:PhysicalAddress'],
    ['Line',            'quickbooks:Line'],
    ['LinkedTxn',       'quickbooks:LinkedTxn'],
    ['TxnTaxDetail',    'quickbooks:TxnTaxDetail'],
    ['Enum',            'quickbooks:Enum'],
  ])('%s → %s', (type, key) => {
    expect(quickbooksTypeToNativeKey(type)).toBe(key);
  });

  it('returns null for unknown types', () => {
    expect(quickbooksTypeToNativeKey('VARCHAR')).toBeNull();
    expect(quickbooksTypeToNativeKey('integer')).toBeNull();
    expect(quickbooksTypeToNativeKey('')).toBeNull();
    expect(quickbooksTypeToNativeKey('json')).toBeNull();
  });

  it('returns null for non-string input', () => {
    expect(quickbooksTypeToNativeKey(undefined as any)).toBeNull();
    expect(quickbooksTypeToNativeKey(null as any)).toBeNull();
    expect(quickbooksTypeToNativeKey(42 as any)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// isValidQuickBooksEntity / isValidQuickBooksReport / isValidQuickBooksField / isValidRealmId
// ════════════════════════════════════════════════════════════════════

describe('isValidQuickBooksEntity', () => {
  it.each(['Bill', 'Customer', 'Employee', 'Estimate', 'Invoice', 'Item', 'Payment', 'Purchase', 'Vendor'])(
    '%s is valid', (name) => { expect(isValidQuickBooksEntity(name)).toBe(true); },
  );

  it.each(['Account', 'JournalEntry', 'CreditMemo', 'SalesReceipt', 'customer', 'CUSTOMER', '', 'Customer; DROP TABLE'])(
    '%s is invalid', (name) => { expect(isValidQuickBooksEntity(name)).toBe(false); },
  );

  it('returns false for non-string input', () => {
    expect(isValidQuickBooksEntity(undefined as any)).toBe(false);
    expect(isValidQuickBooksEntity(null as any)).toBe(false);
    expect(isValidQuickBooksEntity(123 as any)).toBe(false);
  });
});

describe('isValidQuickBooksReport', () => {
  it('TransactionList is valid', () => { expect(isValidQuickBooksReport('TransactionList')).toBe(true); });
  it.each(['BalanceSheet', 'ProfitAndLoss', 'transactionlist', 'TRANSACTIONLIST', '', 'Tx; SELECT * FROM Invoice'])(
    '%s is invalid', (name) => { expect(isValidQuickBooksReport(name)).toBe(false); },
  );
  it('returns false for non-string', () => {
    expect(isValidQuickBooksReport(undefined as any)).toBe(false);
    expect(isValidQuickBooksReport(null as any)).toBe(false);
  });
});

describe('isValidQuickBooksField', () => {
  it.each(['DisplayName', 'BillAddr', 'BillAddr.Line1', 'CustomerRef', 'TotalAmt', 'Id', 'A_b_c_1.2.3'])(
    '%s is valid', (n) => { expect(isValidQuickBooksField(n)).toBe(true); },
  );

  it.each([
    '',
    '_leadingUnderscore',
    '1startWithDigit',
    'has space',
    'has;semicolon',
    "has'quote",
    'has"doublequote',
    'has(paren)',
    'has--comment',
    'has/*block*/',
    'a'.repeat(101),
  ])('%s is invalid', (n) => { expect(isValidQuickBooksField(n)).toBe(false); });

  it('returns false for non-string', () => {
    expect(isValidQuickBooksField(undefined as any)).toBe(false);
    expect(isValidQuickBooksField(null as any)).toBe(false);
    expect(isValidQuickBooksField(0 as any)).toBe(false);
  });
});

describe('isValidRealmId', () => {
  it.each(['1234567890', '9341453000123456', '1', '12345678901234567890'])(
    '%s is valid', (r) => { expect(isValidRealmId(r)).toBe(true); },
  );

  it.each([
    '',
    'realm-1',
    '123abc',
    '12 34',
    '123;456',
    '../1234',
    '1234567890123456789012345',  // 25 chars > 20
    'a'.repeat(20),               // 20 chars but letters
  ])('%s is invalid', (r) => { expect(isValidRealmId(r)).toBe(false); });

  it('returns false for non-string', () => {
    expect(isValidRealmId(undefined as any)).toBe(false);
    expect(isValidRealmId(null as any)).toBe(false);
    expect(isValidRealmId(1234 as any)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Auth helpers — getAccessToken / getRealmId / getBaseUrl / quickbooksAuthHeaders
// ════════════════════════════════════════════════════════════════════

describe('getAccessToken', () => {
  it('returns creds.accessToken cuando presente', () => {
    expect(getAccessToken({ accessToken: 'tok-1' })).toBe('tok-1');
  });
  it('falls back a creds.token cuando accessToken vacío', () => {
    expect(getAccessToken({ token: 'legacy-tok' })).toBe('legacy-tok');
  });
  it('prefers accessToken sobre token cuando ambos presentes', () => {
    expect(getAccessToken({ accessToken: 'new', token: 'old' })).toBe('new');
  });
  it('returns empty string cuando ninguno presente', () => {
    expect(getAccessToken({})).toBe('');
  });
});

describe('getRealmId', () => {
  it('returns creds.realmId cuando presente', () => {
    expect(getRealmId({ realmId: '1234567890' })).toBe('1234567890');
  });
  it('falls back a creds.companyId cuando realmId vacío', () => {
    expect(getRealmId({ companyId: '9876' })).toBe('9876');
  });
  it('prefers realmId sobre companyId cuando ambos presentes', () => {
    expect(getRealmId({ realmId: 'new', companyId: 'old' })).toBe('new');
  });
  it('returns empty string cuando ninguno presente', () => {
    expect(getRealmId({})).toBe('');
  });
});

describe('getBaseUrl', () => {
  it('returns production URL cuando environment=production', () => {
    expect(getBaseUrl({ environment: 'production' })).toBe(QBO_PRODUCTION_BASE);
  });
  it('returns sandbox URL cuando environment=sandbox', () => {
    expect(getBaseUrl({ environment: 'sandbox' })).toBe(QBO_SANDBOX_BASE);
  });
  it('defaults a production cuando environment ausente', () => {
    expect(getBaseUrl({})).toBe(QBO_PRODUCTION_BASE);
  });
  it('defaults a production cuando environment desconocido', () => {
    expect(getBaseUrl({ environment: 'staging' })).toBe(QBO_PRODUCTION_BASE);
  });
});

describe('quickbooksAuthHeaders', () => {
  it('builds Bearer + Accept + Content-Type', () => {
    const h = quickbooksAuthHeaders({ accessToken: 'tok-x' });
    expect(h.Authorization).toBe('Bearer tok-x');
    expect(h.Accept).toBe('application/json');
    expect(h['Content-Type']).toBe('application/json');
  });
  it('uses empty token cuando ninguno presente', () => {
    const h = quickbooksAuthHeaders({});
    expect(h.Authorization).toBe('Bearer ');
  });
});

// ════════════════════════════════════════════════════════════════════
// getCompanyInfo — preflight HTTP
// ════════════════════════════════════════════════════════════════════

describe('getCompanyInfo', () => {
  it('returns parsed CompanyInfo on 200', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        CompanyInfo: {
          LegalName:        'Acme Corp Inc.',
          CompanyName:      'Acme',
          Country:          'US',
          SupportedLanguages: 'en',
          FiscalYearStartMonth: 'January',
          MetaData: { CreateTime: '2020-01-01T00:00:00-08:00' },
        },
      },
    })) as any;

    const info = await getCompanyInfo(FAKE_CREDS);
    expect(info.legalName).toBe('Acme Corp Inc.');
    expect(info.companyName).toBe('Acme');
    expect(info.country).toBe('US');
    expect(info.realmId).toBe('1234567890');
    expect(info.environment).toBe('production');
    expect(info.fiscalYearStartMonth).toBe('January');
    expect(info.supportedLanguages).toBe('en');
    expect(info.createdAt).toBe('2020-01-01T00:00:00-08:00');
  });

  it('returns sandbox environment cuando creds.environment=sandbox', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { CompanyInfo: { LegalName: 'Sandbox Co' } },
    })) as any;

    const info = await getCompanyInfo(FAKE_SANDBOX);
    expect(info.environment).toBe('sandbox');
    expect(info.legalName).toBe('Sandbox Co');
  });

  it('uses sandbox URL cuando creds.environment=sandbox', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => makeRes({
      status: 200,
      body: { CompanyInfo: { LegalName: 'X' } },
    }));
    globalThis.fetch = fetchSpy as any;
    await getCompanyInfo(FAKE_SANDBOX);
    const url = fetchSpy.mock.calls[0]![0];
    expect(String(url)).toContain('sandbox-quickbooks.api.intuit.com');
  });

  it('uses production URL cuando creds.environment=production', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => makeRes({
      status: 200,
      body: { CompanyInfo: { LegalName: 'X' } },
    }));
    globalThis.fetch = fetchSpy as any;
    await getCompanyInfo(FAKE_CREDS);
    const url = fetchSpy.mock.calls[0]![0];
    expect(String(url)).toContain('quickbooks.api.intuit.com');
    expect(String(url)).not.toContain('sandbox-');
  });

  it('includes Authorization Bearer header', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => makeRes({
      status: 200,
      body: { CompanyInfo: { LegalName: 'X' } },
    }));
    globalThis.fetch = fetchSpy as any;
    await getCompanyInfo(FAKE_CREDS);
    const init = fetchSpy.mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer oauth-token-x');
  });

  it('includes realmId in URL path', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => makeRes({
      status: 200,
      body: { CompanyInfo: { LegalName: 'X' } },
    }));
    globalThis.fetch = fetchSpy as any;
    await getCompanyInfo(FAKE_CREDS);
    const url = fetchSpy.mock.calls[0]![0];
    expect(String(url)).toContain('/v3/company/1234567890/companyinfo/1234567890');
  });

  it('throws on QBO 401 con Fault parsing', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { Fault: { Error: [{ Message: 'Invalid token', Detail: 'Expired' }] } },
    })) as any;
    await expect(getCompanyInfo(FAKE_CREDS)).rejects.toThrow(/Invalid token/);
  });

  it('throws on QBO 403', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 403,
      body: { Fault: { Error: [{ Detail: 'Insufficient permissions' }] } },
    })) as any;
    await expect(getCompanyInfo(FAKE_CREDS)).rejects.toThrow(/Insufficient permissions/);
  });

  it('throws on missing CompanyInfo en response', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { },
    })) as any;
    await expect(getCompanyInfo(FAKE_CREDS)).rejects.toThrow(/CompanyInfo/);
  });

  it('throws on invalid realmId (defensive)', async () => {
    await expect(getCompanyInfo({ accessToken: 'x', realmId: 'abc' })).rejects.toThrow(/invalid realmId/);
  });

  it('throws on missing realmId (defensive)', async () => {
    await expect(getCompanyInfo({ accessToken: 'x' })).rejects.toThrow(/invalid realmId/);
  });

  it('throws on missing access token (defensive)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: { CompanyInfo: { LegalName: 'X' } } })) as any;
    await expect(getCompanyInfo({ realmId: '1234567890' })).rejects.toThrow(/access token/);
  });

  it('falls back legalName a CompanyName cuando LegalName ausente', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { CompanyInfo: { CompanyName: 'Just Company' } },
    })) as any;
    const info = await getCompanyInfo(FAKE_CREDS);
    expect(info.legalName).toBe('Just Company');
    expect(info.companyName).toBe('Just Company');
  });

  it('handles QBO error sin Fault structure (raw HTTP error)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 500,
      body: { error: 'Internal' },
    })) as any;
    await expect(getCompanyInfo(FAKE_CREDS)).rejects.toThrow(/HTTP 500/);
  });
});
