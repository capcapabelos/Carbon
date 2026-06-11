'use client';

// components/workspace/tabs/pipelines/BottomPanelPipelineErrorsView.tsx
// ═══════════════════════════════════════════════════════════════════
// Aggregated pipeline-error surface — Foundry-style hierarchical view
// of every error AND warning currently on the canvas. One block per
// artifact whose canvas node has status='error' OR whose persisted
// snapshot trips a synchronous client-side validator (missing required
// params, literal-vs-literal split predicate, etc.).
//
// Render shape (per block):
//
//   Artifact icon  Artifact name                       [Go to node]
//     <warning icon (amber)>  Warning in collection item N: ...      ← split warnings
//     Board N: <widget type>
//       ● (red)    Missing parameter with ID: <fieldId>
//       ● (red)    <other field error>
//     Board M: <widget type>
//       ● <error>
//     <fallback message — only when no per-widget detail exists>
//
// Severity legend:
//   red AlertCircle    → ProblemReport.severity === 'error'
//   amber AlertTriangle → 'warning'
//
// MVP scope:
//   - transform_path: per-widget breakdown via getFieldErrors + the
//     widget's persisted errorMessage. Schema-aware checks (type
//     mismatch) deferred — left for a future iteration where the
//     view fetches the upstream chain output.
//   - pipeline_split: full validateSplitSpec including warnings.
//     The source dataset's schema is fetched on demand so column-ref
//     diagnostics are accurate.
//   - pipeline_join: top-level fallbackMessage only (validateJoinSpec
//     parity is a backlog item).
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
} from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import {
  getFieldErrors,
  getTransformSpec,
  type WidgetState,
} from '@/lib/pipelines/transformSpecs';
import { validateSplitSpec, type SplitSpec } from '@/lib/pipelines/splitSpec';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';

export type PipelineErrorWidgetSnapshot =
  | { kind: 'widgets'; widgets: WidgetState[] }
  | { kind: 'split';   spec: SplitSpec }
  | null;

export interface PipelineErrorEntry {
  nodeId: string;
  kind: 'split' | 'transform' | 'join' | 'output' | 'model';
  /** When `kind === 'output'`, the sub-kind drives the icon
   *  (dataset / object_type) so the bottom-panel row visually
   *  matches the output node on the canvas. Unused for the
   *  artifact kinds. */
  outputKind?: 'dataset' | 'object_type';
  label: string;
  /** Top-level message persisted on the row when the artifact was
   *  flagged status='error'. Surfaced when no per-widget detail
   *  applies — e.g. the failure happened post-compile during
   *  materialise, or this is a join we don't yet decode. `null`
   *  when the artifact is candidate purely on a warning. */
  fallbackMessage: string | null;
  /** Per-artifact snapshot needed by the view's deep diagnoser. */
  widgetSnapshot: PipelineErrorWidgetSnapshot;
  /** Source dataset feeding this artifact — used to fetch column
   *  schema for schema-aware checks. */
  sourceDatasetId: string | null;
  /** Pre-computed issue list — used by outputs (and any future kind
   *  that doesn't need the live diagnoser) so the collector can
   *  emit ONE entry per node carrying every problem the user needs
   *  to see, instead of one entry per problem with duplicate
   *  `nodeId` keys. Rendered exactly like `artifactIssues` from the
   *  diag pass. */
  staticIssues?: Issue[];
}

export interface Issue {
  severity: 'error' | 'warning';
  message: string;
}

interface Props {
  errors: PipelineErrorEntry[];
  onGoToNode: (nodeId: string) => void;
}

// Outputs need per-sub-kind icons to mirror the canvas chrome —
// same glyph + colour family as PipelineOutputNode KIND_META so a
// row in the panel reads as "this is your X output" at a glance.
function getKindIcon(entry: PipelineErrorEntry): React.ReactNode {
  switch (entry.kind) {
    case 'split':     return renderIconByName('split-columns', 14, '#166534');
    case 'transform': return renderIconByName('path',          14, '#7C3AED');
    case 'join':      return renderIconByName('join-table',    14, '#166534');
    case 'model':     return renderIconByName('learning',      14, '#8B5CF6');
    case 'output':
      switch (entry.outputKind) {
        case 'object_type': return renderIconByName('cube-add', 14, '#E07B39');
        case 'dataset':
        default:            return renderIconByName('th-add',   14, '#2D8659');
      }
  }
}

interface BoardIssues {
  boardIndex: number;
  widgetType: string;
  issues: Issue[];
}

interface ArtifactDiagnosis {
  /** Issues that don't tie to a single widget — e.g. split-level. */
  artifactIssues: Issue[];
  /** Per-widget breakdown for transforms. */
  boards: BoardIssues[];
}

/** Maps the widget editor's terse field-error messages onto Foundry's
 *  "Missing parameter with ID: <id>" pattern for required-empty cases.
 *  Other messages pass through with the field id prefix. */
