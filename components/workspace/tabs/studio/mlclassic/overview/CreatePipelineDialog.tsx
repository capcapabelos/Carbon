'use client';

// components/workspace/tabs/studio/mlclassic/overview/CreatePipelineDialog.tsx
//
// Foundry-parity "Create pipeline" modal. Opened from the Batch
// inference card's "Create a pipeline" CTA — kept compact compared to
// the full-page CreatePipelineView (kind/compute selection happens
// later in the editor) so users get one click to a new artifact.
//
// Two fields:
//   · File name  — text input, defaulted to "New pipeline (timestamp)"
//   · Location   — read-only display + Browse → ProjectLocationPicker
//
// Save:
//   1. POST /api/pipelines with kind='batch' + compute='standard'
//      defaults (mirroring PipelinesTab's full-page flow).
//   2. Stash the new pipeline id into the PipelinesTab sessionStorage
//      nav state with view='editor' so the tab opens straight on the
//      canvas for this artifact.
//   3. navigateTo the Pipelines workspace tab. The PipelinesTab mount
//      effect reads the nav state and lands on the editor for the new
//      pipeline.

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useUser } from '@clerk/nextjs';
import { toast } from 'sonner';
import ProjectLocationPicker, {
  type LocationSelection,
} from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import { useFavoriteLocation } from '@/components/workspace/tabs/projects/useFavoriteLocation';
import FolderChipIcon from '@/components/workspace/shared/FolderChipIcon';
import ButtonSpinner from '@/components/workspace/shared/ButtonSpinner';
import { renderPipelineIcon } from '@/lib/icons/pipeline';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';


// Mirrors the constants used in PipelinesTab.tsx — duplicated here
// rather than exported because the nav contract is intentionally
// internal to that tab; this is a one-way hand-off and the keys are
// stable as long as PipelinesTab keeps its own restoreNav helper.
const PIPELINES_NAV_KEY = 'pipelines_tab_nav';


interface BootstrapModel {
  /** ml_registered_models.id. */
  modelId: string;
  /** Slug used in /api/ml/predict/<name>@<alias>. */
  modelName: string;
  /** Alias body without leading '@'. Null when no deployment exists yet. */
  alias?: string | null;
  /** Training run that produced the bootstrap context. Optional. */
  runId?: string | null;
}


interface Props {
  onClose: () => void;
  /** When set, the new pipeline is created with a pre-placed Model
   *  node pointing at this artifact. The MLClassic CTA always passes
   *  one; callers without ML context can leave it undefined. */
  bootstrapModel?: BootstrapModel | null;
  /** Called with the new pipeline id on successful create. The dialog
   *  already navigates to the Pipelines tab + opens the new artifact
   *  automatically; this hook is for callers that want to log or
   *  trigger a side-effect on top. */
  onCreated?: (pipelineId: string) => void;
}


/** Canvas-coordinate placement for the bootstrap Model node. ReactFlow
 *  centers around (0, 0); these coords land the card just left of
 *  center so the right-edge output handle is easy to drag from. */
const BOOTSTRAP_MODEL_NODE_POSITION = { x: 240, y: 200 };


function buildBootstrapSpec(bootstrap: BootstrapModel) {
  return {
    nodes: [
      {
        id: `model-${bootstrap.modelId}`,
        type: 'model',
        position: BOOTSTRAP_MODEL_NODE_POSITION,
        data: {
          modelId: bootstrap.modelId,
          modelName: bootstrap.modelName,
          alias: bootstrap.alias ?? null,
          runId: bootstrap.runId ?? null,
          errorMessage: null,
          // Stable output id minted at spawn — the predictions datasets
          // row is created under this id on deploy, so downstream wiring
          // resolves the model's output at design-time (before any deploy).
          producedDatasetId: crypto.randomUUID(),
        },
      },
    ],
    edges: [],
  };
}


function defaultPipelineName(): string {
  const d = new Date();
  const fmt = d.toLocaleString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
  });
  return `New pipeline (${fmt})`;
}


