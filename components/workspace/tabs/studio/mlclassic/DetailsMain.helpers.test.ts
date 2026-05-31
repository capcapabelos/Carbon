// components/workspace/tabs/studio/mlclassic/DetailsMain.helpers.test.ts
//
// Pure-helper coverage for the External-variant of DetailsMain. The
// component itself is just a presentation tree (React Query +
// rendering); what it OWNS — the projection rules from the persisted
// ml_model_versions.external_config blob into a display struct —
// lives in `endpointDisplayFromVersion()` and is tested here without
// any rendering. Same posture as use-deployment-context.test.ts.

import { describe, expect, it } from 'vitest';
import type { ExternalConfig, ModelVersion } from '@/lib/ml/registry';
import { endpointDisplayFromVersion } from './DetailsMain';


// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────


function makeExternalVersion(over: {
  externalConfig?: ExternalConfig | null;
  sourceType?: ModelVersion['sourceType'];
} = {}): ModelVersion {
  // Use ``in`` so an explicit null override is honoured — `??` would
  // fall through to the default and silently mask the "null config"
  // case some tests need to assert.
  const hasConfigOverride = 'externalConfig' in over;
  return {
    id: 'v-1',
    modelId: 'm-1',
    version: 3,
    runId: null,
    artifactUri: null,
    artifactHash: null,
    sizeBytes: null,
    signature: { inputs: [], outputs: [] },
    metrics: {},
    stage: 'none',
    status: 'ready',
    failureReason: null,
    algorithm: null,
    sourceType: over.sourceType ?? 'external',
    externalMode: null,
    externalConfig: hasConfigOverride ? over.externalConfig! : {
      url: 'https://my-model.acme.com/predict',
      method: 'POST',
    },
    adapterSourcePath: null,
    adapterClassName: null,
    description: null,
    createdBy: null,
    createdAt: '2026-05-26T00:00:00Z',
    updatedAt: '2026-05-26T00:00:00Z',
  };
}


// ──────────────────────────────────────────────────────────────────
// endpointDisplayFromVersion
// ──────────────────────────────────────────────────────────────────


describe('endpointDisplayFromVersion — gating', () => {
  it('returns null when version is null', () => {
    expect(endpointDisplayFromVersion(null)).toBeNull();
  });

  it('returns null when sourceType is not external', () => {
    // Notebook / native versions never show the endpoint accordion —
    // they'd have a job-spec instead.
    const v = makeExternalVersion();
    (v as unknown as { sourceType: string }).sourceType = 'upload';
    expect(endpointDisplayFromVersion(v)).toBeNull();
  });

  it('returns null when externalConfig is null', () => {
    const v = makeExternalVersion({ externalConfig: null });
    expect(endpointDisplayFromVersion(v)).toBeNull();
  });

  it('returns null when externalConfig.url is the empty string', () => {
    const v = makeExternalVersion({
      externalConfig: { url: '', method: 'POST' },
    });
    expect(endpointDisplayFromVersion(v)).toBeNull();
  });
});


describe('endpointDisplayFromVersion — method', () => {
  it('echoes the configured method when present', () => {
    const v = makeExternalVersion({
      externalConfig: { url: 'https://x.example/predict', method: 'GET' },
    });
    expect(endpointDisplayFromVersion(v)?.method).toBe('GET');
  });

  it('defaults to POST when method is omitted', () => {
    const v = makeExternalVersion({
      externalConfig: { url: 'https://x.example/predict' },
    });
    expect(endpointDisplayFromVersion(v)?.method).toBe('POST');
  });
});


describe('endpointDisplayFromVersion — authLabel', () => {
  it('labels Bearer when authType is bearer', () => {
    const v = makeExternalVersion({
      externalConfig: {
        url: 'https://x', method: 'POST',
        authType: 'bearer', authToken: 'eyJ…',
      },
    });
    expect(endpointDisplayFromVersion(v)?.authLabel).toBe('Bearer');
  });

  it('labels Basic when authType is basic', () => {
    const v = makeExternalVersion({
      externalConfig: {
        url: 'https://x', method: 'POST',
        authType: 'basic', authToken: 'dXNlcjpwYXNz',
      },
    });
    expect(endpointDisplayFromVersion(v)?.authLabel).toBe('Basic');
  });

  it('labels None when authType is undefined', () => {
    const v = makeExternalVersion({
      externalConfig: { url: 'https://x', method: 'POST' },
    });
    expect(endpointDisplayFromVersion(v)?.authLabel).toBe('None');
  });
});


describe('endpointDisplayFromVersion — customHeaders', () => {
  it('returns an empty array when headers is undefined', () => {
    const v = makeExternalVersion({
      externalConfig: { url: 'https://x', method: 'POST' },
    });
    expect(endpointDisplayFromVersion(v)?.customHeaders).toEqual([]);
  });

  it('returns header entries sorted alphabetically by key', () => {
    // Deterministic ordering matters — the UI rows render in array
    // order and shouldn't change between renders of the same data.
    const v = makeExternalVersion({
      externalConfig: {
        url: 'https://x', method: 'POST',
        headers: {
          'X-Zone': 'eu',
          'X-Account': 'acme',
          'X-Tenant': 'pos',
        },
      },
    });
    expect(endpointDisplayFromVersion(v)?.customHeaders).toEqual([
      ['X-Account', 'acme'],
      ['X-Tenant', 'pos'],
      ['X-Zone', 'eu'],
    ]);
  });

  it('returns an empty array when headers is an empty object', () => {
    const v = makeExternalVersion({
      externalConfig: {
        url: 'https://x', method: 'POST', headers: {},
      },
    });
    expect(endpointDisplayFromVersion(v)?.customHeaders).toEqual([]);
  });
});


describe('endpointDisplayFromVersion — composition', () => {
  it('round-trips a fully-populated external_config', () => {
    const v = makeExternalVersion({
      externalConfig: {
        url: 'https://m.acme.com/predict',
        method: 'POST',
        authType: 'bearer',
        authToken: 'secret-token-not-rendered',
        headers: { 'X-Tenant': 'pos' },
      },
    });
    const display = endpointDisplayFromVersion(v);
    expect(display).toEqual({
      url: 'https://m.acme.com/predict',
      method: 'POST',
      authLabel: 'Bearer',
      customHeaders: [['X-Tenant', 'pos']],
    });
  });

  it('never leaks the auth token into the display struct', () => {
    // The auth token is a secret; the display is rendered in the UI.
    // The label tells the operator "Bearer auth is configured" — the
    // token itself never appears in the projection.
    const v = makeExternalVersion({
      externalConfig: {
        url: 'https://x', method: 'POST',
        authType: 'bearer', authToken: 'super-secret',
      },
    });
    const display = endpointDisplayFromVersion(v);
    expect(JSON.stringify(display)).not.toContain('super-secret');
  });
});
