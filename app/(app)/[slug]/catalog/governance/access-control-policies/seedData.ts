// app/(app)/[slug]/catalog/governance/access-control-policies/seedData.ts
// Flattens ../../seedData.ts's SEED_DATABASES into pickable securables (the
// "attach to" list), and a handful of plausible policies over them — same
// invented-but-realistic spirit as SEED_TAGS, built to read sensibly next
// to that data (customers.email is masked, orders/customers get PII-shaped
// row and join rules). Nothing here is fetched or persisted.

import { SEED_DATABASES } from '../../seedData';
import type { AccessControlPolicy, SecurableOption } from './types';

// ── Securable options (the picker) ──────────────────────────────────────

export const SECURABLE_OPTIONS: SecurableOption[] = SEED_DATABASES.flatMap((db) => [
  { securable: { kind: 'catalog' as const, id: db.id }, label: db.name, path: db.name, columns: [] },
  ...db.schemas.flatMap((schema) => [
    { securable: { kind: 'schema' as const, id: schema.id }, label: schema.name, path: `${db.name} / ${schema.name}`, columns: [] },
    ...schema.tables.map((table) => ({
      securable: { kind: 'dataset' as const, id: table.id },
      label: table.name,
      path: `${db.name} / ${schema.name} / ${table.name}`,
      columns: table.columns.map((c) => c.name),
    })),
  ]),
]);

export function findSecurable(id: string): SecurableOption | undefined {
  return SECURABLE_OPTIONS.find((o) => o.securable.id === id);
}

function ds(name: string): string {
  const found = SECURABLE_OPTIONS.find((o) => o.securable.kind === 'dataset' && o.label === name);
  if (!found) throw new Error(`seedData: no dataset named "${name}" in SEED_DATABASES`);
  return found.securable.id;
}

// ── Policies ──────────────────────────────────────────────────────────

export const SEED_POLICIES: AccessControlPolicy[] = [
  {
    id: 'pol-row-us-customers',
    name: 'US customers only',
    description: 'Scopes the customers table to US accounts for the support team.',
    type: 'row',
    content: { predicate: "country = 'US'", exceptRoles: ['owner', 'admin'] },
    targetRoles: ['viewer', 'guest'],
    enabled: true,
    securable: { kind: 'dataset', id: ds('customers') },
    createdBy: 'Security & Compliance',
    createdAt: '2026-08-10T09:00:00Z',
  },
  {
    id: 'pol-row-active-orders',
    name: 'Exclude cancelled orders',
    description: 'Analytics dashboards should never see cancelled orders as if they were real demand.',
    type: 'row',
    content: { predicate: "order_status <> 'cancelled'", exceptRoles: [] },
    targetRoles: [],
    enabled: true,
    securable: { kind: 'dataset', id: ds('orders') },
    createdBy: 'analytics-eng',
    createdAt: '2026-08-06T14:20:00Z',
  },
  {
    id: 'pol-mask-email',
    name: 'Mask customer email',
    description: 'Emails are only needed by growth and support tooling — everyone else gets a redacted value.',
    type: 'masking',
    content: { column: 'email', masking: 'redact', expression: '', exceptRoles: ['owner', 'admin'] },
    targetRoles: [],
    enabled: true,
    securable: { kind: 'dataset', id: ds('customers') },
    createdBy: 'Security & Compliance',
    createdAt: '2026-08-10T09:05:00Z',
  },
  {
    id: 'pol-mask-fullname',
    name: 'Hash customer full name',
    description: 'Analytics needs a stable per-customer key, not the real name.',
    type: 'masking',
    content: { column: 'full_name', masking: 'hash', expression: '', exceptRoles: ['owner', 'admin'] },
    targetRoles: [],
    enabled: true,
    securable: { kind: 'dataset', id: ds('customers') },
    createdBy: 'Security & Compliance',
    createdAt: '2026-08-10T09:06:00Z',
  },
  {
    id: 'pol-mask-address',
    name: 'Null out street address',
    description: 'Street-level address is never needed outside fulfillment — null it for every other consumer.',
    type: 'masking',
    content: { column: 'line1', masking: 'null', expression: '', exceptRoles: ['owner', 'admin', 'editor'] },
    targetRoles: [],
    enabled: true,
    securable: { kind: 'dataset', id: ds('customer_addresses') },
    createdBy: 'Security & Compliance',
    createdAt: '2026-08-05T11:30:00Z',
  },
  {
    id: 'pol-proj-transactions',
    name: 'Ledger columns only',
    description: 'Support tooling can see transaction status/type, never the amount or account code.',
    type: 'projection',
    content: { mode: 'deny', columns: ['amount', 'account_code'], exceptRoles: ['owner', 'admin'] },
    targetRoles: ['viewer', 'guest'],
    enabled: true,
    securable: { kind: 'dataset', id: ds('transactions') },
    createdBy: 'finance-eng',
    createdAt: '2026-08-07T08:00:00Z',
  },
  {
    id: 'pol-proj-events',
    name: 'Aggregate-safe columns',
    description: 'Raw campaign_events is huge and semi-PII-adjacent (session-linked) — most roles get a narrow column set.',
    type: 'projection',
    content: { mode: 'allow', columns: ['campaign_id', 'event_type', 'occurred_at'], exceptRoles: ['owner', 'admin', 'editor'] },
    targetRoles: [],
    enabled: false,
    securable: { kind: 'dataset', id: ds('campaign_events') },
    createdBy: 'marketing-analytics',
    createdAt: '2026-07-30T16:00:00Z',
  },
  {
    id: 'pol-join-customers-events',
    name: 'No join with marketing events',
    description: 'Joining customers with raw ad-platform events is the classic re-identification path — neither table has PII alone.',
    type: 'join',
    content: { mode: 'deny', withDataset: ds('campaign_events'), onColumns: [], reason: 'Re-identification risk: session-linked events + customer PII.', exceptRoles: [] },
    targetRoles: [],
    enabled: true,
    securable: { kind: 'dataset', id: ds('customers') },
    createdBy: 'Security & Compliance',
    createdAt: '2026-08-11T10:00:00Z',
  },
  {
    id: 'pol-join-addresses-tickets',
    name: 'Review before joining with support tickets',
    description: 'Not blocked outright, but flagged — combining addresses with ticket free-text needs a second pair of eyes.',
    type: 'join',
    content: { mode: 'require_approval', withDataset: ds('customer_support_tickets'), onColumns: ['customer_id'], reason: 'Free-text ticket fields can leak PII when joined with addresses.', exceptRoles: [] },
    targetRoles: ['editor', 'viewer'],
    enabled: true,
    securable: { kind: 'dataset', id: ds('customer_addresses') },
    createdBy: 'Security & Compliance',
    createdAt: '2026-08-11T10:05:00Z',
  },
];
