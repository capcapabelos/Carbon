// lib/pipelines/copyPayload.test.ts
// ═══════════════════════════════════════════════════════════════════
// Locks the `builder-copy-v2` clipboard envelope shape per artifact:
//   1. Dataset — byte-for-byte against the reference example (RID
//      prefix aside), incl. position + legend colour keying by RID.
//   2. Transform path — one instantiatedTransform per widget, cluster
//      + transformIdToClusterId wiring, position/colour keyed by the
//      transform-path (cluster) id.
//   3. Join / Split / Model / Output / Source — section routing +
//      extension presence/absence.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import {
  buildArtifactCopyPayload,
  datasetRid,
  COPY_PAYLOAD_TYPE,
  type CopyNode,
  type ColorGroupLike,
} from './copyPayload';

const DS_ID = 'f6fc828f-e768-4854-9f9c-8a5e0d5d5d04';
const COLOR_ID = '5ac0550b-64c1-49fe-86f2-738f8eb66719';
const colorGroup: ColorGroupLike = { id: COLOR_ID, name: 'New color', color: '#8EB125', nodeIds: [] };

function withColor(nodeId: string): ColorGroupLike[] {
  return [{ ...colorGroup, nodeIds: [nodeId] }];
}

describe('buildArtifactCopyPayload — dataset', () => {
  const node: CopyNode = {
    id: 'dataset_node_1',
    type: 'dataset',
    position: { x: -320, y: -230 },
    data: { datasetId: DS_ID, schema: 'public', table: 'customers' },
  };

  it('matches the reference envelope (RID prefix aside)', () => {
    const out = buildArtifactCopyPayload(node, { colorGroups: withColor(node.id) });
    const rid = datasetRid(DS_ID);
    expect(out).toEqual({
      instantiatedTransforms: [],
      clusters: [],
      localGroups: [],
      groupedExpressions: [],
      pipelineParameters: [],
      transformIdToClusterId: {},
      targets: [],
      primaryTables: {},
      datasetTargetIdToResourceName: {},
      datasetNodes: [{ rid, displayName: '"public"."customers"', defaultReadMode: 'SNAPSHOT', type: 'tabular' }],
      nodePositions: { [rid]: { x: -320, y: -230 } },
      nodeIdToLegendColorId: { [rid]: COLOR_ID },
      legendColors: [{ id: COLOR_ID, name: 'New color', color: '#8EB125' }],
      type: COPY_PAYLOAD_TYPE,
    });
  });

  it('omits the model/source extensions and the colour map when uncoloured', () => {
    const out = buildArtifactCopyPayload(node, { colorGroups: [] });
    expect(out.modelNodes).toBeUndefined();
    expect(out.sourceNodes).toBeUndefined();
    expect(out.nodeIdToLegendColorId).toEqual({});
    expect(out.legendColors).toEqual([]);
    // Survives a JSON round-trip with no `undefined` leaking as keys.
    expect(JSON.parse(JSON.stringify(out))).not.toHaveProperty('modelNodes');
  });

  it('drops the quoted schema prefix when schema is absent', () => {
    const bare: CopyNode = { ...node, data: { datasetId: DS_ID, table: 'customers' } };
    const out = buildArtifactCopyPayload(bare, { colorGroups: [] });
    expect(out.datasetNodes[0].displayName).toBe('customers');
  });

  it('maps the read mode to the uppercase Foundry value (default SNAPSHOT)', () => {
    expect(buildArtifactCopyPayload(node, { colorGroups: [] }).datasetNodes[0].defaultReadMode).toBe('SNAPSHOT');
    const incr: CopyNode = { ...node, data: { ...node.data, defaultReadMode: 'incremental' } };
    expect(buildArtifactCopyPayload(incr, { colorGroups: [] }).datasetNodes[0].defaultReadMode).toBe('INCREMENTAL');
  });
});

describe('buildArtifactCopyPayload — transform path', () => {
  const TP_ID = 'dc1093a2-92e4-4cb6-bbd9-a600d733707e';
  const node: CopyNode = {
    id: `transform_path_${TP_ID}`,
    type: 'transform_path',
    position: { x: 0, y: -246 },
    data: {
      transformPathId: TP_ID,
      name: 'Transform path',
      sourceDatasetId: DS_ID,
      widgetSnapshot: [
        { id: 'w1', type: 'applyExpression', params: { alias: 'new_column' }, applied: true },
        { id: 'w2', type: 'filterRows', params: { col: 'age' }, applied: false },
      ],
    },
  };

  it('emits a cluster, one transform per widget, and wires the cluster map', () => {
    const out = buildArtifactCopyPayload(node, { colorGroups: withColor(node.id) });
    expect(out.clusters).toEqual([
      { id: TP_ID, name: 'Transform path', sourceRids: [datasetRid(DS_ID)] },
    ]);
    expect(out.instantiatedTransforms).toEqual([
      { transformId: 'applyExpression', transformVersion: { major: 1 }, id: 'w1', applied: true, arguments: { alias: 'new_column' } },
      { transformId: 'filterRows', transformVersion: { major: 1 }, id: 'w2', applied: false, arguments: { col: 'age' } },
    ]);
    expect(out.transformIdToClusterId).toEqual({ w1: TP_ID, w2: TP_ID });
    // Position + colour key off the cluster (transform-path) id, not the canvas node id.
    expect(out.nodePositions).toEqual({ [TP_ID]: { x: 0, y: -246 } });
    expect(out.nodeIdToLegendColorId).toEqual({ [TP_ID]: COLOR_ID });
    expect(out.datasetNodes).toEqual([]);
  });

  it('tolerates a transform path with no widgets yet', () => {
    const empty: CopyNode = { ...node, data: { ...node.data, widgetSnapshot: undefined } };
    const out = buildArtifactCopyPayload(empty, { colorGroups: [] });
    expect(out.instantiatedTransforms).toEqual([]);
    expect(out.clusters).toHaveLength(1);
  });
});

