// lib/pipelines/transformPaths.test.ts
// Phase B — pure-function unit tests for the transform_paths module.
// `applyTransformPath` requires a live pg connection so it isn't
// exercised here; integration coverage lives in the e2e suite.

import { describe, expect, it } from 'vitest';
import { nextTransformPathName } from './transformPaths';

describe('nextTransformPathName()', () => {
  it('returns "Transform path (1)" when the pipeline is empty', () => {
    expect(nextTransformPathName([])).toBe('Transform path (1)');
  });

  it('increments past the highest existing canonical number', () => {
    expect(nextTransformPathName([
      'Transform path (1)',
      'Transform path (2)',
      'Transform path (3)',
    ])).toBe('Transform path (4)');
  });

  it('handles non-contiguous numbering (gaps from deletions)', () => {
    expect(nextTransformPathName([
      'Transform path (1)',
      'Transform path (4)',
      'Transform path (7)',
    ])).toBe('Transform path (8)');
  });

  it('ignores user-renamed entries that don\'t match the canonical pattern', () => {
    expect(nextTransformPathName([
      'My favourite branch',
      'Transform path (2)',
      'Cleanup',
    ])).toBe('Transform path (3)');
  });

  it('starts at (1) when only non-canonical names exist', () => {
    expect(nextTransformPathName([
      'My branch',
      'Another one',
    ])).toBe('Transform path (1)');
  });

  it('handles double-digit numbers correctly', () => {
    expect(nextTransformPathName([
      'Transform path (1)',
      'Transform path (10)',
      'Transform path (2)',
    ])).toBe('Transform path (11)');
  });

  it('rejects malformed near-matches that aren\'t the exact canonical form', () => {
    expect(nextTransformPathName([
      'Transform path 1',          // missing parens
      'Transform path (a)',        // non-numeric
      'transform path (5)',        // wrong case
      'Transform path (5) extra',  // suffix
    ])).toBe('Transform path (1)');
  });
});
