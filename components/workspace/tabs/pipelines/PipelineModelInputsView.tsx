'use client';

// components/workspace/tabs/pipelines/PipelineModelInputsView.tsx
// ═══════════════════════════════════════════════════════════════════
// Model editor — the detailed full-canvas overlay that opens when the
// operator clicks "Edit" on a connected model artifact. Foundry-parity
// "Map inputs" surface:
//
//   ┌──────────────────────────────────────────────────────────────┐
//   │ [🎓 Model]  [Description]              [Applied]  [✕ Close]   │  ← action row
//   ├──────────────────────────────────────────────────────────────┤
//   │ ⓘ The output will only contain the columns from the model API… │  ← contract banner
//   │ MODEL                                                          │
//   │   [🎓 lillolo  /path/raw]                  [Configure resources]│
//   │ DEFINE MODEL INPUTS                                            │
//   │   base_command *   →  [Column, expression, or value ▾]  […]    │  ← one row per signature input
//   │   current_occupancy* → [Column, expression, or value ▾] […]    │
//   │   …                                                            │
//   ├──────────────────────────────────────────────────────────────┤
//   │ Input table   Errors (N)                                  ⌄    │  ← bottom tabs
//   └──────────────────────────────────────────────────────────────┘
//
// The model's input signature comes from the registered model version
// (resolved by the node's alias, else the latest version). Each input
// is bound to a column / expression / literal via the same
// PipelineConditionInput control the Split + Join builders use, so the
// mapping vocabulary stays identical across every editor.
//
// Mappings are keyed by input name and handed back to the canvas via
// `onApply`, which persists them on the model node's data (spec.nodes
// auto-save). No separate DB table yet — mirrors how pipeline_output
// nodes persist canvas-only.
// ═══════════════════════════════════════════════════════════════════

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Info,
  SlidersHorizontal,
  ArrowRight,
  MoreHorizontal,
  X,
  Loader2,
  FileText,
  Save,
  Copy,
  Eraser,
} from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import PipelineConditionInput, {
  type ConditionValue,
  displayLabel as conditionValueLabel,
} from './PipelineConditionInput';
import PipelineEditorExitDialog from './PipelineEditorExitDialog';
import { computeAcceptableCompatGroups, wrapColumnInCast } from '@/lib/pipelines/typeCompat';
import { reconcileStaleCast } from '@/lib/pipelines/conditionValueType';
import { validateMapping, type MappingProblem } from '@/lib/pipelines/mappingValidation';
import { signatureTypeToBaseType } from '@/lib/ml/registry/signature-types';
import { planModelOutputColumns, type ModelOutputColumn } from '@/lib/ml/inference/predictionOutput';
import { deriveTaskFromAlgorithm, isSupportedAlgorithm } from '@/lib/ml/registry/predict-helpers';
import styles from './pipelineModelInputsView.module.css';

const MODEL_COLOR = '#8B5CF6';

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

interface ModelSignatureField {
  name: string;
  type: string;
  optional?: boolean;
  nullable?: boolean;
}

export interface PipelineModelInputsViewProps {
  /** ml_registered_models.id — also accepted by the name-or-id route. */
  modelId: string;
  /** Display name of the model (shown in the MODEL chip). */
  modelName: string;
  /** Alias body without leading '@'. Resolves which version's signature
   *  drives the inputs; null → latest version. */
  alias?: string | null;
  /** Output dataset of the upstream artifact wired into the model's
   *  input handle. Used only for the "Input table" preview label. Null
   *  when the upstream hasn't materialised an output dataset yet. */
  inputDatasetId: string | null;
  /** Upstream artifact's resolved output columns, supplied by the canvas
   *  (the shared upstream-schema cache). Drives the column picker — the
   *  same source every other editor uses, so no bespoke fetch here. */
  columns?: SchemaColumn[];
  /** Persisted input → operand mappings, keyed by signature input name. */
  initialMappings?: Record<string, ConditionValue>;
  /** Persist the mappings back onto the model node. The canvas's live
   *  validation effect derives the node's error state (+ Pipeline errors)
   *  from them — the editor doesn't commit the verdict itself. */
  onApply: (mappings: Record<string, ConditionValue>) => void;
  onClose: () => void;
}