describe('buildArtifactCopyPayload — join / split', () => {
  it('join carries the fetched JoinSpec as the single transform argument', () => {
    const TP_ID = 'join-tp-id';
    const joinSpec = { kind: 'join', joinType: 'inner', matchMode: 'all', conditions: [], leftColumns: [], rightColumns: [] } as any;
    const node: CopyNode = {
      id: `pipeline_join_${TP_ID}`,
      type: 'pipeline_join',
      position: { x: 10, y: 20 },
      data: { transformPathId: TP_ID, name: 'Join', sourceDatasetId: 'left-id', sourceDatasetRight: 'right-id' },
    };
    const out = buildArtifactCopyPayload(node, { colorGroups: [], joinSpec });
    expect(out.clusters[0]).toEqual({
      id: TP_ID, name: 'Join', kind: 'join', sourceRids: [datasetRid('left-id'), datasetRid('right-id')],
    });
    expect(out.instantiatedTransforms[0]).toEqual({
      transformId: 'joinDatasets', transformVersion: { major: 1 }, id: `${TP_ID}::join`, arguments: joinSpec,
    });
    expect(out.transformIdToClusterId).toEqual({ [`${TP_ID}::join`]: TP_ID });
  });

  it('split carries the SplitSpec from node data', () => {
    const MATCHED = 'matched-tp-id';
    const splitSpec = { kind: 'split', matchMode: 'any', conditions: [] } as any;
    const node: CopyNode = {
      id: `pipeline_split_${MATCHED}`,
      type: 'pipeline_split',
      position: { x: 5, y: 5 },
      data: { matchedTransformPathId: MATCHED, name: 'Split', sourceDatasetId: DS_ID, widgetSnapshot: splitSpec },
    };
    const out = buildArtifactCopyPayload(node, { colorGroups: [] });
    expect(out.clusters[0].kind).toBe('split');
    expect(out.instantiatedTransforms[0].arguments).toEqual(splitSpec);
    expect(out.nodePositions).toEqual({ [MATCHED]: { x: 5, y: 5 } });
  });
});

describe('buildArtifactCopyPayload — model / output / source', () => {
  it('model rides in the modelNodes extension', () => {
    const node: CopyNode = {
      id: 'model_1',
      type: 'model',
      position: { x: 1, y: 2 },
      data: { modelId: 'm-id', modelName: 'churn', alias: 'prod', producedDatasetId: 'pred-id' },
    };
    const out = buildArtifactCopyPayload(node, { colorGroups: [] });
    expect(out.modelNodes).toEqual([
      { id: 'm-id', modelName: 'churn', alias: 'prod', runId: null, inputMappings: {}, producedRid: datasetRid('pred-id') },
    ]);
    expect(out.datasetNodes).toEqual([]);
    expect(out.nodePositions).toEqual({ 'm-id': { x: 1, y: 2 } });
  });

  it('output rides in targets + datasetTargetIdToResourceName', () => {
    const node: CopyNode = {
      id: 'out_1',
      type: 'pipeline_output',
      position: { x: 3, y: 4 },
      data: { outputId: 'o-id', kind: 'dataset', name: 'Customers output', sourceDatasetId: DS_ID, producedDatasetId: 'prod-ds' },
    };
    const out = buildArtifactCopyPayload(node, { colorGroups: [] });
    expect(out.targets[0]).toMatchObject({
      id: 'o-id', kind: 'dataset', name: 'Customers output', sourceRid: datasetRid(DS_ID), rid: datasetRid('prod-ds'),
    });
    expect(out.targets[0].icon).toBeUndefined();
    expect(out.datasetTargetIdToResourceName).toEqual({ 'o-id': 'Customers output' });
  });

  it('object_type output carries the icon overrides', () => {
    const node: CopyNode = {
      id: 'out_2',
      type: 'pipeline_output',
      position: { x: 0, y: 0 },
      data: { outputId: 'o2', kind: 'object_type', name: 'Customer', sourceDatasetId: DS_ID, iconName: 'cube', iconColor: '#E07B39', pluralName: 'Customers' },
    };
    const out = buildArtifactCopyPayload(node, { colorGroups: [] });
    expect(out.targets[0].icon).toEqual({ name: 'cube', color: '#E07B39', pluralName: 'Customers' });
    expect(out.targets[0].rid).toBeNull();
  });

  it('source rides in sourceNodes and never leaks credentials', () => {
    const node: CopyNode = {
      id: 'src_1',
      type: 'source',
      position: { x: 9, y: 9 },
      data: { integrationId: 'i-id', integrationName: 'PostgreSQL', connectorName: 'New PostgreSQL connector', credentialId: 'cred-1', logo: '/pg.svg', credentials: { password: 'secret' } },
    };
    const out = buildArtifactCopyPayload(node, { colorGroups: [] });
    expect(out.sourceNodes).toEqual([
      { id: 'i-id', integrationName: 'PostgreSQL', connectorName: 'New PostgreSQL connector', credentialId: 'cred-1', sourceFileId: null, logo: '/pg.svg' },
    ]);
    expect(JSON.stringify(out)).not.toContain('secret');
  });
});
