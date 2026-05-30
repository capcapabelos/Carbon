// lib/ml/registry/external-output-validator.test.ts
//
// Pins the validator contract:
//   • extractPredictions: every canonical shape + null on garbage
//   • valueMatchesType: every MLflow scalar + edge cases
//   • validateUpstreamResponse:
//       - empty outputs → no-op pass (gate for "no signature declared")
//       - happy path multi-row
//       - field missing (required vs optional)
//       - type mismatch (each declared type → wrong-shape value)
//       - extras allowed (enrichment is not drift)
//       - scalar-only response coercion
//       - SHAPE_UNRECOGNISED at top + per-row

import { describe, expect, it } from 'vitest';

import {
  extractPredictions,
  validateUpstreamResponse,
  valueMatchesType,
} from './external-output-validator';
import type { ModelSignatureField } from './types';


// ──────────────────────────────────────────────────────────────────
// extractPredictions
// ──────────────────────────────────────────────────────────────────


describe('extractPredictions — recognised shapes', () => {
  it('returns the body verbatim when it is already an array', () => {
    const arr = [{ y: 0.1 }, { y: 0.2 }];
    expect(extractPredictions(arr)).toBe(arr);
  });

  it('unwraps `predictions` when present', () => {
    expect(extractPredictions({ predictions: [{ y: 1 }] })).toEqual([{ y: 1 }]);
  });

  it('unwraps `outputs` when present', () => {
    expect(extractPredictions({ outputs: [{ y: 1 }] })).toEqual([{ y: 1 }]);
  });

  it('prefers `predictions` over `outputs` when both are arrays', () => {
    const out = extractPredictions({ predictions: [{ a: 1 }], outputs: [{ b: 2 }] });
    expect(out).toEqual([{ a: 1 }]);
  });

  it('wraps a single object in a 1-element array', () => {
    expect(extractPredictions({ score: 0.42 })).toEqual([{ score: 0.42 }]);
  });
});


describe('extractPredictions — unrecognised', () => {
  it('returns null for null / undefined', () => {
    expect(extractPredictions(null)).toBeNull();
    expect(extractPredictions(undefined)).toBeNull();
  });

  it('returns null for scalars at the top level', () => {
    expect(extractPredictions(42)).toBeNull();
    expect(extractPredictions('hello')).toBeNull();
    expect(extractPredictions(true)).toBeNull();
  });
});


// ──────────────────────────────────────────────────────────────────
// valueMatchesType
// ──────────────────────────────────────────────────────────────────


describe('valueMatchesType — boolean', () => {
  it('accepts booleans, rejects everything else', () => {
    expect(valueMatchesType(true,  'boolean')).toBeNull();
    expect(valueMatchesType(false, 'boolean')).toBeNull();
    expect(valueMatchesType(0,     'boolean')).not.toBeNull();
    expect(valueMatchesType('y',   'boolean')).not.toBeNull();
  });
});


describe('valueMatchesType — integer / long', () => {
  it('accepts integer numbers', () => {
    expect(valueMatchesType(0,    'integer')).toBeNull();
    expect(valueMatchesType(42,   'integer')).toBeNull();
    expect(valueMatchesType(-7,   'long')).toBeNull();
  });

  it('rejects floats and non-numbers', () => {
    expect(valueMatchesType(1.5, 'integer')).not.toBeNull();
    expect(valueMatchesType('1', 'integer')).not.toBeNull();
    expect(valueMatchesType(true, 'long')).not.toBeNull();
  });
});


describe('valueMatchesType — float / double', () => {
  it('accepts any finite number', () => {
    expect(valueMatchesType(1.5, 'float')).toBeNull();
    expect(valueMatchesType(-7,  'double')).toBeNull();
    expect(valueMatchesType(0,   'double')).toBeNull();
  });

  it('rejects NaN / Infinity', () => {
    expect(valueMatchesType(NaN,      'float')).not.toBeNull();
    expect(valueMatchesType(Infinity, 'double')).not.toBeNull();
  });

  it('rejects non-numbers', () => {
    expect(valueMatchesType('1.5', 'float')).not.toBeNull();
  });
});


describe('valueMatchesType — string', () => {
  it('accepts strings only', () => {
    expect(valueMatchesType('hi', 'string')).toBeNull();
    expect(valueMatchesType(42,   'string')).not.toBeNull();
  });
});


describe('valueMatchesType — binary', () => {
  it('accepts strings (base64 wire) and Uint8Array', () => {
    expect(valueMatchesType('aGVsbG8=', 'binary')).toBeNull();
    expect(valueMatchesType(new Uint8Array([1, 2, 3]), 'binary')).toBeNull();
  });

  it('rejects everything else', () => {
    expect(valueMatchesType(42, 'binary')).not.toBeNull();
  });
});


describe('valueMatchesType — datetime', () => {
  it('accepts ISO-8601 strings', () => {
    expect(valueMatchesType('2026-05-29T12:00:00Z', 'datetime')).toBeNull();
  });

  it('accepts epoch millis numbers', () => {
    expect(valueMatchesType(1717_000_000_000, 'datetime')).toBeNull();
  });

  it('rejects unparseable strings', () => {
    expect(valueMatchesType('yesterday', 'datetime')).not.toBeNull();
  });
});


describe('valueMatchesType — unknown types pass through', () => {
  it('does not reject values for a declared type we do not know', () => {
    // Forward-compat: a new MLflow type lands; the validator should
    // not retroactively start rejecting older content.
    expect(valueMatchesType({ embedding: [1, 2] }, 'tensor')).toBeNull();
  });
});


