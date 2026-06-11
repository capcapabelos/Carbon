// lib/pipelines/auditEvents.ts
// Pipeline audit event log — client-side derivation + emission.
//
// Events are computed from the spec diff (old → new) at autosave and
// POSTed in batch to /api/pipelines/<id>/events. Deriving from the
// persisted-spec delta (rather than instrumenting every mutation
// handler) means ONE funnel captures everything that changes the
// pipeline: node created / removed / renamed / reconfigured, link
// connected / disconnected. The persisted feed backs the "View
// changes" rail panel; an in-session window event prepends live.

export type AuditEventType =
  | 'created'
  | 'removed'
  | 'renamed'
  | 'updated'
  | 'connected'
  | 'disconnected';

/** What the client computes + POSTs. The server stamps id / actor /
 *  created_at, so those are absent here. */
export interface AuditEventInput {
  event_type: AuditEventType;
  /** Artifact family ('dataset' | 'source' | 'split' | 'transform' |
   *  'join' | 'model' | 'output' | 'link'). */
  target_kind: string;
  target_id: string | null;
  target_label: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}

/** A persisted (or optimistically-stamped) audit row as the panel
 *  renders it. */
export interface PipelineAuditEvent extends AuditEventInput {
  id: string;
  actor_id: string;
  actor_name: string | null;
  created_at: string;
  metadata: Record<string, unknown>;
}

interface SpecNode {
  id: string;
  type?: string;
  data?: Record<string, unknown>;
}

interface SpecEdge {
  id: string;
  source: string;
  target: string;
}

export interface AuditSpecSnapshot {
  nodes: SpecNode[];
  edges: SpecEdge[];
}

/** Window CustomEvent name the canvas dispatches + the panel listens
 *  for to prepend events live, without a refetch. */
export const AUDIT_EVENT_CHANNEL = 'pipeline:events-appended';

// Node.type → artifact-family label used in summaries + target_kind.
const NODE_KIND: Record<string, string> = {
  dataset:        'dataset',
  source:         'source',
  pipeline_split: 'split',
  transform_path: 'transform',
  pipeline_join:  'join',
  model:          'model',
  pipeline_output:'output',
};

function kindOf(type?: string): string {
  return NODE_KIND[type ?? ''] ?? 'node';
}

// Mirrors the canvas's per-type label resolution (searchNodes).
function labelOf(node: SpecNode): string {
  const d = (node.data ?? {}) as Record<string, string>;
  switch (node.type) {
    case 'dataset':         return d.schema ? `${d.schema}.${d.table}` : (d.table || 'Dataset');
    case 'source':          return d.connectorName || d.integrationName || 'Source';
    case 'pipeline_split':  return d.name || 'Split';
    case 'transform_path':  return d.name || 'Transform path';
    case 'pipeline_join':   return d.name || 'Join';
    case 'model':           return d.modelName || 'Model';
    case 'pipeline_output': return d.name || 'Output';
    default:                return 'Node';
  }
}

// Friendly names for the output-config fields a reconfigure touches —
// lets a generic "updated" event read specifically ("excluded columns,
// write mode") instead of opaquely.
const FIELD_LABEL: Record<string, string> = {
  excludedColumns:     'excluded columns',
  typeOverrides:       'column types',
  columnNames:         'renamed columns',
  addedColumns:        'added columns',
  writeMode:           'write mode',
  writeModePrimaryKeys:'primary key',
  normalizedAt:        'normalization',
  inputMappings:       'input mapping',
  defaultReadMode:     'read mode',
};

function json(v: unknown): string {
  try { return JSON.stringify(v ?? null); } catch { return ''; }
}

/** Diff two spec snapshots into a flat list of audit events. Compares
 *  node `data` + labels (NOT position — moving a node emits nothing)
 *  and edges by id. */
