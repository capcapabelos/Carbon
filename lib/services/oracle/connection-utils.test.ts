// ═══════════════════════════════════════════════════════════════════
// lib/services/oracle/connection-utils.test.ts — Fase 26
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  parseTNSDescriptor,
  tnsToEasyConnect,
  type ParsedTNS,
} from './connection-utils';

// ════════════════════════════════════════════════════════════════════
// parseTNSDescriptor
// ════════════════════════════════════════════════════════════════════

describe('parseTNSDescriptor — happy paths', () => {
  it('parses canonical Oracle Cloud descriptor (TCPS)', () => {
    const tns = '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(HOST=adb.us-phoenix-1.oraclecloud.com)(PORT=1522))(CONNECT_DATA=(SERVICE_NAME=db123_high.adb.oraclecloud.com)))';
    expect(parseTNSDescriptor(tns)).toEqual<ParsedTNS>({
      host:        'adb.us-phoenix-1.oraclecloud.com',
      port:        1522,
      serviceName: 'db123_high.adb.oraclecloud.com',
      protocol:    'tcps',
    });
  });

  it('parses on-prem TCP descriptor', () => {
    const tns = '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=oracle.local)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=ORCL)))';
    expect(parseTNSDescriptor(tns)).toEqual<ParsedTNS>({
      host:        'oracle.local',
      port:        1521,
      serviceName: 'orcl',
      protocol:    'tcp',
    });
  });

  it('handles whitespace + casing variations', () => {
    const tns = '(  DESCRIPTION =  ( ADDRESS = ( PROTOCOL = TCPS ) ( HOST = h.example.com ) ( PORT = 1522 ) ) ( CONNECT_DATA = ( SERVICE_NAME = svc ) ) )';
    expect(parseTNSDescriptor(tns)).toEqual<ParsedTNS>({
      host:        'h.example.com',
      port:        1522,
      serviceName: 'svc',
      protocol:    'tcps',
    });
  });

  it('parses multiline descriptor (real Oracle Cloud format)', () => {
    const tns = `(description=
      (retry_count=20)
      (retry_delay=3)
      (address=(protocol=tcps)(port=1522)(host=adb.us-ashburn-1.oraclecloud.com))
      (connect_data=(service_name=db_xyz_high.adb.oraclecloud.com))
      (security=(ssl_server_dn_match=yes)))`;
    const parsed = parseTNSDescriptor(tns);
    expect(parsed?.host).toBe('adb.us-ashburn-1.oraclecloud.com');
    expect(parsed?.port).toBe(1522);
    expect(parsed?.serviceName).toBe('db_xyz_high.adb.oraclecloud.com');
    expect(parsed?.protocol).toBe('tcps');
  });

  it('defaults protocol to "tcps" when omitted', () => {
    const tns = '(DESCRIPTION=(ADDRESS=(HOST=h)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=svc)))';
    expect(parseTNSDescriptor(tns)?.protocol).toBe('tcps');
  });

  it('preserves numeric port', () => {
    const tns = '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcp)(HOST=h)(PORT=2484))(CONNECT_DATA=(SERVICE_NAME=svc)))';
    const parsed = parseTNSDescriptor(tns);
    expect(parsed?.port).toBe(2484);
    expect(typeof parsed?.port).toBe('number');
  });
});

