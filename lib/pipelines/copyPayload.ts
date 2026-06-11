// Builds the clipboard payload for the pipeline builder's artifact
// "Copy" action. The envelope mirrors Foundry's `builder-copy-v2`
// shape so a copied artifact carries its full metadata (not just an
// id) and can be reconstructed by a future "Paste".
//
// The canonical Foundry sections map cleanly onto our model:
//   datasetNodes              ← dataset artifacts
//   clusters / instantiatedTransforms / transformIdToClusterId
//                             ← transform_path / join / split artifacts
//   targets                   ← output artifacts
//   nodePositions             ← every artifact (React Flow position)
//   nodeIdToLegendColorId / legendColors
//                             ← legend colour painted on the node
//
// Node-only artifacts (ML models, data sources) have no Foundry
// analog, so they ride in `modelNodes` / `sourceNodes` extensions —
// only present when such an artifact is in the copy, keeping the
// dataset/transform output byte-compatible with the canonical envelope.
//
// One honest deviation: Foundry encodes a transform's upstream inside
// the first transform's `arguments.dataset.rid`. Our `arguments` carry
// the native widget params instead, so the upstream is recorded on the
// cluster's `sourceRids` extension. Paste reads it; Foundry ignores it.

import type { WidgetState } from './transformSpecs';
import type { SplitSpec } from './splitSpec';
import type { JoinSpec } from './joinSpec';

export const RID_PREFIX = 'ri.node.main';
export const COPY_PAYLOAD_TYPE = 'builder-copy-v2' as const;

export const datasetRid = (id: string): string => `${RID_PREFIX}.dataset.${id}`;
export const objectTypeRid = (id: string): string => `${RID_PREFIX}.object-type.${id}`;

// ── Envelope ──────────────────────────────────────────────────────

interface SemVer {
  major: number;
}

export interface InstantiatedTransform {
  /** Native widget type (transform_path) or a synthetic id for the
   *  single join/split transform. Mirrors Foundry's `transformId`. */
  transformId: string;
  transformVersion: SemVer;
  /** Stable transform instance id. Keys into transformIdToClusterId. */
  id: string;
  /** Authoring state — only `applied` transforms enter the chain.
   *  Absent for the single join/split transform (always applied). */
  applied?: boolean;
  /** Native params: WidgetParams for a widget, the JoinSpec/SplitSpec
   *  for join/split. */
  arguments: unknown;
}

export interface Cluster {
  id: string;
  name: string;
  /** Node extension: 'join' | 'split' for the two grouped artifacts,
   *  absent for a plain transform path. */
  kind?: 'join' | 'split';
  /** Node extension: upstream dataset RIDs feeding the cluster. */
  sourceRids: string[];
}

export interface DatasetNode {
  rid: string;
  displayName: string;
  defaultReadMode: 'SNAPSHOT' | 'INCREMENTAL';
  type: 'tabular';
}

export interface Target {
  id: string;
  kind: 'dataset' | 'object_type';
  name: string;
  /** Upstream dataset RID feeding the output. */
  sourceRid: string;
  /** RID this output materialises to (dataset or object-type), or null
   *  when it has never been deployed. */
  rid: string | null;
  typeOverrides: Record<string, string>;
  excludedColumns: string[];
  columnNames: Record<string, string>;
  addedColumns: { name: string; type: string }[];
  writeMode: string | null;
  writeModePrimaryKeys: string[];
  /** object_type outputs only — icon/colour/plural overrides. */
  icon?: { name: string | null; color: string | null; pluralName: string | null };
}

export interface ModelNode {
  id: string;
  modelName: string;
  alias: string | null;
  runId: string | null;
  inputMappings: Record<string, unknown>;
  /** Predictions-output dataset RID, or null on legacy nodes. */
  producedRid: string | null;
}

export interface SourceNode {
  id: string;
  integrationName: string;
  connectorName: string;
  credentialId: string | null;
  sourceFileId: string | null;
  logo: string;
}

export interface LegendColor {
  id: string;
  name: string;
  color: string;
}

export interface BuilderCopyV2 {
  instantiatedTransforms: InstantiatedTransform[];
  clusters: Cluster[];
  localGroups: unknown[];
  groupedExpressions: unknown[];
  pipelineParameters: unknown[];
  transformIdToClusterId: Record<string, string>;
  targets: Target[];
  primaryTables: Record<string, unknown>;
  datasetTargetIdToResourceName: Record<string, string>;
  datasetNodes: DatasetNode[];
  /** Node extensions — present only when the copy holds one. */
  modelNodes?: ModelNode[];
  sourceNodes?: SourceNode[];
  nodePositions: Record<string, { x: number; y: number }>;
  nodeIdToLegendColorId: Record<string, string>;
  legendColors: LegendColor[];
  type: typeof COPY_PAYLOAD_TYPE;
}

// ── Inputs ────────────────────────────────────────────────────────

/** Minimal structural view of a React Flow node — only the fields the
 *  serializer reads. Keeps this module free of a `components/` import. */
export interface CopyNode {
  id: string;
  type?: string;
  position: { x: number; y: number };
  data: Record<string, any>;
}

export interface ColorGroupLike {
  id: string;
  name: string;
  color: string;
  nodeIds: string[];
}

export interface BuildCopyOptions {
  colorGroups: ColorGroupLike[];
  /** Required for `pipeline_join` — the node carries only metadata, so
   *  the JoinSpec is fetched by the caller and passed in. */
  joinSpec?: JoinSpec | null;
}

