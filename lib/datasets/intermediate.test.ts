// lib/datasets/intermediate.test.ts
import { describe, it, expect } from 'vitest';
import {
  isIntermediateService,
  isIntermediateMetadata,
  INTERMEDIATE_SERVICES,
  INTERMEDIATE_SERVICE_IN_LIST,
  KEEP_NON_INTERMEDIATE_DATASETS_OR,
  KEEP_NON_INTERMEDIATE_FILES_OR,
} from './intermediate';

describe('isIntermediateService', () => {
  it('treats pipeline-operation outputs as intermediate', () => {
    expect(isIntermediateService('transform_path')).toBe(true);
    expect(isIntermediateService('model_predictions')).toBe(true);
  });

  it('treats deliberate datasets as NOT intermediate', () => {
    expect(isIntermediateService('pipeline_output')).toBe(false);
    expect(isIntermediateService('upload')).toBe(false);
    expect(isIntermediateService('manual')).toBe(false);
    expect(isIntermediateService('postgres')).toBe(false);
  });

  it('excludes the legacy user-named runtime "transform" derived dataset', () => {
    expect(isIntermediateService('transform')).toBe(false);
  });

  it('is safe on empty / null / undefined', () => {
    expect(isIntermediateService(undefined)).toBe(false);
    expect(isIntermediateService(null)).toBe(false);
    expect(isIntermediateService('')).toBe(false);
  });

  it('the SSOT set holds exactly the operation-output services', () => {
    expect([...INTERMEDIATE_SERVICES].sort()).toEqual(['model_predictions', 'transform_path']);
  });
});

describe('isIntermediateMetadata', () => {
  it('derives from the canonical service (legacy rows, no flag)', () => {
    expect(isIntermediateMetadata({ service: 'transform_path' })).toBe(true);
    expect(isIntermediateMetadata({ service: 'pipeline_output' })).toBe(false);
  });

  it('honours the explicit intermediate flag (P-b convenience)', () => {
    expect(isIntermediateMetadata({ intermediate: true })).toBe(true);
    // flag wins even if service is missing
    expect(isIntermediateMetadata({ intermediate: true, service: null })).toBe(true);
  });

  it('a non-true flag falls back to service', () => {
    expect(isIntermediateMetadata({ intermediate: false, service: 'transform_path' })).toBe(true);
    expect(isIntermediateMetadata({ intermediate: 'yes' as unknown as boolean, service: 'pipeline_output' })).toBe(false);
  });

  it('is safe on null / empty metadata', () => {
    expect(isIntermediateMetadata(null)).toBe(false);
    expect(isIntermediateMetadata(undefined)).toBe(false);
    expect(isIntermediateMetadata({})).toBe(false);
  });
});

describe('PostgREST filter fragments', () => {
  it('builds the IN list from the SSOT set', () => {
    expect(INTERMEDIATE_SERVICE_IN_LIST).toBe('(transform_path,model_predictions)');
  });

  it('the datasets-table predicate keeps NULL service + negates the set', () => {
    expect(KEEP_NON_INTERMEDIATE_DATASETS_OR).toBe(
      'service.is.null,service.not.in.(transform_path,model_predictions)',
    );
  });

  it('the mixed-type files predicate uses the metadata JSON path with a NULL arm', () => {
    expect(KEEP_NON_INTERMEDIATE_FILES_OR).toBe(
      'metadata->>service.is.null,metadata->>service.not.in.(transform_path,model_predictions)',
    );
    // The is.null arm is load-bearing — without it a plain NOT IN hides
    // every service-less row (folders, graphs, deliberate datasets).
    expect(KEEP_NON_INTERMEDIATE_FILES_OR.startsWith('metadata->>service.is.null,')).toBe(true);
  });

  it('the fragments stay in lockstep with the SSOT set', () => {
    for (const svc of INTERMEDIATE_SERVICES) {
      expect(INTERMEDIATE_SERVICE_IN_LIST).toContain(svc);
    }
  });
});
