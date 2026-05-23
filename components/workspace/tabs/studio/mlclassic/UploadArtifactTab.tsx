'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  uploadModelArtifact,
  UploadArtifactError,
  type UploadInitResponse,
} from '@/lib/ml/registry/upload-client';
import { keys } from '@/lib/query/keys';
import type { ModelVersion } from '@/lib/ml/registry';
import VersionsList from './VersionsList';
import { useModelVersionStatus } from './useModelVersionStatus';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// UploadArtifactTab — source-specific surface for the upload flow.
// Replaces the docker-push placeholder. Three sections:
//   1. Drop-zone (or file picker fallback)
//   2. Inline status pill once a file is in flight
//   3. Available versions list (reuses <VersionsList>)
//
// Lifecycle states are LOCAL to one upload attempt:
//   idle → preparing → uploading(progress%) → committing → validating → ready
//                                                                    → failed
// "validating" hands off to useModelVersionStatus polling.
// ─────────────────────────────────────────────────────────────────────

const ACCEPT_EXTS = ['.joblib', '.pkl', '.pickle', '.onnx'];
const ACCEPT_ATTR = ACCEPT_EXTS.join(',');
const MAX_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB (ml-artifacts bucket cap)

type LocalState =
  | { kind: 'idle' }
  | { kind: 'preparing'; filename: string }
  | { kind: 'uploading'; filename: string; loaded: number; total: number }
  | { kind: 'committing'; filename: string }
  | { kind: 'validating'; filename: string; init: UploadInitResponse; commit: ModelVersion }
  | { kind: 'ready'; filename: string; version: ModelVersion }
  | { kind: 'failed'; filename: string; reason: string; recoverable: boolean };

interface Props {
  modelNameOrId: string;
  /** Purpose of the parent model. Forecast is not yet serveable through
   *  upload (no adapters), so we surface a clear block instead of
   *  letting the user upload bytes that can't be served. */
  modelPurpose?: 'forecast' | 'regression' | 'classification';
}

// ── Icons ──────────────────────────────────────────────────────────