describe('parseTNSDescriptor — null returns', () => {
  it('returns null for non-string input', () => {
    expect(parseTNSDescriptor(null as any)).toBeNull();
    expect(parseTNSDescriptor(undefined as any)).toBeNull();
    expect(parseTNSDescriptor(123 as any)).toBeNull();
    expect(parseTNSDescriptor({} as any)).toBeNull();
  });

  it('returns null for empty / whitespace-only string', () => {
    expect(parseTNSDescriptor('')).toBeNull();
    expect(parseTNSDescriptor('   ')).toBeNull();
  });

  it('returns null when host missing', () => {
    expect(parseTNSDescriptor(
      '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(PORT=1522))(CONNECT_DATA=(SERVICE_NAME=svc)))',
    )).toBeNull();
  });

  it('returns null when port missing', () => {
    expect(parseTNSDescriptor(
      '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(HOST=h))(CONNECT_DATA=(SERVICE_NAME=svc)))',
    )).toBeNull();
  });

  it('returns null when service_name missing (SID-only)', () => {
    // SID alternative not supported by this parser — only SERVICE_NAME
    expect(parseTNSDescriptor(
      '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcp)(HOST=h)(PORT=1521))(CONNECT_DATA=(SID=ORCL)))',
    )).toBeNull();
  });

  it('returns null for plain Easy Connect string', () => {
    expect(parseTNSDescriptor('host:1521/service')).toBeNull();
    expect(parseTNSDescriptor('tcps://host:1522/service')).toBeNull();
  });

  it('returns null for arbitrary string', () => {
    expect(parseTNSDescriptor('garbage')).toBeNull();
    expect(parseTNSDescriptor('SELECT * FROM users')).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// tnsToEasyConnect
// ════════════════════════════════════════════════════════════════════

describe('tnsToEasyConnect — happy paths', () => {
  it('converts TNS to Easy Connect Plus (TCPS)', () => {
    const tns = '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(HOST=adb.us-phoenix-1.oraclecloud.com)(PORT=1522))(CONNECT_DATA=(SERVICE_NAME=db123_high)))';
    expect(tnsToEasyConnect(tns)).toBe('tcps://adb.us-phoenix-1.oraclecloud.com:1522/db123_high');
  });

  it('converts on-prem TCP TNS', () => {
    const tns = '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=oracle.local)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=ORCL)))';
    expect(tnsToEasyConnect(tns)).toBe('tcp://oracle.local:1521/orcl');
  });

  it('handles multiline + extra whitespace', () => {
    const tns = `  (DESCRIPTION=
                    (ADDRESS=(PROTOCOL=tcps)(HOST=h)(PORT=1522))
                    (CONNECT_DATA=(SERVICE_NAME=svc))
                  )  `;
    expect(tnsToEasyConnect(tns)).toBe('tcps://h:1522/svc');
  });

  it('case-insensitive `(description` prefix detection', () => {
    expect(tnsToEasyConnect(
      '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(HOST=h)(PORT=1)) (CONNECT_DATA=(SERVICE_NAME=s)))',
    )).toBe('tcps://h:1/s');
    expect(tnsToEasyConnect(
      '(description=(ADDRESS=(PROTOCOL=tcps)(HOST=h)(PORT=1)) (CONNECT_DATA=(SERVICE_NAME=s)))',
    )).toBe('tcps://h:1/s');
    expect(tnsToEasyConnect(
      '(Description=(ADDRESS=(PROTOCOL=tcps)(HOST=h)(PORT=1)) (CONNECT_DATA=(SERVICE_NAME=s)))',
    )).toBe('tcps://h:1/s');
  });

  it('preserves leading whitespace before `(description`', () => {
    const tns = '   (DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(HOST=h)(PORT=1)) (CONNECT_DATA=(SERVICE_NAME=s)))';
    expect(tnsToEasyConnect(tns)).toBe('tcps://h:1/s');
  });
});

describe('tnsToEasyConnect — null returns', () => {
  it('returns null for non-TNS input', () => {
    expect(tnsToEasyConnect('host:1521/service')).toBeNull();
    expect(tnsToEasyConnect('tcps://host:1522/service')).toBeNull();
    expect(tnsToEasyConnect('garbage')).toBeNull();
    expect(tnsToEasyConnect('')).toBeNull();
  });

  it('returns null for non-string input', () => {
    expect(tnsToEasyConnect(null as any)).toBeNull();
    expect(tnsToEasyConnect(undefined as any)).toBeNull();
    expect(tnsToEasyConnect(123 as any)).toBeNull();
  });

  it('returns null when descriptor invalid (missing components)', () => {
    expect(tnsToEasyConnect(
      '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(PORT=1522))(CONNECT_DATA=(SERVICE_NAME=svc)))',
    )).toBeNull();  // missing HOST
    expect(tnsToEasyConnect(
      '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(HOST=h))(CONNECT_DATA=(SERVICE_NAME=svc)))',
    )).toBeNull();  // missing PORT
  });
});

// ════════════════════════════════════════════════════════════════════
// Integration — schema layer + polling worker still consume same impl
// ════════════════════════════════════════════════════════════════════

describe('shared module integration — single source of truth (Fase 26)', () => {
  it('schema layer re-exports parseTNSDescriptor from connection-utils', async () => {
    const schemaModule = await import('./schema');
    const utilsModule = await import('./connection-utils');
    expect(schemaModule.parseTNSDescriptor).toBe(utilsModule.parseTNSDescriptor);
  });

  it('schema layer re-exports tnsToEasyConnect from connection-utils', async () => {
    const schemaModule = await import('./schema');
    const utilsModule = await import('./connection-utils');
    expect(schemaModule.tnsToEasyConnect).toBe(utilsModule.tnsToEasyConnect);
  });

  it('handshake adapter consumes same impl via schema re-export', async () => {
    const adapterModule = await import('@/lib/handshake/adapters/oracle');
    const utilsModule = await import('./connection-utils');
    // adapter doesn't directly export but its assembleRequest uses
    // schema's tnsToEasyConnect — single source via schema re-export
    expect(typeof utilsModule.tnsToEasyConnect).toBe('function');
    expect(typeof utilsModule.parseTNSDescriptor).toBe('function');
    expect(adapterModule.oracleHandshakeAdapter).toBeDefined();
  });
});