interface LoadedSignature {
  inputs: ModelSignatureField[];
  /** Raw declared outputs (kept for reference). */
  outputs: ModelSignatureField[];
  /** The columns the output dataset ACTUALLY produces — the single source
   *  of truth (planModelOutputColumns) the deploy materialiser + the
   *  downstream schema cache use. The "Model outputs" section renders these
   *  so what's shown IS what's produced. */
  outputColumns: ModelOutputColumn[];
  versionLabel: string | null;
  modelPath: string | null;
  description: string | null;
}

/** A signature field is required unless explicitly flagged optional
 *  (or the legacy `nullable`). Mirrors MLflow's required-by-default. */
function isRequired(f: ModelSignatureField): boolean {
  return !(f.optional ?? f.nullable ?? false);
}

export default function PipelineModelInputsView({
  modelId,
  modelName,
  alias,
  inputDatasetId,
  columns = [],
  initialMappings,
  onApply,
  onClose,
}: PipelineModelInputsViewProps) {
  const [sig, setSig] = useState<LoadedSignature | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mappings, setMappings] = useState<Record<string, ConditionValue>>(
    initialMappings ?? {},
  );
  const [showDescription, setShowDescription] = useState(false);
  const [showExitDialog, setShowExitDialog] = useState(false);
  // Per-input "…" menu — only one open at a time (keyed by input name).
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!menuFor) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuFor(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setMenuFor(null); }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [menuFor]);

  // Dirty tracking — the Apply button reads "Apply" while the mapping
  // differs from what was last committed, and flips to "Applied" once
  // persisted. Seeded with the persisted mappings so re-opening an
  // already-mapped model reads "Applied" immediately.
  const lastAppliedRef = useRef<string>(JSON.stringify(initialMappings ?? {}));
  const dirty = JSON.stringify(mappings) !== lastAppliedRef.current;

  // Resolve the model's input signature. GET /api/ml/models/:id returns
  // { model, versions, aliases }; pick the aliased version (else the
  // latest) and read its `signature.inputs`.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const r = await fetch(`/api/ml/models/${encodeURIComponent(modelId)}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        const versions: any[] = Array.isArray(j?.versions) ? j.versions : [];
        const aliases: any[] = Array.isArray(j?.aliases) ? j.aliases : [];

        let version: any = null;
        if (alias) {
          const a = aliases.find((x) => x.alias === alias);
          if (a) version = versions.find((v) => v.id === a.versionId) ?? null;
        }
        if (!version) version = versions[0] ?? null;

        const versionInputs: ModelSignatureField[] = Array.isArray(version?.signature?.inputs)
          ? version.signature.inputs
          : [];
        // 3B — when no published version carries a signature, fall back to
        // the latest succeeded run's dataset-derived schema so a trained-
        // but-unpublished model still shows its input columns.
        const latestRunInputs: ModelSignatureField[] = Array.isArray(j?.latestRunInputs)
          ? j.latestRunInputs
          : [];
        const inputs = versionInputs.length > 0 ? versionInputs : latestRunInputs;
        const outputs: ModelSignatureField[] = Array.isArray(version?.signature?.outputs)
          ? version.signature.outputs
          : [];
        // The ACTUAL produced columns: task channels (from the version's
        // algorithm) overridden by declared outputs — the same
        // planModelOutputColumns the materialiser + downstream cache use, so
        // what's shown here is exactly what the output will contain.
        const algo = typeof version?.algorithm === 'string' ? version.algorithm : null;
        const task = algo && isSupportedAlgorithm(algo) ? deriveTaskFromAlgorithm(algo) : '';
        const outputColumns = planModelOutputColumns(task, outputs);

        if (cancelled) return;
        setSig({
          inputs,
          outputs,
          outputColumns,
          versionLabel: version ? `v${version.version}` : null,
          modelPath: (j?.model?.path as string | undefined) ?? null,
          description: (j?.model?.description as string | undefined) ?? null,
        });
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load model signature');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [modelId, alias]);

  const inputs = sig?.inputs ?? [];
  const outputColumns = sig?.outputColumns ?? [];

  // Reconcile auto-cast wraps when the signature changes (re-train /
  // alias repoint / version switch) so a committed mapping's cast
  // target follows the input's new base type instead of going stale.
  useEffect(() => {
    const sigInputs = sig?.inputs ?? [];
    if (sigInputs.length === 0) return;
    setMappings((prev) => {
      let changed = false;
      const next: Record<string, ConditionValue> = { ...prev };
      for (const f of sigInputs) {
        const cur = prev[f.name];
        if (!cur) continue;
        const reconciled = reconcileStaleCast(cur, signatureTypeToBaseType(f.type), columns);
        if (reconciled !== cur) { next[f.name] = reconciled; changed = true; }
      }
      return changed ? next : prev;
    });
  }, [sig, columns]);

  // Type-compatibility problems per input — catches the literals and
  // expressions the column picker can't pre-filter. Required-ness is
  // tracked separately in `unmapped`.
  const typeProblems = useMemo(() => {
    const sigInputs = sig?.inputs ?? [];
    const out: Array<{ name: string; problem: MappingProblem }> = [];
    for (const f of sigInputs) {
      const problem = validateMapping(mappings[f.name], signatureTypeToBaseType(f.type), columns);
      if (problem) out.push({ name: f.name, problem });
    }
    return out;
  }, [sig, mappings, columns]);
  const typeProblemByName = useMemo(
    () => new Map(typeProblems.map((p) => [p.name, p.problem])),
    [typeProblems],
  );

  const setMapping = (name: string, next: ConditionValue) => {
    setMappings((prev) => ({ ...prev, [name]: next }));
  };

  // Apply persists in place (like the Split / Join builders) and keeps
  // the editor open — the button flips to "Applied". Close is a
  // separate action.
  const handleApply = () => {
    onApply(mappings);
    lastAppliedRef.current = JSON.stringify(mappings);
    // Force a re-render so `dirty` recomputes against the new baseline.
    setMappings((prev) => ({ ...prev }));
  };

  // Close contract — mirrors the Split / Transformations builders:
  // with unapplied changes, Close pops the exit dialog (Apply and close /
  // Close without applying / Cancel) instead of dropping the edits.
  const requestClose = useCallback(() => {
    if (dirty) setShowExitDialog(true);
    else onClose();
  }, [dirty, onClose]);
  const handleApplyAndClose = () => {
    setShowExitDialog(false);
    handleApply();
    onClose();
  };

  // Esc → requestClose (exit dialog when dirty, close outright otherwise).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [requestClose]);

  return (
    <div className={styles.root}>
      {/* ── Action row ───────────────────────────────────────────── */}
      <div className={styles.actionRow}>
        <span className={styles.titleChip}>
          <span className={styles.titleChipIcon}>
            {renderIconByName('learning', 15, MODEL_COLOR)}
          </span>
          Model
        </span>
        <button
          type="button"
          className={styles.descBtn}
          onClick={() => setShowDescription((v) => !v)}
        >
          <FileText size={13} />
          Description
        </button>

        <span className={styles.actionRowRight}>
          <button
            type="button"
            className={dirty ? styles.btnApply : styles.btnApplied}
            onClick={handleApply}
            disabled={loading || !dirty}
            title={dirty ? 'Persist the input mapping' : 'Mapping applied'}
          >
            <Save size={13} />
            {dirty ? 'Apply' : 'Applied'}
          </button>
          <button type="button" className={styles.btnClose} onClick={requestClose}>
            <X size={13} />
            Close
          </button>
        </span>
      </div>

      {showExitDialog && (
        <PipelineEditorExitDialog
          onApplyAndClose={handleApplyAndClose}
          onCloseWithoutApplying={() => { setShowExitDialog(false); onClose(); }}
          onCancel={() => setShowExitDialog(false)}
        />
      )}

      {/* ── Body ─────────────────────────────────────────────────── */}
      <div className={styles.body}>
        {/* Output contract banner — verbatim from Foundry's model node. */}
        <div className={styles.infoBanner}>
          <span className={styles.infoBannerIcon}><Info size={15} /></span>
          <span>
            The output will only contain the columns from the model API as shown
            below. The columns returned by the model will be cast into the types
            declared in the API. Any columns present in the output but omitted
            from the API will be dropped.
          </span>
        </div>

        {showDescription && (
          <div className={styles.infoBanner}>
            <span>
              {sig?.description?.trim()
                ? sig.description
                : 'No description for this model yet.'}
            </span>
          </div>
        )}

        {/* MODEL chip */}
        <div className={styles.inputsSection}>
          <span className={styles.sectionLabel}>Model</span>
          <div className={styles.modelRow}>
            <span className={styles.modelRowIdentity}>
              <span className={styles.modelRowIcon}>
                {renderIconByName('learning', 18, MODEL_COLOR)}
              </span>
              <span className={styles.modelRowText}>
                <span className={styles.modelRowName}>
                  {modelName || 'Model'}
                  {sig?.versionLabel ? ` · ${sig.versionLabel}` : ''}
                  {alias ? ` · @${alias}` : ''}
                </span>
                {sig?.modelPath && (
                  <span className={styles.modelRowPath}>{sig.modelPath}</span>
                )}
              </span>
            </span>
            <button
              type="button"
              className={styles.configBtn}
              title="Resource configuration — coming soon"
              disabled
            >
              <SlidersHorizontal size={13} />
              Configure resources
            </button>
          </div>
        </div>

        {/* DEFINE MODEL INPUTS */}
        <div className={styles.inputsSection}>
          <span className={styles.sectionLabel}>Define model inputs</span>

          {loading ? (
            <div className={styles.stateMsg}>
              <Loader2 size={15} className={styles.stateSpinner} />
              Loading model signature…
            </div>
          ) : error ? (
            <div className={styles.stateMsg}>{error}</div>
          ) : inputs.length === 0 ? (
            <div className={styles.stateMsg}>
              This model declares no inputs.
            </div>
          ) : (
            <div className={styles.inputsList}>
              {inputs.map((f) => {
                const required = isRequired(f);
                // Only surface columns of the same base type, or a type
                // castable to it via our expressions (auto-wrapped in
                // `cast` on pick). Parity with the Split / Join operators.
                const targetType = signatureTypeToBaseType(f.type);
                const acceptable = computeAcceptableCompatGroups(targetType) ?? undefined;
                const problem = typeProblemByName.get(f.name);
                return (
                  <div key={f.name} className={styles.inputRow}>
                    <span className={styles.inputName} title={problem ? problem.message : `${f.name} (${f.type})`}>
                      {f.name}
                      {required && <span className={styles.requiredMark}>*</span>}
                      <span className={styles.inputType}>{f.type}</span>
                      {problem && (
                        <span className={styles.requiredMark} title={problem.message} style={{ color: '#b91c1c' }}>
                          {renderIconByName('error', 12, '#b91c1c')}
                        </span>
                      )}
                    </span>
                    <span className={styles.inputArrow}>
                      <ArrowRight size={13} />
                    </span>
                    <span className={styles.inputControl}>
                      <PipelineConditionInput
                        value={mappings[f.name] ?? null}
                        onChange={(next) => setMapping(f.name, wrapColumnInCast(next, targetType, columns))}
                        columns={columns}
                        acceptableCompatGroups={acceptable}
                        targetBaseType={targetType}
                        placeholder="Column, expression, or value"
                      />
                    </span>
                    <span
                      className={styles.moreWrap}
                      ref={menuFor === f.name ? menuRef : undefined}
                    >
                      <button
                        type="button"
                        className={styles.inputMore}
                        title="More options"
                        aria-haspopup="menu"
                        aria-expanded={menuFor === f.name}
                        onClick={() => setMenuFor((cur) => (cur === f.name ? null : f.name))}
                      >
                        <MoreHorizontal size={14} />
                      </button>
                      {menuFor === f.name && (() => {
                        const label = conditionValueLabel(mappings[f.name] ?? null);
                        return (
                          <div className={styles.moreMenu} role="menu">
                            <button
                              type="button"
                              role="menuitem"
                              className={styles.moreMenuItem}
                              disabled={!label}
                              title={label ? 'Copy the mapped value' : 'Nothing to copy — this input is empty'}
                              onClick={() => {
                                if (label) navigator.clipboard?.writeText(label).catch(() => { /* ignore */ });
                                setMenuFor(null);
                              }}
                            >
                              <Copy size={13} />
                              Copy to clipboard
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className={styles.moreMenuItem}
                              disabled={!label}
                              title={label ? 'Empty this input (keeps the input, clears its value)' : 'This input is already empty'}
                              onClick={() => { setMapping(f.name, null); setMenuFor(null); }}
                            >
                              <Eraser size={13} />
                              Clear value
                            </button>
                          </div>
                        );
                      })()}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* MODEL OUTPUTS — the columns the model API emits, base-typed
            via the same signature bridge. Read-only: predictions are
            produced by the model, not authored here. */}
        {!loading && !error && outputColumns.length > 0 && (
          <div className={styles.inputsSection}>
            <span className={styles.sectionLabel}>Model outputs</span>
            <div className={styles.inputsList}>
              {outputColumns.map((o) => (
                <div key={o.name} className={styles.inputRow}>
                  <span className={styles.inputName} title={`${o.name} (${o.baseType})`}>
                    {o.name}
                    <span className={styles.inputType}>{o.baseType}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

    </div>
  );
}
