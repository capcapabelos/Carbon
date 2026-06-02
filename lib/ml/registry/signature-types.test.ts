// lib/ml/registry/signature-types.test.ts
//
// Pure-function tests for the signature → BASE_TYPES bridge. Pin down:
//  - every MLflow DataType + legacy 'category'
//  - numpy/pandas dtypes land in the precise base type (int64 → Long)
//  - raw DB types fall through to normalizeDbType
//  - tensor/array collapse, empty/unknown fallback

import { describe, expect, it } from 'vitest';
import { signatureTypeToBaseType, bridgeSignatureFields } from './signature-types';

describe('signatureTypeToBaseType', () => {
  it('maps every MLflow ColSpec DataType', () => {
    expect(signatureTypeToBaseType('boolean')).toBe('Boolean');
    expect(signatureTypeToBaseType('integer')).toBe('Integer');
    expect(signatureTypeToBaseType('long')).toBe('Long');
    expect(signatureTypeToBaseType('float')).toBe('Float');
    expect(signatureTypeToBaseType('double')).toBe('Double');
    expect(signatureTypeToBaseType('string')).toBe('String');
    expect(signatureTypeToBaseType('binary')).toBe('Binary');
    expect(signatureTypeToBaseType('datetime')).toBe('Timestamp');
  });

  it("maps legacy 'category' (classification label) to String", () => {
    expect(signatureTypeToBaseType('category')).toBe('String');
    expect(signatureTypeToBaseType('categorical')).toBe('String');
  });

  it('maps numpy dtypes to the precise width-aware base type', () => {
    expect(signatureTypeToBaseType('int64')).toBe('Long');
    expect(signatureTypeToBaseType('int32')).toBe('Integer');
    expect(signatureTypeToBaseType('int8')).toBe('Short');
    expect(signatureTypeToBaseType('float64')).toBe('Double');
    expect(signatureTypeToBaseType('float32')).toBe('Float');
    expect(signatureTypeToBaseType('bool_')).toBe('Boolean');
    expect(signatureTypeToBaseType('object')).toBe('String');
  });

  it('collapses tensor/array inputs to Array', () => {
    expect(signatureTypeToBaseType('tensor')).toBe('Array');
    expect(signatureTypeToBaseType('ndarray')).toBe('Array');
    expect(signatureTypeToBaseType('array')).toBe('Array');
  });

  it('falls through to normalizeDbType for raw DB types from inferSignature', () => {
    expect(signatureTypeToBaseType('double precision')).toBe('Double');
    expect(signatureTypeToBaseType('timestamptz')).toBe('Timestamp');
    expect(signatureTypeToBaseType('varchar(2)')).toBe('String');
  });

  it('is case-insensitive and trims', () => {
    expect(signatureTypeToBaseType('  DOUBLE  ')).toBe('Double');
    expect(signatureTypeToBaseType('Integer')).toBe('Integer');
  });

  it('falls back to String for empty/unknown', () => {
    expect(signatureTypeToBaseType('')).toBe('String');
    expect(signatureTypeToBaseType('something_weird')).toBe('String');
  });
});

describe('bridgeSignatureFields', () => {
  it('bridges fields and derives optional (required-by-default)', () => {
    const out = bridgeSignatureFields([
      { name: 'age', type: 'long' },
      { name: 'score', type: 'double', optional: true },
      { name: 'flag', type: 'boolean', nullable: true },
    ]);
    expect(out).toEqual([
      { name: 'age', baseType: 'Long', rawType: 'long', optional: false },
      { name: 'score', baseType: 'Double', rawType: 'double', optional: true },
      { name: 'flag', baseType: 'Boolean', rawType: 'boolean', optional: true },
    ]);
  });
});
