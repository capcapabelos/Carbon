// lib/pipelines/parseClipboardImport.test.ts
// ═══════════════════════════════════════════════════════════════════
// Coverage matrix for the Paste flyout parser:
//   1. Dataset RIDs — single, multi (newline/comma/space), dedupe.
//   2. builder-copy-v2 payload — accepted, datasetNodes harvested.
//   3. Format errors — empty, corrupted JSON, wrong type, wrong version,
//      non-RID garbage, near-miss RID, structurally broken payload.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import { parseClipboardImport } from './parseClipboardImport';
import { buildArtifactCopyPayload, datasetRid, type CopyNode } from './copyPayload';

const A = 'f6fc828f-e768-4854-9f9c-8a5e0d5d5d04';
const B = '11111111-2222-3333-4444-555555555555';

function expectOk(res: ReturnType<typeof parseClipboardImport>) {
  if (!res.ok) throw new Error(`expected ok, got error: ${res.error}`);
  return res.value;
}
function expectErr(res: ReturnType<typeof parseClipboardImport>) {
  if (res.ok) throw new Error('expected error, got ok');
  return res.error;
}

describe('parseClipboardImport — dataset RIDs', () => {
  it('parses a single RID', () => {
    const v = expectOk(parseClipboardImport(datasetRid(A)));
    expect(v).toEqual({ kind: 'datasets', datasets: [{ datasetId: A }] });
  });

  it('parses multiple RIDs across newlines, commas and spaces', () => {
    const v = expectOk(parseClipboardImport(`${datasetRid(A)}\n${datasetRid(B)} , ${datasetRid(A)}`));
    expect(v.kind).toBe('datasets');
    // The duplicate A is collapsed.
    expect(v.datasets).toEqual([{ datasetId: A }, { datasetId: B }]);
  });

  it('is case-insensitive on the hex uuid', () => {
    const v = expectOk(parseClipboardImport(datasetRid(A.toUpperCase())));
    expect(v.datasets[0].datasetId.toLowerCase()).toBe(A);
  });

  it('rejects a near-miss RID (wrong resource type) with a targeted message', () => {
    const err = expectErr(parseClipboardImport('ri.node.main.object-type.' + A));
    expect(err).toMatch(/Only dataset RIDs/);
  });

  it('rejects free-text garbage with the general hint', () => {
    const err = expectErr(parseClipboardImport('hello world'));
    expect(err).toMatch(/Unrecognized format/);
  });

  it('rejects a mixed list when any token is not a RID', () => {
    const err = expectErr(parseClipboardImport(`${datasetRid(A)} not-a-rid`));
    expect(err).toMatch(/Unrecognized format/);
  });
});

describe('parseClipboardImport — builder-copy-v2 payload', () => {
  const datasetNode: CopyNode = {
    id: 'ds1',
    type: 'dataset',
    position: { x: 0, y: 0 },
    data: { datasetId: A, schema: 'public', table: 'customers' },
  };

  it('accepts a real copied dataset payload and harvests its dataset ref', () => {
    const json = JSON.stringify(buildArtifactCopyPayload(datasetNode, { colorGroups: [] }));
    const v = expectOk(parseClipboardImport(json));
    expect(v.kind).toBe('payload');
    expect(v.datasets).toEqual([{ datasetId: A, displayName: '"public"."customers"', readMode: undefined }]);
  });

  it('round-trips the read mode: incremental survives copy → parse, snapshot stays absent', () => {
    const incr: CopyNode = { ...datasetNode, data: { ...datasetNode.data, defaultReadMode: 'incremental' } };
    const v = expectOk(parseClipboardImport(JSON.stringify(buildArtifactCopyPayload(incr, { colorGroups: [] }))));
    expect(v.datasets[0].readMode).toBe('incremental');
    // A bare RID paste carries no read mode.
    const bare = expectOk(parseClipboardImport(datasetRid(A)));
    expect(bare.datasets[0].readMode).toBeUndefined();
  });

  it('accepts a copied transform payload (no datasetNodes → empty refs)', () => {
    const tp: CopyNode = {
      id: 'transform_path_x',
      type: 'transform_path',
      position: { x: 0, y: 0 },
      data: { transformPathId: 'tp', name: 'Transform path', sourceDatasetId: A, widgetSnapshot: [] },
    };
    const json = JSON.stringify(buildArtifactCopyPayload(tp, { colorGroups: [] }));
    const v = expectOk(parseClipboardImport(json));
    expect(v.kind).toBe('payload');
    expect(v.datasets).toEqual([]);
  });

  it('rejects corrupted JSON', () => {
    const err = expectErr(parseClipboardImport('{"type":"builder-copy-v2", '));
    expect(err).toMatch(/corrupted/i);
  });

  it('rejects JSON that is not a copy envelope', () => {
    const err = expectErr(parseClipboardImport('{"foo":1}'));
    expect(err).toMatch(/isn't a copied artifact/);
  });

  it('rejects an unsupported copy version', () => {
    const err = expectErr(parseClipboardImport('{"type":"builder-copy-v1"}'));
    expect(err).toMatch(/Unsupported copy version/);
  });

  it('rejects a structurally broken payload (sections not arrays)', () => {
    const err = expectErr(parseClipboardImport('{"type":"builder-copy-v2","datasetNodes":null}'));
    expect(err).toMatch(/missing required sections/);
  });

  it('rejects a JSON array', () => {
    const err = expectErr(parseClipboardImport('[1,2,3]'));
    expect(err).toMatch(/Unrecognized format/);
  });
});

describe('parseClipboardImport — empty', () => {
  it('rejects empty / whitespace input', () => {
    expect(expectErr(parseClipboardImport('   '))).toMatch(/empty/);
    expect(expectErr(parseClipboardImport(''))).toMatch(/empty/);
  });
});