function emptyEnvelope(): BuilderCopyV2 {
  return {
    instantiatedTransforms: [],
    clusters: [],
    localGroups: [],
    groupedExpressions: [],
    pipelineParameters: [],
    transformIdToClusterId: {},
    targets: [],
    primaryTables: {},
    datasetTargetIdToResourceName: {},
    datasetNodes: [],
    nodePositions: {},
    nodeIdToLegendColorId: {},
    legendColors: [],
    type: COPY_PAYLOAD_TYPE,
  };
}

function datasetDisplayName(d: { schema?: string; table?: string }): string {
  const table = d.table ?? '';
  return d.schema ? `"${d.schema}"."${table}"` : table;
}

/**
 * Serialize a single canvas artifact into the `builder-copy-v2`
 * clipboard envelope. The `copyNodeId` (RID for datasets, cluster/row
 * uuid for everything else) keys both the position and the colour map,
 * mirroring Foundry's convention.
 */
export function buildArtifactCopyPayload(node: CopyNode, opts: BuildCopyOptions): BuilderCopyV2 {
  const env = emptyEnvelope();
  const d = node.data ?? {};
  let copyNodeId: string;

  switch (node.type) {
    case 'dataset': {
      copyNodeId = datasetRid(d.datasetId ?? node.id);
      env.datasetNodes.push({
        rid: copyNodeId,
        displayName: datasetDisplayName(d),
        defaultReadMode: d.defaultReadMode === 'incremental' ? 'INCREMENTAL' : 'SNAPSHOT',
        type: 'tabular',
      });
      break;
    }

    case 'transform_path': {
      copyNodeId = d.transformPathId;
      env.clusters.push({
        id: d.transformPathId,
        name: d.name ?? 'Transform path',
        sourceRids: [datasetRid(d.sourceDatasetId)],
      });
      const widgets = (d.widgetSnapshot ?? []) as WidgetState[];
      for (const w of widgets) {
        env.instantiatedTransforms.push({
          transformId: w.type,
          transformVersion: { major: 1 },
          id: w.id,
          applied: w.applied,
          arguments: w.params,
        });
        env.transformIdToClusterId[w.id] = d.transformPathId;
      }
      break;
    }

    case 'pipeline_join': {
      copyNodeId = d.transformPathId;
      env.clusters.push({
        id: d.transformPathId,
        name: d.name ?? 'Join',
        kind: 'join',
        sourceRids: [datasetRid(d.sourceDatasetId), datasetRid(d.sourceDatasetRight)],
      });
      const tid = `${d.transformPathId}::join`;
      env.instantiatedTransforms.push({
        transformId: 'joinDatasets',
        transformVersion: { major: 1 },
        id: tid,
        arguments: opts.joinSpec ?? null,
      });
      env.transformIdToClusterId[tid] = d.transformPathId;
      break;
    }

    case 'pipeline_split': {
      // The split is two transform_paths rows sharing one spec; the
      // matched branch id stands in as the cluster id.
      copyNodeId = d.matchedTransformPathId;
      env.clusters.push({
        id: d.matchedTransformPathId,
        name: d.name ?? 'Split',
        kind: 'split',
        sourceRids: [datasetRid(d.sourceDatasetId)],
      });
      const tid = `${d.matchedTransformPathId}::split`;
      env.instantiatedTransforms.push({
        transformId: 'splitDataset',
        transformVersion: { major: 1 },
        id: tid,
        arguments: (d.widgetSnapshot ?? null) as SplitSpec | null,
      });
      env.transformIdToClusterId[tid] = d.matchedTransformPathId;
      break;
    }

    case 'model': {
      copyNodeId = d.modelId;
      env.modelNodes = [{
        id: d.modelId,
        modelName: d.modelName,
        alias: d.alias ?? null,
        runId: d.runId ?? null,
        inputMappings: d.inputMappings ?? {},
        producedRid: d.producedDatasetId ? datasetRid(d.producedDatasetId) : null,
      }];
      break;
    }

    case 'pipeline_output': {
      copyNodeId = d.outputId;
      const producedRid = d.kind === 'object_type'
        ? (d.producedObjectTypeId ? objectTypeRid(d.producedObjectTypeId) : null)
        : (d.producedDatasetId ? datasetRid(d.producedDatasetId) : null);
      const target: Target = {
        id: d.outputId,
        kind: d.kind,
        name: d.name,
        sourceRid: datasetRid(d.sourceDatasetId),
        rid: producedRid,
        typeOverrides: d.typeOverrides ?? {},
        excludedColumns: d.excludedColumns ?? [],
        columnNames: d.columnNames ?? {},
        addedColumns: d.addedColumns ?? [],
        writeMode: d.writeMode ?? null,
        writeModePrimaryKeys: d.writeModePrimaryKeys ?? [],
      };
      if (d.kind === 'object_type') {
        target.icon = {
          name: d.iconName ?? null,
          color: d.iconColor ?? null,
          pluralName: d.pluralName ?? null,
        };
      }
      env.targets.push(target);
      env.datasetTargetIdToResourceName[d.outputId] = d.name;
      break;
    }

    case 'source': {
      copyNodeId = d.integrationId;
      // `credentials` is deliberately omitted — secrets never enter the
      // clipboard. credentialId references the stored credential instead.
      env.sourceNodes = [{
        id: d.integrationId,
        integrationName: d.integrationName,
        connectorName: d.connectorName,
        credentialId: d.credentialId ?? null,
        sourceFileId: d.sourceFileId ?? null,
        logo: d.logo,
      }];
      break;
    }

    default:
      copyNodeId = node.id;
  }

  env.nodePositions[copyNodeId] = { x: node.position.x, y: node.position.y };

  const group = opts.colorGroups.find((g) => g.nodeIds.includes(node.id));
  if (group) {
    env.nodeIdToLegendColorId[copyNodeId] = group.id;
    env.legendColors.push({ id: group.id, name: group.name, color: group.color });
  }

  return env;
}