describe('valueMatchesType — nullish always passes', () => {
  it('does not reject null / undefined (optionality handled upstream)', () => {
    expect(valueMatchesType(null,      'integer')).toBeNull();
    expect(valueMatchesType(undefined, 'string')).toBeNull();
  });
});


// ──────────────────────────────────────────────────────────────────
// validateUpstreamResponse
// ──────────────────────────────────────────────────────────────────


function fields(...spec: Array<[string, string, boolean?]>): ModelSignatureField[] {
  return spec.map(([name, type, optional]) => ({ name, type, optional }));
}


describe('validateUpstreamResponse — gating', () => {
  it('returns ok when outputs is empty (no signature declared)', () => {
    const out = validateUpstreamResponse({ literally: 'anything' }, []);
    expect(out).toEqual({ ok: true });
  });
});


describe('validateUpstreamResponse — happy path', () => {
  it('passes when every row matches every declared field', () => {
    const outputs = fields(['score', 'float'], ['label', 'string']);
    const out = validateUpstreamResponse(
      { predictions: [
        { score: 0.9, label: 'churn' },
        { score: 0.1, label: 'retain' },
      ] },
      outputs,
    );
    expect(out).toEqual({ ok: true });
  });

  it('passes when upstream returns extras (enrichment is not drift)', () => {
    const outputs = fields(['score', 'float']);
    const out = validateUpstreamResponse(
      [{ score: 0.5, model_version: 'v3', confidence: 0.9 }],
      outputs,
    );
    expect(out).toEqual({ ok: true });
  });

  it('passes when an optional field is absent', () => {
    const outputs = fields(['score', 'float'], ['explanation', 'string', /*optional*/ true]);
    const out = validateUpstreamResponse([{ score: 0.5 }], outputs);
    expect(out).toEqual({ ok: true });
  });

  it('passes when the response is a single object and signature has named fields', () => {
    const outputs = fields(['score', 'float']);
    const out = validateUpstreamResponse({ score: 0.5 }, outputs);
    expect(out).toEqual({ ok: true });
  });
});


describe('validateUpstreamResponse — SHAPE_UNRECOGNISED', () => {
  it('flags top-level when the body is null', () => {
    const out = validateUpstreamResponse(null, fields(['score', 'float']));
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.errors[0]?.code).toBe('SHAPE_UNRECOGNISED');
      expect(out.errors[0]?.path).toBe('$');
    }
  });

  it('flags a per-row mismatch when a row is itself an array', () => {
    const out = validateUpstreamResponse(
      { predictions: [[0.5], [0.6]] },
      fields(['score', 'float'], ['label', 'string']),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.errors[0]?.code).toBe('SHAPE_UNRECOGNISED');
      expect(out.errors[0]?.path).toMatch(/predictions\[0\]/);
    }
  });
});


describe('validateUpstreamResponse — scalar coercion (single declared field)', () => {
  it('coerces a scalar row into the single declared field', () => {
    const out = validateUpstreamResponse(
      { predictions: [0.5, 0.6] },
      fields(['score', 'float']),
    );
    expect(out).toEqual({ ok: true });
  });

  it('reports TYPE_MISMATCH when the scalar row violates the declared type', () => {
    const out = validateUpstreamResponse(
      { predictions: ['high', 'low'] },
      fields(['score', 'float']),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.errors[0]?.code).toBe('TYPE_MISMATCH');
      expect(out.errors[0]?.expected).toBe('float');
    }
  });
});


describe('validateUpstreamResponse — FIELD_MISSING', () => {
  it('reports each row that drops a required field', () => {
    const out = validateUpstreamResponse(
      { predictions: [
        { score: 0.9 },              // missing label
        { score: 0.1, label: 'x' },
        { score: 0.2 },              // missing label
      ] },
      fields(['score', 'float'], ['label', 'string']),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.errors).toHaveLength(2);
      expect(out.errors.every((e) => e.code === 'FIELD_MISSING')).toBe(true);
      expect(out.errors.map((e) => e.path)).toEqual([
        '$.predictions[0].label',
        '$.predictions[2].label',
      ]);
    }
  });

  it('does NOT report an optional field as missing', () => {
    const out = validateUpstreamResponse(
      { predictions: [{ score: 0.5 }] },
      fields(['score', 'float'], ['explanation', 'string', /*optional*/ true]),
    );
    expect(out).toEqual({ ok: true });
  });
});


describe('validateUpstreamResponse — TYPE_MISMATCH', () => {
  it('reports per-row, per-field type mismatches', () => {
    const out = validateUpstreamResponse(
      { predictions: [{ score: 'high', label: 'churn' }] },
      fields(['score', 'float'], ['label', 'string']),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.errors).toHaveLength(1);
      expect(out.errors[0]).toMatchObject({
        code: 'TYPE_MISMATCH',
        path: '$.predictions[0].score',
        expected: 'float',
        actual: 'string',
      });
    }
  });

  it('reports multiple mismatches in the same row', () => {
    const out = validateUpstreamResponse(
      { predictions: [{ score: 'high', label: 42 }] },
      fields(['score', 'float'], ['label', 'string']),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.errors).toHaveLength(2);
    }
  });
});


describe('validateUpstreamResponse — composite failure', () => {
  it('returns ALL errors across the whole response in one pass', () => {
    // Mixed signal: row 0 missing a required field, row 1 wrong type.
    const out = validateUpstreamResponse(
      { predictions: [
        { score: 0.5 },                   // missing label
        { score: 'nope', label: 'x' },    // wrong type
      ] },
      fields(['score', 'float'], ['label', 'string']),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.errors).toHaveLength(2);
      expect(out.errors.map((e) => e.code).sort()).toEqual([
        'FIELD_MISSING',
        'TYPE_MISMATCH',
      ]);
    }
  });
});