export function diffSpecToEvents(
  prev: AuditSpecSnapshot,
  next: AuditSpecSnapshot,
): AuditEventInput[] {
  const events: AuditEventInput[] = [];

  const prevNodes = new Map(prev.nodes.map((n) => [n.id, n]));
  const nextNodes = new Map(next.nodes.map((n) => [n.id, n]));

  // Created.
  for (const [id, n] of nextNodes) {
    if (prevNodes.has(id)) continue;
    const kind = kindOf(n.type);
    const label = labelOf(n);
    events.push({
      event_type: 'created',
      target_kind: kind,
      target_id: id,
      target_label: label,
      summary: `Added ${kind} “${label}”`,
    });
  }

  // Removed.
  for (const [id, n] of prevNodes) {
    if (nextNodes.has(id)) continue;
    const kind = kindOf(n.type);
    const label = labelOf(n);
    events.push({
      event_type: 'removed',
      target_kind: kind,
      target_id: id,
      target_label: label,
      summary: `Removed ${kind} “${label}”`,
    });
  }

  // Renamed / reconfigured (present in both).
  for (const [id, nn] of nextNodes) {
    const pn = prevNodes.get(id);
    if (!pn) continue;
    const kind = kindOf(nn.type);
    const oldLabel = labelOf(pn);
    const newLabel = labelOf(nn);

    if (oldLabel !== newLabel) {
      events.push({
        event_type: 'renamed',
        target_kind: kind,
        target_id: id,
        target_label: newLabel,
        summary: `Renamed ${kind} “${oldLabel}” → “${newLabel}”`,
        metadata: { from: oldLabel, to: newLabel },
      });
      continue;
    }

    const oldData = (pn.data ?? {}) as Record<string, unknown>;
    const newData = (nn.data ?? {}) as Record<string, unknown>;
    if (json(oldData) === json(newData)) continue;

    const changed: string[] = [];
    for (const k of new Set([...Object.keys(oldData), ...Object.keys(newData)])) {
      if (json(oldData[k]) !== json(newData[k])) changed.push(k);
    }
    if (changed.length === 0) continue;

    // Output deploy-status flip reads as its own thing.
    if (nn.type === 'pipeline_output' && changed.includes('status') && newData.status === 'deployed') {
      events.push({
        event_type: 'updated',
        target_kind: kind,
        target_id: id,
        target_label: newLabel,
        summary: `Deployed “${newLabel}”`,
        metadata: { fields: changed },
      });
      continue;
    }

    const friendly = Array.from(
      new Set(changed.map((k) => FIELD_LABEL[k]).filter(Boolean) as string[]),
    );
    const detail = friendly.length ? ` (${friendly.join(', ')})` : '';
    events.push({
      event_type: 'updated',
      target_kind: kind,
      target_id: id,
      target_label: newLabel,
      summary: `Reconfigured ${kind} “${newLabel}”${detail}`,
      metadata: { fields: changed },
    });
  }

  // Links.
  const prevEdges = new Map(prev.edges.map((e) => [e.id, e]));
  const nextEdges = new Map(next.edges.map((e) => [e.id, e]));
  const nodeLabel = (nid: string): string => {
    const n = nextNodes.get(nid) ?? prevNodes.get(nid);
    return n ? labelOf(n) : 'node';
  };

  for (const [id, e] of nextEdges) {
    if (prevEdges.has(id)) continue;
    const s = nodeLabel(e.source);
    const t = nodeLabel(e.target);
    events.push({
      event_type: 'connected',
      target_kind: 'link',
      target_id: id,
      target_label: `${s} → ${t}`,
      summary: `Connected “${s}” → “${t}”`,
      metadata: { source: e.source, target: e.target },
    });
  }
  for (const [id, e] of prevEdges) {
    if (nextEdges.has(id)) continue;
    const s = nodeLabel(e.source);
    const t = nodeLabel(e.target);
    events.push({
      event_type: 'disconnected',
      target_kind: 'link',
      target_id: id,
      target_label: `${s} → ${t}`,
      summary: `Disconnected “${s}” → “${t}”`,
      metadata: { source: e.source, target: e.target },
    });
  }

  return events;
}

/** Persist a batch of events (best-effort) + broadcast them in-session
 *  so an open panel prepends immediately. No-op on an empty batch. */
export function emitPipelineEvents(
  pipelineId: string,
  events: AuditEventInput[],
  actorName: string | null,
): void {
  if (!events.length) return;

  void fetch(`/api/pipelines/${pipelineId}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ events, actorName }),
  }).catch(() => { /* best-effort — the panel cold-loads from the API */ });

  if (typeof window !== 'undefined') {
    const now = new Date().toISOString();
    const stamped: PipelineAuditEvent[] = events.map((e, i) => ({
      ...e,
      metadata: e.metadata ?? {},
      id: `local-${now}-${i}`,
      actor_id: 'me',
      actor_name: actorName,
      created_at: now,
    }));
    window.dispatchEvent(
      new CustomEvent(AUDIT_EVENT_CHANNEL, { detail: { pipelineId, events: stamped } }),
    );
  }
}
