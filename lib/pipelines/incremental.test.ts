// lib/pipelines/incremental.test.ts
import { describe, it, expect } from 'vitest';
import {
  planArtifactBuild,
  deltaPredicate,
  watermarkLowerBound,
  windowAllowsDelta,
  EPOCH_WATERMARK,
} from './incremental';

describe('planArtifactBuild', () => {
  it('snapshot → truncate + full rebuild, stamps SNAPSHOT', () => {
    expect(planArtifactBuild('snapshot')).toEqual({
      strategy: 'snapshot', truncate: true, outputTxnType: 'SNAPSHOT',
    });
  });

  it('incremental → append-delta, no truncate, stamps APPEND', () => {
    expect(planArtifactBuild('incremental')).toEqual({
      strategy: 'append-delta', truncate: false, outputTxnType: 'APPEND',
    });
  });
});

describe('deltaPredicate', () => {
  const sql = deltaPredicate('$1', '$4', '$5');

  it('windows the read to (low, high] via the unified transactions view', () => {
    expect(sql).toContain('FROM dataset_transactions_all');
    expect(sql).toContain('committed_at > $4');
    expect(sql).toContain('committed_at <= $5');
    expect(sql).toContain('dataset_id = $1');
    // half-open lower / closed upper — never re-reads the lower bound,
    // never half-reads a mid-build commit.
    expect(sql).toMatch(/committed_at > \$4/);
    expect(sql).toMatch(/committed_at <= \$5/);
  });

  it('uses only parameter placeholders — no value interpolation', () => {
    // No raw quotes / timestamps leaked into the SQL.
    expect(sql).not.toMatch(/'\d{4}-/);
    expect(deltaPredicate('$1', '$2', '$3')).toContain('committed_at > $2');
  });
});

describe('watermarkLowerBound', () => {
  it('falls back to EPOCH on the first incremental build (null/undefined)', () => {
    expect(watermarkLowerBound(null)).toBe(EPOCH_WATERMARK);
    expect(watermarkLowerBound(undefined)).toBe(EPOCH_WATERMARK);
    expect(EPOCH_WATERMARK).toBe('-infinity');
  });

  it('passes a real stored watermark through', () => {
    expect(watermarkLowerBound('2026-06-01T00:00:00Z')).toBe('2026-06-01T00:00:00Z');
  });
});

describe('windowAllowsDelta', () => {
  it('all-append window can be appended', () => {
    expect(windowAllowsDelta(['APPEND'])).toBe(true);
    expect(windowAllowsDelta(['APPEND', 'APPEND', 'UPDATE'])).toBe(true);
  });

  it('any SNAPSHOT in the window forces a full rebuild', () => {
    expect(windowAllowsDelta(['APPEND', 'SNAPSHOT'])).toBe(false);
    expect(windowAllowsDelta(['SNAPSHOT'])).toBe(false);
  });

  it('empty window is a valid no-op append', () => {
    expect(windowAllowsDelta([])).toBe(true);
  });
});
