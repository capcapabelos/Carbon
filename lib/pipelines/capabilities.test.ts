// lib/pipelines/capabilities.test.ts
// Phase 5 — probe + helper tests using a mocked query function (the
// real DB connection lives in `runtime.ts` and isn't exercised here).

import { describe, expect, it, vi } from 'vitest';
import {
  probeCapabilities,
  hasCapability,
  capabilityLabel,
  type RuntimeCapabilities,
} from './capabilities';

describe('probeCapabilities()', () => {
  it('detects PostGIS + pgcrypto when both are installed', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [
        { extname: 'postgis' },
        { extname: 'pgcrypto' },
      ] })
      .mockResolvedValueOnce({ rows: [{ server_version_num: '150004' }] });
    const caps = await probeCapabilities(query);
    expect(caps.postgis).toBe(true);
    expect(caps.pgcrypto).toBe(true);
    expect(caps.pgVersion).toBe(15);
  });

  it('returns false flags when extensions are absent', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ server_version_num: '140002' }] });
    const caps = await probeCapabilities(query);
    expect(caps.postgis).toBe(false);
    expect(caps.pgcrypto).toBe(false);
    expect(caps.pgVersion).toBe(14);
  });

  it('parses an older PG13 version correctly', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ extname: 'pgcrypto' }] })
      .mockResolvedValueOnce({ rows: [{ server_version_num: '130012' }] });
    const caps = await probeCapabilities(query);
    expect(caps.pgVersion).toBe(13);
    expect(caps.pgcrypto).toBe(true);
    expect(caps.postgis).toBe(false);
  });

  it('handles missing server_version_num gracefully (returns 0)', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const caps = await probeCapabilities(query);
    expect(caps.pgVersion).toBe(0);
  });
});

describe('hasCapability()', () => {
  const caps: RuntimeCapabilities = { postgis: true, pgcrypto: false, pgVersion: 15 };

  it('returns the postgis flag', () => {
    expect(hasCapability(caps, 'postgis')).toBe(true);
  });
  it('returns the pgcrypto flag', () => {
    expect(hasCapability(caps, 'pgcrypto')).toBe(false);
  });
  it('returns true for pg14 when pgVersion >= 14', () => {
    expect(hasCapability(caps, 'pg14')).toBe(true);
    expect(hasCapability({ ...caps, pgVersion: 14 }, 'pg14')).toBe(true);
  });
  it('returns false for pg14 when pgVersion < 14', () => {
    expect(hasCapability({ ...caps, pgVersion: 13 }, 'pg14')).toBe(false);
    expect(hasCapability({ ...caps, pgVersion: 0 },  'pg14')).toBe(false);
  });
});

describe('capabilityLabel()', () => {
  it('produces a human-readable label per capability', () => {
    expect(capabilityLabel('postgis')).toContain('PostGIS');
    expect(capabilityLabel('pgcrypto')).toContain('pgcrypto');
    expect(capabilityLabel('pg14')).toContain('PostgreSQL 14');
  });
});
