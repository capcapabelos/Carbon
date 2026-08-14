// app/(app)/[slug]/dataprep/types.ts
// Shared shapes for the Data Prep canvas. Visual-only for now — nodes and
// edges are pure client state, nothing is executed or persisted.

import type { ComponentType, CSSProperties } from 'react';
import type { DatasetTier } from '@/lib/datasets/tier';

// 'dataset' is its own category, not folded into 'source' — a Dataset
// artifact isn't an input-only source the way Index Data/External data/
// Sample data are (`hasInput: false`); it keeps the default input AND
// output ports so the same node can sit at the front of a flow, in the
// middle, or at the end, per the user's own framing ("puede actuar como
// input, como artefacto en medio de un flow, como output").
export type OperatorCategory = 'source' | 'prep' | 'join' | 'parse' | 'transform' | 'code' | 'dataset';

export interface Operator {
  id: string;
  category: OperatorCategory;
  title: string;
  description: string;
  color: string;
  icon: ComponentType<{ size?: number; className?: string; style?: CSSProperties }>;
  /** Set for operators whose icon is a real brand glyph (SQL, Python) rather
   *  than a flat Carbon icon — skips the `color` plate behind it so a
   *  full-color logo doesn't sit on a clashing background chip. */
  plainIcon?: boolean;
  /** Named output ports, e.g. Create samples' ['Estimation', 'Validation',
   *  'Holdout']. Omitted (the common case) means one unnamed output port —
   *  PrepCanvas spreads whatever's here down the node's trailing edge
   *  instead of a single centered port. An explicit empty array (Output's
   *  own operator) means no output port at all — nothing flows past a sink. */
  outputs?: readonly string[];
  /** Named input ports, e.g. Append columns' ['Target', 'Source'] — same
   *  convention as `outputs`: omitted means one unnamed input port (the
   *  common case, subject to `hasInput` below), an explicit array means
   *  that many named, independently-connectable ports spread down the
   *  icon's leading edge. A node with named inputs reads as "incomplete"
   *  on the canvas (PrepCanvas shows a warning badge) until every one of
   *  them has an incoming edge. */
  inputs?: readonly string[];
  /** Whether this operator has an input port. Defaults to true — the I/O
   *  sources (Index Data, External data, Sample data) are the only ones
   *  that set this false, since nothing feeds into a source; Output is the
   *  only I/O operator that keeps one, since everything feeds into a sink.
   *  Ignored when `inputs` is set (named inputs are always present). */
  hasInput?: boolean;
}

export interface PrepNode {
  id: string;
  operatorId: string;
  x: number;
  y: number;
  label: string;
  /** Field values from the artifact's dedicated config, edited in ArtifactInspector. */
  properties?: Record<string, string | number | boolean>;
  /** Set when this artifact was created from a real connected source (see
   *  FromSourceStage's Save flow) — the connector's actual brand SVG,
   *  stamped into the node's icon shell in its own true colors instead of
   *  the operator catalog's generic flat-color glyph. */
  logoSrc?: string;
  /** Set alongside `logoSrc` by the same connect flow — the real credential
   *  id + integration service key, so ExploreSourceStage can fetch this
   *  connection's actual schema via GET /api/integrations/{service}/tables
   *  instead of showing placeholder data. */
  credentialId?: string;
  service?: string;
  /** Last-applied state for a custom-stage artifact (ArtifactInspector's
   *  CUSTOM_STAGES) — the Cancel/Apply counterpart to `properties` above,
   *  kept separate rather than folded into it because custom-stage state
   *  routinely holds Sets/arrays/nested rows (AggregateStage's
   *  aggregations, ArrangeStage's output columns, …) that don't fit
   *  `properties`'s `string | number | boolean` value type. Read once per
   *  mount by the stage itself (see CustomStageProps.value below); written
   *  by ArtifactInspector's Apply button via `onSaveCustomState`. */
  customState?: Record<string, unknown>;
  /** Set on a 'dataset' node — its real medallion tier (SSOT: lib/datasets/
   *  tier.ts), `null` meaning untiered/"Normal". Read here rather than out
   *  of `customState` because PrepCanvas needs it for the node's own badge
   *  color (TIER_META[tier].color, or the Normal green), the same way
   *  `logoSrc` already gets its own top-level field for the same reason —
   *  a rendering concern the shell itself needs, not stage-owned config. */
  tier?: DatasetTier | null;
  /** Set alongside `tier` by the "Pull dataset(s)" flow (SourceStage) — the
   *  catalog.schema.table path this node was pulled from, shown in
   *  DatasetStage's own read-only info panel. */
  qualifiedName?: string;
}

/** Props every ArtifactInspector.CUSTOM_STAGES component receives. `value`/
 *  `onChange` are optional so a not-yet-migrated stage (still fully local
 *  `useState`, no `properties` wiring) keeps working exactly as before —
 *  it just never reports a change, so the inspector's Cancel/Apply footer
 *  stays permanently disabled for it instead of lying about dirty state.
 *  A migrated stage seeds its local state from `value` once at mount
 *  (`useState(() => value?.foo ?? default)`) and reports its own full
 *  current state back on every change via a `useEffect(() => onChange?.(
 *  {...}), [...])` — see LimitStage.tsx for the reference shape every
 *  other custom stage should eventually follow. */
export interface CustomStageProps {
  node: PrepNode;
  /** Every edge on the canvas — most custom stages ignore this; named-input
   *  ones (AppendColumnsStage) filter it down to `edges.toNodeId ===
   *  node.id` to know which of their own input ports are actually wired up. */
  edges: PrepEdge[];
  /** Fired when a custom stage finishes an action that should drop a new
   *  artifact on the canvas (currently: FromSourceStage after a successful
   *  connect). Takes the connector's display name and brand logo;
   *  DataPrepClient derives the instance label ("PostgreSQL_1") and
   *  placement itself, and stamps the logo into the new node's icon shell. */
  onCreateSourceArtifact?: (connectorName: string, logoSrc: string, credentialId: string, service: string) => void;
  /** Fired by SourceStage's "Pull dataset(s)" button — one entry per table
   *  checked in the catalog browser. DataPrepClient drops one 'dataset'
   *  node per entry next to the Index Data node that pulled them, each
   *  stamped with its own real tier. */
  onPullDatasets?: (tables: { id: string; qualifiedName: string; name: string; tier: DatasetTier | null }[]) => void;
  /** This node's last-applied custom state (`node.customState`) — read once
   *  at mount to seed local state, not a live-controlled prop. Undefined/
   *  `{}` for a node that's never been applied (fresh defaults). */
  value?: Record<string, unknown>;
  /** Call with the stage's full current state on every change. ArtifactInspector
   *  diffs this against `value` to drive the footer's Cancel/Apply enabled
   *  state, and persists it verbatim into `node.customState` on Apply. */
  onChange?: (value: Record<string, unknown>) => void;
}

export interface PrepEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  /** Which of the source node's named output ports this edge leaves from —
   *  undefined for the common single-output case. See Operator.outputs. */
  fromPort?: string;
  /** Which of the target node's named input ports this edge lands on —
   *  undefined for the common single-input case. See Operator.inputs. */
  toPort?: string;
}

/** Live pointer-follow state while dragging a palette item toward the canvas. */
export interface GhostDrag {
  operatorId: string;
  clientX: number;
  clientY: number;
}

/** Live pointer-follow state while drawing a connection from an output port. */
export interface ConnectDraft {
  fromNodeId: string;
  toX: number;
  toY: number;
  fromPort?: string;
}
