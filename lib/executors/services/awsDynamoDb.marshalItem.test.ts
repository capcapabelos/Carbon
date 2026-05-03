// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/awsDynamoDb.marshalItem.test.ts — Fase 8.3
//
// Tests focalizados del helper `marshalItem` del executor. Cubre:
//
//   · Comportamiento legacy heurístico (sin hints) — backward-compat.
//   · Fase 8.3 — hints stringSet/numberSet/binarySet emiten SS/NS/BS
//     correctamente (cierra Bug 3 del audit Fase 7.5).
//   · In-format check extendido a SS/NS/BS/B (defensa contra
//     double-wrap si un value pre-marshalado se cuela).
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { marshalItem } from './awsDynamoDb.executor';

// ════════════════════════════════════════════════════════════════════
// Legacy heurístico (sin hints) — comportamiento pre-Fase 8.3
// ════════════════════════════════════════════════════════════════════

describe('marshalItem — legacy heuristic (no hints)', () => {
  it('string → S', () => {
    expect(marshalItem({ name: 'Alice' })).toEqual({ name: { S: 'Alice' } });
  });

  it('number → N (stringified)', () => {
    expect(marshalItem({ age: 42 })).toEqual({ age: { N: '42' } });
  });

  it('boolean → BOOL', () => {
    expect(marshalItem({ active: true })).toEqual({ active: { BOOL: true } });
  });

  it('null → NULL', () => {
    expect(marshalItem({ data: null })).toEqual({ data: { NULL: true } });
  });

  it('array → L (default)', () => {
    expect(marshalItem({ tags: ['a', 'b'] })).toEqual({
      tags: { L: [{ S: 'a' }, { S: 'b' }] },
    });
  });

  it('object → M (recursive)', () => {
    expect(marshalItem({ meta: { tier: 'gold' } })).toEqual({
      meta: { M: { tier: { S: 'gold' } } },
    });
  });

  it('pre-marshaled S/N/BOOL/NULL/L/M passes through', () => {
    expect(marshalItem({ x: { S: 'pre' } })).toEqual({ x: { S: 'pre' } });
    expect(marshalItem({ x: { N: '42' } })).toEqual({ x: { N: '42' } });
    expect(marshalItem({ x: { BOOL: false } })).toEqual({ x: { BOOL: false } });
    expect(marshalItem({ x: { NULL: true } })).toEqual({ x: { NULL: true } });
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 8.3 — Set hints emit SS/NS/BS
// ════════════════════════════════════════════════════════════════════

describe('marshalItem — set hints (Fase 8.3)', () => {
  it('hint stringSet → emits SS instead of L', () => {
    const out = marshalItem(
      { tags: ['vip', 'beta'] },
      { tags: 'awsdynamodb:stringSet' },
    );
    expect(out).toEqual({ tags: { SS: ['vip', 'beta'] } });
  });

  it('hint stringSet coerces non-string elements to string', () => {
    const out = marshalItem(
      { tags: ['vip', 42, true] },
      { tags: 'awsdynamodb:stringSet' },
    );
    expect(out).toEqual({ tags: { SS: ['vip', '42', 'true'] } });
  });

  it('hint numberSet → emits NS with stringified numbers (DynamoDB convention)', () => {
    const out = marshalItem(
      { scores: [1, 2.5, 3] },
      { scores: 'awsdynamodb:numberSet' },
    );
    expect(out).toEqual({ scores: { NS: ['1', '2.5', '3'] } });
  });

  it('hint binarySet → emits BS with raw values preserved', () => {
    const blob1 = new Uint8Array([1, 2]);
    const blob2 = new Uint8Array([3, 4]);
    const out = marshalItem(
      { blobs: [blob1, blob2] },
      { blobs: 'awsdynamodb:binarySet' },
    );
    expect(out).toEqual({ blobs: { BS: [blob1, blob2] } });
  });

  it('hint list → falls through to legacy heuristic (still emits L)', () => {
    const out = marshalItem(
      { items: ['a', 1, true] },
      { items: 'awsdynamodb:list' },
    );
    expect(out).toEqual({
      items: { L: [{ S: 'a' }, { N: '1' }, { BOOL: true }] },
    });
  });

  it('hint string on a non-array value → no override (heuristic gana)', () => {
    const out = marshalItem(
      { name: 'Alice' },
      { name: 'awsdynamodb:string' },
    );
    expect(out).toEqual({ name: { S: 'Alice' } });
  });

  it('mixed: hint applies only to specified field', () => {
    const out = marshalItem(
      { tags: ['vip'], regular: ['a', 'b'], meta: { x: 1 } },
      { tags: 'awsdynamodb:stringSet' },
    );
    expect(out.tags).toEqual({ SS: ['vip'] });
    expect(out.regular).toEqual({ L: [{ S: 'a' }, { S: 'b' }] });
    expect(out.meta).toEqual({ M: { x: { N: '1' } } });
  });

  it('unknown hint → falls through to heuristic', () => {
    const out = marshalItem(
      { x: ['a'] },
      { x: 'awsdynamodb:nonexistent' as string },
    );
    expect(out).toEqual({ x: { L: [{ S: 'a' }] } });
  });

  it('hint set on non-array → falls through (no double-wrap)', () => {
    // Defensive: if user mismatches hint with value type, marshalItem
    // doesn't crash — it just runs the heuristic.
    const out = marshalItem(
      { tags: 'not-an-array' },
      { tags: 'awsdynamodb:stringSet' },
    );
    expect(out).toEqual({ tags: { S: 'not-an-array' } });
  });
});

// ════════════════════════════════════════════════════════════════════
// In-format check extension (Fase 8.3 — pre-marshaled SS/NS/BS pass through)
// ════════════════════════════════════════════════════════════════════

describe('marshalItem — in-format check includes SS/NS/BS/B', () => {
  it('pre-marshaled SS passes through (no double-wrap)', () => {
    expect(marshalItem({ tags: { SS: ['a', 'b'] } })).toEqual({
      tags: { SS: ['a', 'b'] },
    });
  });

  it('pre-marshaled NS passes through', () => {
    expect(marshalItem({ scores: { NS: ['1', '2'] } })).toEqual({
      scores: { NS: ['1', '2'] },
    });
  });

  it('pre-marshaled BS passes through', () => {
    const blob = new Uint8Array([1]);
    expect(marshalItem({ blobs: { BS: [blob] } })).toEqual({
      blobs: { BS: [blob] },
    });
  });

  it('pre-marshaled B passes through', () => {
    const blob = new Uint8Array([1, 2]);
    expect(marshalItem({ data: { B: blob } })).toEqual({
      data: { B: blob },
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// Empty hints map → no-op (backward-compat)
// ════════════════════════════════════════════════════════════════════

describe('marshalItem — empty/undefined hints map', () => {
  it('undefined hints → legacy heuristic', () => {
    expect(marshalItem({ tags: ['a'] }, undefined)).toEqual({
      tags: { L: [{ S: 'a' }] },
    });
  });

  it('empty hints → legacy heuristic', () => {
    expect(marshalItem({ tags: ['a'] }, {})).toEqual({
      tags: { L: [{ S: 'a' }] },
    });
  });
});