function formatProblem(label: string, msg: string): string {
  const m = msg.trim();
  if (
    /^required$/i.test(m) ||
    /^pick a column$/i.test(m) ||
    /^pick at least one column$/i.test(m) ||
    /^choose an option$/i.test(m) ||
    /^expression is required$/i.test(m) ||
    /^enter a number$/i.test(m) ||
    /^add at least one (aggregation|value|mapping)$/i.test(m)
  ) {
    return `Missing required field: ${label}`;
  }
  return `${label}: ${m}`;
}

/** Diagnose a transform_path's widget stack. */
function diagnoseTransform(widgets: WidgetState[]): BoardIssues[] {
  const out: BoardIssues[] = [];
  widgets.forEach((w, idx) => {
    const spec = getTransformSpec(w.type);
    const issues: Issue[] = [];
    if (!spec) {
      issues.push({ severity: 'error', message: `Unknown transform type: ${w.type}` });
    } else {
      const errs = getFieldErrors(spec, w.params);
      for (const [fieldId, msg] of Object.entries(errs)) {
        const label = spec.fields.find((f) => f.id === fieldId)?.label ?? fieldId;
        issues.push({ severity: 'error', message: formatProblem(label, msg) });
      }
    }
    if (w.errorMessage && !issues.some((i) => i.message.includes(w.errorMessage!))) {
      issues.push({ severity: 'error', message: w.errorMessage });
    }
    if (issues.length > 0) {
      out.push({
        boardIndex: idx + 1,
        widgetType: spec?.name ?? w.type,
        issues,
      });
    }
  });
  return out;
}

/** Diagnose a SplitSpec given its source schema. validateSplitSpec
 *  already returns both errors and warnings — we just flatten them. */
function diagnoseSplit(spec: SplitSpec, schema: SchemaColumn[]): Issue[] {
  const { errors, warnings } = validateSplitSpec(spec, schema);
  const out: Issue[] = [];
  for (const e of errors)   out.push({ severity: 'error',   message: e.message });
  for (const w of warnings) out.push({ severity: 'warning', message: w.message });
  return out;
}