function PackageIcon({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#8a9ba8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8.5L6.5 12l7-8" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

function Spinner() {
  return <span className={s.uploadSpinner} aria-hidden="true" />;
}

// ── Helpers ────────────────────────────────────────────────────────

function isAcceptedExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return ACCEPT_EXTS.some((ext) => lower.endsWith(ext));
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

// ── Component ──────────────────────────────────────────────────────

export default function UploadArtifactTab({ modelNameOrId, modelPurpose }: Props) {
  const [state, setState] = useState<LocalState>({ kind: 'idle' });
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const qc = useQueryClient();

  // Optional MLflow-style input example. Captured into a ref so the
  // value at file-pick time is what we send (textarea state could lag
  // by a render). Parse JSON lazily on submit; invalid JSON is shown
  // inline below the textarea.
  const [exampleText, setExampleText] = useState('');
  const [exampleError, setExampleError] = useState<string | null>(null);
  const parseExample = useCallback((raw: string): unknown | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    try {
      return JSON.parse(trimmed);
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : 'Invalid JSON');
    }
  }, []);

  // Block conditions — surfaced as inline guidance instead of letting
  // the user PUT bytes against an endpoint that will reject them.
  const blockReason: string | null =
    modelNameOrId === 'dev-stub'
      ? 'This model is the dev stub. Set DEV_SKIP_CREATE_MODAL=false in MLClassicTab and create a real model to enable upload.'
      : modelPurpose === 'forecast'
        ? 'Forecast models are not yet serveable through the upload path — no forecast adapters in the runtime. Use regression or classification while forecast adapters land.'
        : null;

  // Bridge: once commit returns the version, hand its number to the
  // polling hook. We stop polling as soon as the row reaches terminal.
  const polledVersionNumber =
    state.kind === 'validating' ? state.commit.version : null;

  const polled = useModelVersionStatus(modelNameOrId, polledVersionNumber);

  // React to polling outcome.
  useEffect(() => {
    if (state.kind !== 'validating' || !polled.version) return;
    if (polled.version.status === 'ready') {
      setState({ kind: 'ready', filename: state.filename, version: polled.version });
      qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelNameOrId) });
      toast.success(`v${polled.version.version} ready`, {
        description: 'Validation passed — artifact is serveable.',
        duration: 3500,
      });
    } else if (polled.version.status === 'failed') {
      setState({
        kind: 'failed',
        filename: state.filename,
        reason: polled.version.failureReason ?? 'Validation failed.',
        recoverable: true,
      });
      qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelNameOrId) });
    }
  }, [polled.version, state, modelNameOrId, qc]);

  const handleFile = useCallback(async (file: File) => {
    if (!isAcceptedExtension(file.name)) {
      toast.error('Unsupported file type', {
        description: `Allowed: ${ACCEPT_EXTS.join(', ')}`,
      });
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error('File too large', {
        description: `Max ${fmtBytes(MAX_BYTES)} per artifact.`,
      });
      return;
    }

    // Parse input example up-front so a bad paste fails fast and
    // doesn't waste an upload.
    let inputExample: unknown = undefined;
    try {
      inputExample = parseExample(exampleText);
      setExampleError(null);
    } catch (err) {
      setExampleError(err instanceof Error ? err.message : 'Invalid JSON');
      toast.error('Input example is not valid JSON', {
        description: 'Fix or clear the example and try again.',
      });
      return;
    }

    setState({ kind: 'preparing', filename: file.name });
    try {
      const result = await uploadModelArtifact({
        modelNameOrId,
        modelPurpose,
        file,
        filename: file.name,
        inputExample,
        onProgress: (loaded, total) => {
          setState((prev) => {
            // Only advance into 'uploading' if we're still in the
            // preparing/uploading phase — guard against stale callbacks
            // after the upload completes.
            if (prev.kind !== 'preparing' && prev.kind !== 'uploading') return prev;
            return { kind: 'uploading', filename: file.name, loaded, total };
          });
        },
      });
      // Bytes are in. Commit just ran inside uploadModelArtifact; we
      // jump straight to validating + start polling.
      setState({
        kind: 'validating',
        filename: file.name,
        init: result.init,
        commit: result.version,
      });
      qc.invalidateQueries({ queryKey: keys.ml.versions.list(modelNameOrId) });
    } catch (err) {
      const reason =
        err instanceof UploadArtifactError
          ? `[${err.stage}] ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Upload failed';
      setState({ kind: 'failed', filename: file.name, reason, recoverable: true });
      toast.error('Upload failed', { description: reason, duration: 5000 });
    }
  }, [modelNameOrId, qc]);

  // ── Drag & drop ──────────────────────────────────────────────────

  const onDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  }, [handleFile]);

  const onDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(true);
  }, []);

  const onDragLeave = useCallback(() => setDragOver(false), []);

  const openPicker = useCallback(() => {
    if (state.kind === 'preparing' || state.kind === 'uploading' || state.kind === 'committing') return;
    fileInputRef.current?.click();
  }, [state.kind]);

  const reset = useCallback(() => setState({ kind: 'idle' }), []);

  const inFlight =
    state.kind === 'preparing' ||
    state.kind === 'uploading' ||
    state.kind === 'committing' ||
    state.kind === 'validating';

  return (
    <div className={s.sourceTab}>
      {/* ── Push / Upload section ── */}
      <h3 className={s.sourceSectionTitle}>Upload model artifact</h3>
      <p className={s.sourceSectionDesc}>
        Drop a serialized model file. We validate it loads in our runtime, then it
        becomes promotable to an alias.
      </p>

      <div className={s.uploadCard}>
        {blockReason && (
          <div className={s.uploadBlockedBanner} role="status">
            <strong>Upload disabled</strong>
            <span>{blockReason}</span>
          </div>
        )}
        <div
          className={`${s.uploadDropZone} ${dragOver ? s.uploadDropZoneActive : ''} ${inFlight ? s.uploadDropZoneBusy : ''} ${blockReason ? s.uploadDropZoneBusy : ''}`}
          onClick={blockReason ? undefined : openPicker}
          onDrop={blockReason ? undefined : onDrop}
          onDragOver={blockReason ? undefined : onDragOver}
          onDragLeave={blockReason ? undefined : onDragLeave}
          role="button"
          tabIndex={inFlight || !!blockReason ? -1 : 0}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !inFlight && !blockReason) {
              e.preventDefault();
              openPicker();
            }
          }}
          aria-disabled={inFlight || !!blockReason}
        >
          <PackageIcon />
          {state.kind === 'idle' && (
            <>
              <span className={s.uploadDropZoneTitle}>Drop your model file here</span>
              <span className={s.uploadDropZoneHint}>
                or <span className={s.uploadDropZoneBrowse}>click to browse</span>
              </span>
              <span className={s.uploadDropZoneMeta}>
                {ACCEPT_EXTS.join(' · ')} · up to {fmtBytes(MAX_BYTES)}
              </span>
            </>
          )}

          {state.kind === 'preparing' && (
            <>
              <span className={s.uploadDropZoneTitle}>{state.filename}</span>
              <span className={s.uploadDropZoneHint}>
                <Spinner /> Preparing upload…
              </span>
            </>
          )}

          {state.kind === 'uploading' && (
            <>
              <span className={s.uploadDropZoneTitle}>{state.filename}</span>
              <div className={s.uploadProgressBar}>
                <div
                  className={s.uploadProgressFill}
                  style={{ width: `${Math.round((state.loaded / Math.max(state.total, 1)) * 100)}%` }}
                />
              </div>
              <span className={s.uploadProgressLabel}>
                {fmtBytes(state.loaded)} / {fmtBytes(state.total)}
                {' · '}
                {Math.round((state.loaded / Math.max(state.total, 1)) * 100)}%
              </span>
            </>
          )}

          {state.kind === 'committing' && (
            <>
              <span className={s.uploadDropZoneTitle}>{state.filename}</span>
              <span className={s.uploadDropZoneHint}>
                <Spinner /> Finalizing…
              </span>
            </>
          )}

          {state.kind === 'validating' && (
            <>
              <span className={s.uploadDropZoneTitle}>
                {state.filename} <span className={s.uploadVersionTag}>v{state.commit.version}</span>
              </span>
              <span className={s.uploadDropZoneHint}>
                <Spinner /> Validating in runtime…
              </span>
            </>
          )}

          {state.kind === 'ready' && (
            <>
              <span className={`${s.uploadDropZoneTitle} ${s.uploadDropZoneTitleOk}`}>
                <span className={s.uploadCheckBubble}><CheckIcon /></span>
                v{state.version.version} ready
              </span>
              <span className={s.uploadDropZoneHint}>
                {state.filename} · {fmtBytes(state.version.sizeBytes ?? 0)}
              </span>
              <button type="button" className={s.uploadResetBtn} onClick={(e) => { e.stopPropagation(); reset(); }}>
                Upload another
              </button>
            </>
          )}

          {state.kind === 'failed' && (
            <>
              <span className={`${s.uploadDropZoneTitle} ${s.uploadDropZoneTitleFail}`}>
                <span className={s.uploadFailBubble}><XIcon /></span>
                Upload failed
              </span>
              <span className={s.uploadDropZoneHint} title={state.reason}>
                {state.filename} · {state.reason.length > 80 ? `${state.reason.slice(0, 80)}…` : state.reason}
              </span>
              <button type="button" className={s.uploadResetBtn} onClick={(e) => { e.stopPropagation(); reset(); }}>
                Try again
              </button>
            </>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPT_ATTR}
            className={s.uploadHiddenInput}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
              // reset so picking the same file twice re-fires onChange
              e.target.value = '';
            }}
          />
        </div>

        {/* Optional input example (MLflow-style). Used to render real
            curl examples in Live deployment. Future: powers signature
            inference via a smoke predict on the validator side. */}
        <details className={s.uploadExampleDisclosure}>
          <summary className={s.uploadExampleSummary}>
            Attach input example <span className={s.uploadExampleSummaryHint}>(optional, JSON)</span>
          </summary>
          <div className={s.uploadExampleBody}>
            <textarea
              className={`${s.uploadExampleTextarea} ${exampleError ? s.uploadExampleTextareaInvalid : ''}`}
              value={exampleText}
              onChange={(e) => {
                setExampleText(e.target.value);
                if (exampleError) setExampleError(null);
              }}
              onBlur={() => {
                try { parseExample(exampleText); setExampleError(null); }
                catch (err) { setExampleError(err instanceof Error ? err.message : 'Invalid JSON'); }
              }}
              placeholder={`{\n  "instances": [\n    { "feature_1": 1.0, "feature_2": "a" }\n  ]\n}`}
              disabled={inFlight}
              rows={6}
              spellCheck={false}
            />
            {exampleError ? (
              <div className={s.uploadExampleError}>JSON error: {exampleError}</div>
            ) : (
              <div className={s.uploadExampleHint}>
                Stored alongside the artifact. Live deployment tab will use it for the curl body,
                so paste a representative request your model expects.
              </div>
            )}
          </div>
        </details>
      </div>

      {/* ── Available versions ── */}
      <h3 className={s.sourceSectionTitle}>Available versions</h3>
      <p className={s.sourceSectionDesc}>
        Every artifact you push lands here. Promote one to <code>@production</code> or
        <code>@staging</code> to start serving predictions through it.
      </p>

      <VersionsList modelNameOrId={modelNameOrId} bare />
    </div>
  );
}
