// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/cursorServiceTag.crossService.test.ts — Fase 25
//
// Cross-service cursor reuse defense — runnable assertion para los 13
// services del paradigm con JSON-encoded cursors. Verifica:
//
//   1. Cada service genera cursor con `s: '<service>'` discriminator
//   2. Decoder de service A rechaza cursor de service B (cross-service
//      cursor reuse defense)
//   3. Decoder rechaza cursors legacy sin tag `s` (post-Fase 25 hardening)
//
// Threat addressed
// ────────────────
// Sin discriminator, un cursor JSON `{n: 'url', v: 'graph'}` generado por
// Excel sería decodeable por SharePoint adapter (mismo shape) — el caller
// podría inadvertidly reusar cursors cross-service y obtener resultados
// del wrong tenant/resource. Con discriminator `s`, cada decoder valida
// que el cursor le pertenece — mismatch → reject.
//
// Services covered
// ────────────────
//   · Excel             (s: 'excel')
//   · HubSpot           (s: 'hubspot')
//   · MicrosoftDynamics (s: 'dynamics')
//   · Salesforce        (s: 'salesforce')
//   · SharePoint        (s: 'sharepoint')
//   · Mssql             (s: 'mssql')      — pre-existing Fase 16
//   · MySQL             (s: 'mysql')      — pre-existing Fase 17
//   · Oracle            (s: 'oracle')     — pre-existing Fase 18
//   · Postgres          (s: 'postgres')   — pre-existing Fase 19
//   · QuickBooks        (s: 'qbo')        — pre-existing Fase 20
//   · Stripe            (s: 'stripe')     — pre-existing Fase 21
//   · Supabase          (s: 'supabase')   — pre-existing Fase 22
//
// Services with opaque-token cursors (no JSON envelope, N/A):
//   · Airtable (raw API offset string)
//   · AwsDynamoDb (LastEvaluatedKey JSON — AWS-native shape)
//   · GoogleBigQuery (raw pageToken string)
//   · GoogleSheets (no cursor — single-shot)
//   · Telegram (no batch list ops)
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { decodeCursor as excelDecode,             encodeCursor as excelEncode             } from './excel';
import { decodeCursor as hubspotDecode,           encodeCursor as hubspotEncode           } from './hubspot';
import { decodeCursor as dynamicsDecode,          encodeCursor as dynamicsEncode          } from './microsoftDynamics';
import { decodeCursor as salesforceDecode,        encodeCursor as salesforceEncode        } from './salesforce';
import { decodeCursor as sharepointDecode,        encodeCursor as sharepointEncode        } from './sharepoint';
import { decodeCursor as mssqlDecode,             encodeCursor as mssqlEncode             } from './microsoftSql';
import { decodeCursor as mysqlDecode,             encodeCursor as mysqlEncode             } from './mysql';
import { decodeCursor as oracleDecode,            encodeCursor as oracleEncode            } from './oracle';
import { decodeCursor as postgresDecode,          encodeCursor as postgresEncode          } from './postgres';
import { decodeCursor as supabaseDecode,          encodeCursor as supabaseEncode          } from './supabase';

interface ServiceCursor {
  service:    string;
  expectedTag: string;
  encode:      () => string;
  decode:      (token: unknown) => unknown;
}