export default function BottomPanelPipelineErrorsView({ errors, onGoToNode }: Props) {
  // Schema cache — datasetId → SchemaColumn[]. Survives tab toggles
  // so flipping back to Pipeline errors doesn't trigger a refetch.
  const schemaCacheRef = useRef<Map<string, SchemaColumn[] | null>>(new Map());
  // In-flight fetch dedup so concurrent entries against the same
  // source dataset coalesce into one network call.
  const inflightRef = useRef<Map<string, Promise<void>>>(new Map());
  const [, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  // For each entry that needs a schema we haven't fetched yet,
  // kick off the request. The deep diagnosis re-runs when bump()
  // fires (schema arrived) via the memo below.
  useEffect(() => {
    let cancelled = false;
    for (const e of errors) {
      const dsId = e.sourceDatasetId;
      if (!dsId) continue;
      if (schemaCacheRef.current.has(dsId)) continue;
      if (inflightRef.current.has(dsId)) continue;
      const p = (async () => {
        try {
          const r = await fetch(`/api/datasets?datasetId=${encodeURIComponent(dsId)}`, { cache: 'no-store' });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const j = await r.json();
          const schema = j?.dataset?.schema;
          if (cancelled) return;
          schemaCacheRef.current.set(dsId, Array.isArray(schema) ? schema : []);
        } catch {
          if (cancelled) return;
          schemaCacheRef.current.set(dsId, null);
        } finally {
          inflightRef.current.delete(dsId);
          if (!cancelled) bump();
        }
      })();
      inflightRef.current.set(dsId, p);
    }
    return () => { cancelled = true; };
  }, [errors]);

  const diagnoses = useMemo<Map<string, ArtifactDiagnosis>>(() => {
    const map = new Map<string, ArtifactDiagnosis>();
    for (const e of errors) {
      const diag: ArtifactDiagnosis = { artifactIssues: [], boards: [] };
      if (e.widgetSnapshot?.kind === 'widgets') {
        diag.boards = diagnoseTransform(e.widgetSnapshot.widgets);
      } else if (e.widgetSnapshot?.kind === 'split') {
        const schema = e.sourceDatasetId ? schemaCacheRef.current.get(e.sourceDatasetId) : null;
        if (schema) {
          diag.artifactIssues = diagnoseSplit(e.widgetSnapshot.spec, schema);
        } else if (schema === null && e.sourceDatasetId && schemaCacheRef.current.has(e.sourceDatasetId)) {
          // Fetch settled but failed → fall back to spec-only (no
          // column-ref checks). Still surfaces the literal-vs-literal
          // advisory and any structural errors.
          diag.artifactIssues = diagnoseSplit(e.widgetSnapshot.spec, []);
        }
      }
      map.set(e.nodeId, diag);
    }
    return map;
  // Schemas live in a ref but bump() drives re-renders that recompute.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errors, /* trigger when bump() fires */ schemaCacheRef.current.size]);

  if (errors.length === 0) {
    return (
      <div style={{
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--ws-text-tertiary)',
        fontSize: 13,
      }}>
        No pipeline errors.
      </div>
    );
  }

  return (
    <div style={{
      height: '100%',
      overflowY: 'auto',
      padding: '4px 0',
    }}>
      {errors.map((e) => {
        const diag = diagnoses.get(e.nodeId) ?? { artifactIssues: [], boards: [] };
        const hasAny =
          diag.artifactIssues.length > 0 ||
          diag.boards.length > 0 ||
          (e.staticIssues?.length ?? 0) > 0;
        // Awaiting-schema state — split with unresolved schema cache.
        const awaitingSchema =
          e.widgetSnapshot?.kind === 'split' &&
          e.sourceDatasetId !== null &&
          !schemaCacheRef.current.has(e.sourceDatasetId);

        return (
          <div
            key={e.nodeId}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              padding: '10px 14px 12px',
              borderBottom: '1px solid var(--ws-border-subtle)',
            }}
          >
            <header style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
                {getKindIcon(e)}
              </span>
              <span style={{
                fontSize: 13,
                fontWeight: 500,
                color: 'var(--ws-text)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                minWidth: 0,
                flex: 1,
              }} title={e.label}>
                {e.label}
              </span>
              <button
                type="button"
                onClick={() => onGoToNode(e.nodeId)}
                title="Select and focus this node on the canvas"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '3px 8px',
                  background: 'var(--ws-bg-elevated)',
                  border: '1px solid var(--ws-border-strong)',
                  borderRadius: 4,
                  color: 'var(--ws-text-secondary)',
                  fontSize: 11.5,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                <ArrowRight size={11} />
                <span>Go to node</span>
              </button>
            </header>

            {/* Artifact-level issues. Combines the live-diag output
                with pre-computed `staticIssues` (used by outputs and
                anything else that doesn't run the diagnoser). Single
                list keeps the visual identical regardless of source.*/}
            {(() => {
              const merged = [...diag.artifactIssues, ...(e.staticIssues ?? [])];
              if (merged.length === 0) return null;
              return (
                <ul style={{
                  listStyle: 'none',
                  margin: 0,
                  padding: 0,
                  paddingLeft: 22,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}>
                  {merged.map((iss, i) => (
                    <IssueRow key={i} issue={iss} />
                  ))}
                </ul>
              );
            })()}

            {/* Per-widget breakdown (transforms). */}
            {diag.boards.length > 0 && (
              <div style={{ paddingLeft: 22, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {diag.boards.map((b) => (
                  <div key={b.boardIndex} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div style={{
                      fontSize: 12,
                      color: 'var(--ws-text-secondary)',
                      fontWeight: 500,
                    }}>
                      Board {b.boardIndex}: {b.widgetType}
                    </div>
                    <ul style={{
                      listStyle: 'none',
                      margin: 0,
                      padding: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                    }}>
                      {b.issues.map((iss, i) => {
                        const colour = iss.severity === 'warning' ? '#b45309' : '#b91c1c';
                        const iconName = iss.severity === 'warning' ? 'warning-sign' : 'error';
                        return (
                          <li key={i} style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 6,
                            paddingLeft: 18,
                            fontSize: 12,
                            lineHeight: 1.45,
                            color: colour,
                          }}>
                            <span style={{ flexShrink: 0, marginTop: 2, display: 'inline-flex' }}>
                              {renderIconByName(iconName, 12, colour)}
                            </span>
                            <span style={{ wordBreak: 'break-word' }}>{iss.message}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            )}

            {/* Loading state for splits whose schema hasn't arrived. */}
            {awaitingSchema && !hasAny && (
              <div style={{
                paddingLeft: 22,
                fontSize: 11.5,
                color: 'var(--ws-text-tertiary)',
                fontStyle: 'italic',
              }}>
                Loading diagnosis…
              </div>
            )}

            {/* Fallback — server-side error_message with no client-side
                breakdown (e.g. join, or runtime materialise failure). */}
            {!hasAny && !awaitingSchema && e.fallbackMessage && (
              <IssueRow issue={{ severity: 'error', message: e.fallbackMessage }} indent />
            )}
          </div>
        );
      })}
    </div>
  );
}

function IssueRow({ issue, indent }: { issue: Issue; indent?: boolean }) {
  const colour = issue.severity === 'warning' ? '#b45309' : '#b91c1c';
  // Solid BP glyphs (datasets-tab parity): `warning-sign` ámbar for
  // warnings, `error` red for errors. Replaces the outline lucide
  // pair (`AlertTriangle` / `AlertCircle`) so the visual matches
  // every other Foundry-style warning surface in the app.
  const iconName = issue.severity === 'warning' ? 'warning-sign' : 'error';
  return (
    <li style={{
      display: 'flex',
      alignItems: 'flex-start',
      gap: 6,
      paddingLeft: indent ? 22 : 0,
      fontSize: 12,
      color: colour,
      lineHeight: 1.45,
      listStyle: 'none',
    }}>
      <span style={{ flexShrink: 0, marginTop: 2, display: 'inline-flex' }}>
        {renderIconByName(iconName, 12, colour)}
      </span>
      <span style={{ wordBreak: 'break-word' }}>{issue.message}</span>
    </li>
  );
}