export default function CreatePipelineDialog({
  onClose, bootstrapModel, onCreated,
}: Props) {
  const { user } = useUser();
  const userId = user?.id ?? '';
  const { navigateTo } = useWorkspace();

  const [name, setName] = useState<string>(defaultPipelineName());
  const [location, setLocation] = useState<LocationSelection | null>(null);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [saving, setSaving] = useState(false);

  const { favorite } = useFavoriteLocation(userId);
  useEffect(() => { if (favorite && !location) setLocation(favorite); }, [favorite, location]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const trimmedName = name.trim();
  const nameValid = trimmedName.length > 0;
  const canSave = nameValid && location !== null && !saving;

  const handleSave = async () => {
    if (!canSave || !location) return;
    setSaving(true);
    try {
      // When the dialog was opened with a bootstrapModel, we ship a
      // pre-built spec containing the Model node so the canvas opens
      // with the artifact already placed (zero clicks to first useful
      // state). Without bootstrap, omit `spec` entirely — the server
      // defaults to an empty pipeline.
      const spec = bootstrapModel ? buildBootstrapSpec(bootstrapModel) : undefined;

      const resp = await fetch('/api/pipelines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: location.projectId,
          parentId: location.folderId,
          name: trimmedName,
          kind: 'batch',
          compute: 'standard',
          ...(spec ? { spec } : {}),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const friendly =
          data?.error === 'pipeline_name_taken'
            ? 'A pipeline with that name already exists in this folder.'
            : data?.message ?? data?.error ?? `Create failed (${resp.status})`;
        throw new Error(friendly);
      }

      const newPipelineId: string | undefined = data?.pipeline?.id;
      if (!newPipelineId) {
        throw new Error('Server did not return a pipeline id');
      }

      // Pre-stage the PipelinesTab nav state via two channels so the
      // hand-off works regardless of whether the tab is mounted yet:
      //   1. sessionStorage — read by the tab's mount effect on first
      //      ever mount (also survives a hard refresh of the tab).
      //   2. deepState on navigateTo — caught by a deepState-aware
      //      effect inside PipelinesTab on every render with new state,
      //      which is the only path that works when the tab is already
      //      mounted and the workspace shell just brings it forward
      //      (the original lone-sessionStorage approach silently failed
      //      in that case — user landed on the Home list).
      try {
        sessionStorage.setItem(
          PIPELINES_NAV_KEY,
          JSON.stringify({ view: 'editor', pipelineId: newPipelineId }),
        );
      } catch {
        // sessionStorage blocked (rare). deepState still drives the
        // hand-off; the only thing lost is refresh-persistence.
      }

      onCreated?.(newPipelineId);
      // Close the modal before navigating so the new tab paints cleanly.
      onClose();
      navigateTo({
        id: 'pipelines',
        type: 'pipelines',
        label: 'Pipeline Builder',
        deepState: {
          view: 'editor',
          pipelineId: newPipelineId,
        },
      });
      toast.success('Pipeline created', { description: trimmedName });
    } catch (err) {
      toast.error('Failed to create pipeline', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div role="dialog" aria-modal="true" style={styleOverlay} onClick={onClose}>
        <div onClick={(e) => e.stopPropagation()} style={styleCard}>
          <header style={styleHeader}>
            <span style={styleHeaderTitle}>Create pipeline</span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              style={styleCloseBtn}
            >
              <CloseIcon />
            </button>
          </header>

          <div style={styleBody}>
            {/* ── File name ──────────────────────────────────────── */}
            <div style={styleFieldGroup}>
              <label style={styleFieldLabel}>File name</label>
              <div style={styleNameInputWrap}>
                <span style={styleNameInputIcon}>{renderPipelineIcon(14)}</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  style={styleNameInput}
                  placeholder="New pipeline"
                  autoFocus
                />
                {nameValid && (
                  <span style={styleNameValidIcon} aria-hidden>
                    <CheckCircleIcon />
                  </span>
                )}
              </div>
            </div>

            {/* ── Location ───────────────────────────────────────── */}
            <div style={styleFieldGroup}>
              <label style={styleFieldLabel}>Location</label>
              <div style={styleLocationRow}>
                <div style={styleLocationDisplay}>
                  <FolderChipIcon folderId={location?.folderId} />
                  <span
                    style={{
                      flex: 1,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      color: location ? 'var(--ws-text)' : 'var(--ws-text-tertiary)',
                    }}
                  >
                    {location
                      ? (location.folderPath || `/${location.projectName}`)
                      : 'No location selected'}
                  </span>
                  <span style={{ color: 'var(--ws-text-tertiary)', display: 'inline-flex' }}>
                    <ChevronDownIcon />
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLocationPicker(true)}
                  style={styleBrowseBtn}
                  disabled={!userId}
                >
                  Browse
                </button>
              </div>
            </div>

          </div>

          <footer style={styleFooter}>
            <button type="button" onClick={onClose} style={styleCancelBtn}>
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!canSave}
              style={canSave ? styleSaveBtn : styleSaveBtnDisabled}
            >
              {saving ? <ButtonSpinner /> : 'Save'}
            </button>
          </footer>
        </div>
      </div>

      {showLocationPicker && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 1100 }}>
          <ProjectLocationPicker
            userId={userId}
            title="Choose pipeline location"
            onSelect={(loc) => {
              setLocation(loc);
              setShowLocationPicker(false);
            }}
            onClose={() => setShowLocationPicker(false)}
          />
        </div>,
        document.body,
      )}
    </>
  );
}