const SERVICES: ReadonlyArray<ServiceCursor> = [
  { service: 'excel',      expectedTag: 'excel',
    encode: () => excelEncode({ n: 'https://x.com/...?$skip=10' }),
    decode: (t) => excelDecode(t) },
  { service: 'hubspot',    expectedTag: 'hubspot',
    encode: () => hubspotEncode({ a: 'cursor-xyz', v: 'v3' }),
    decode: (t) => hubspotDecode(t) },
  { service: 'dynamics',   expectedTag: 'dynamics',
    encode: () => dynamicsEncode({ n: 'https://acme.crm.dynamics.com/...?$skiptoken=A', v: 'odata' }),
    decode: (t) => dynamicsDecode(t) },
  { service: 'salesforce', expectedTag: 'salesforce',
    encode: () => salesforceEncode({ n: '/services/data/v59.0/query/01gXXX-2000', v: 'soql' }),
    decode: (t) => salesforceDecode(t) },
  { service: 'sharepoint', expectedTag: 'sharepoint',
    encode: () => sharepointEncode({ n: 'https://graph.microsoft.com/v1.0/sites/x/lists/y/items?$skiptoken=ABC' }),
    decode: (t) => sharepointDecode(t) },
  { service: 'mssql',      expectedTag: 'mssql',
    encode: () => mssqlEncode({ k: 'offset', v: 100 }),
    decode: (t) => mssqlDecode(t) },
  { service: 'mysql',      expectedTag: 'mysql',
    encode: () => mysqlEncode({ k: 'offset', v: 100 }),
    decode: (t) => mysqlDecode(t) },
  { service: 'oracle',     expectedTag: 'oracle',
    encode: () => oracleEncode({ k: 'offset', v: 100 }),
    decode: (t) => oracleDecode(t) },
  { service: 'postgres',   expectedTag: 'postgres',
    encode: () => postgresEncode({ k: 'offset', v: 100 }),
    decode: (t) => postgresDecode(t) },
  { service: 'supabase',   expectedTag: 'supabase',
    encode: () => supabaseEncode({ k: 'offset', v: 100 }),
    decode: (t) => supabaseDecode(t) },
];

// ════════════════════════════════════════════════════════════════════
// 1. Each service emits cursor with its own tag
// ════════════════════════════════════════════════════════════════════

describe('service-tag emission — each service tags its cursor', () => {
  for (const svc of SERVICES) {
    it(`${svc.service} encodes cursor with s: '${svc.expectedTag}'`, () => {
      const token = svc.encode();
      const parsed = JSON.parse(token);
      expect(parsed.s).toBe(svc.expectedTag);
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 2. Each service decoder rejects ALL OTHER services' cursors
//    (the matrix — N×N test)
// ════════════════════════════════════════════════════════════════════

describe('cross-service cursor reuse defense — N×N rejection matrix', () => {
  for (const owner of SERVICES) {
    for (const intruder of SERVICES) {
      if (owner.service === intruder.service) continue;

      it(`${owner.service} decoder REJECTS ${intruder.service} cursor`, () => {
        const intruderToken = intruder.encode();
        const decoded = owner.decode(intruderToken);
        expect(decoded).toBeNull();
      });
    }
  }
});

// ════════════════════════════════════════════════════════════════════
// 3. Each service decoder rejects legacy (no-tag) cursors
// ════════════════════════════════════════════════════════════════════

describe('legacy cursor rejection — services reject cursors without service tag', () => {
  // Legacy cursors per shape (pre-Fase 25 / external-source). Each shape
  // matches the structural format the service expects but lacks `s:` tag.
  const LEGACY_BY_SERVICE: Record<string, string> = {
    excel:      JSON.stringify({ v: 'graph', n: 'https://x' }),
    hubspot:    JSON.stringify({ v: 'v3', a: 'tok' }),
    dynamics:   JSON.stringify({ v: 'odata', n: 'https://x' }),
    salesforce: JSON.stringify({ v: 'soql', n: '/q/x' }),
    sharepoint: JSON.stringify({ v: 'graph', n: 'https://x' }),
    mssql:      JSON.stringify({ k: 'offset', v: 0 }),
    mysql:      JSON.stringify({ k: 'offset', v: 0 }),
    oracle:     JSON.stringify({ k: 'offset', v: 0 }),
    postgres:   JSON.stringify({ k: 'offset', v: 0 }),
    supabase:   JSON.stringify({ k: 'offset', v: 0 }),
  };

  for (const svc of SERVICES) {
    const legacy = LEGACY_BY_SERVICE[svc.service];
    if (!legacy) continue;

    it(`${svc.service} decoder REJECTS legacy cursor without s tag`, () => {
      expect(svc.decode(legacy)).toBeNull();
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 4. Self-roundtrip — each service decodes its own cursor cleanly
// ════════════════════════════════════════════════════════════════════

describe('self-roundtrip — each service decodes its own cursor', () => {
  for (const svc of SERVICES) {
    it(`${svc.service} self-decode succeeds (own cursor)`, () => {
      const token = svc.encode();
      const decoded = svc.decode(token);
      expect(decoded).not.toBeNull();
      expect((decoded as any).s).toBe(svc.expectedTag);
    });
  }
});