// ── Icons ─────────────────────────────────────────────────────────


function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M3 3l10 10M13 3L3 13" />
    </svg>
  );
}


function CheckCircleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="var(--ws-accent-success)" />
      <path d="M4.5 8l2.5 2.5L11.5 5.5" stroke="var(--ws-text-on-accent)" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}


function ChevronDownIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}


// ── Styles ────────────────────────────────────────────────────────


const styleOverlay: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'var(--ws-text-tertiary)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 1000,
};

const styleCard: React.CSSProperties = {
  background: 'var(--ws-bg-elevated)',
  borderRadius: 6,
  width: 'min(600px, 92vw)',
  maxHeight: '88vh',
  display: 'flex',
  flexDirection: 'column',
  boxShadow: '0 16px 40px var(--ws-shadow-heavy)',
  overflow: 'hidden',
};

const styleHeader: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '14px 20px',
  borderBottom: '1px solid var(--ws-border-light)',
};

const styleHeaderTitle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 600,
  color: 'var(--ws-text)',
};

const styleCloseBtn: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  padding: 4,
  cursor: 'pointer',
  color: 'var(--ws-text-secondary)',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 3,
};

const styleBody: React.CSSProperties = {
  padding: '18px 20px 8px',
  display: 'flex',
  flexDirection: 'column',
  gap: 18,
  overflowY: 'auto',
};

const styleFieldGroup: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};

const styleFieldLabel: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 500,
  color: 'var(--ws-text)',
};

const styleNameInputWrap: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '7px 10px',
  border: '1.5px solid var(--ws-accent-primary)',
  borderRadius: 4,
  background: 'var(--ws-bg-elevated)',
};

const styleNameInputIcon: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  color: 'var(--ws-accent-primary)',
  flexShrink: 0,
};

const styleNameInput: React.CSSProperties = {
  flex: 1,
  border: 'none',
  outline: 'none',
  background: 'transparent',
  fontFamily: 'inherit',
  fontSize: 13,
  color: 'var(--ws-text)',
};

const styleNameValidIcon: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  flexShrink: 0,
};

const styleLocationRow: React.CSSProperties = {
  display: 'flex',
  gap: 8,
};

const styleLocationDisplay: React.CSSProperties = {
  flex: 1,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '7px 10px',
  border: '1px solid var(--ws-border-strong)',
  borderRadius: 4,
  background: 'var(--ws-bg-elevated)',
  fontSize: 13,
  minWidth: 0,
};

const styleBrowseBtn: React.CSSProperties = {
  padding: '7px 14px',
  border: '1px solid var(--ws-border-strong)',
  borderRadius: 4,
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text)',
  fontSize: 12.5,
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
};

const styleFooter: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 8,
  padding: '12px 20px',
  borderTop: '1px solid var(--ws-border-light)',
  background: 'var(--ws-bg-subtle)',
};

const styleCancelBtn: React.CSSProperties = {
  padding: '7px 14px',
  border: '1px solid var(--ws-border-strong)',
  borderRadius: 4,
  background: 'var(--ws-bg-elevated)',
  color: 'var(--ws-text)',
  fontSize: 12.5,
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
};

const styleSaveBtn: React.CSSProperties = {
  padding: '7px 18px',
  border: 'none',
  borderRadius: 4,
  background: '#2D8659',
  color: '#fff',
  fontSize: 12.5,
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
};

const styleSaveBtnDisabled: React.CSSProperties = {
  ...styleSaveBtn,
  opacity: 0.5,
  cursor: 'not-allowed',
};
