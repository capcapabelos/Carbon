'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import type { CreatedMLModel } from './CreateMLModelModal';
import { getPurpose } from './mlPurposes';
import AddModelVersionModal, { type ModelVersionSource } from './AddModelVersionModal';
import ExternalEndpointModal from './ExternalEndpointModal';
import UploadArtifactTab from './UploadArtifactTab';
import LiveDeploymentTab from './LiveDeploymentTab';
import TagsPanel from './TagsPanel';
import MarkdownDescription from './MarkdownDescription';
import { useModelTags } from './useRegistryTags';
import VersionsList from './VersionsList';
import { keys } from '@/lib/query/keys';
import type { ModelVersion } from '@/lib/ml/registry';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// MLModelDetail — model-artifact view shown when the user clicks
// "View model" in the overview. Top tabs (Overview / [source-tab] /
// Live deployment / Experiments / Details) plus an About / Schedules
// sidebar on the left and the main version surface on the right.
//
// versionSource decides whether an extra source-specific top tab is
// surfaced and how the Overview empty state guides the user:
//   'none'     → generic "Add model version" CTA on Overview
//   'upload'   → "Artifact upload" tab + 3-step guide on Overview
//   'external' → reserved for Phase 4 (currently shown as a toast)
// ─────────────────────────────────────────────────────────────────────

type VersionSource = 'none' | 'upload' | 'external';
type TopTab = 'overview' | 'artifact-upload' | 'live-deployment' | 'experiments' | 'details';
type SidebarTab = 'about' | 'schedules';

interface Props {
  model: CreatedMLModel;
  onBack?: () => void;
}

// ── Helpers ──

function relativeTime(iso: string): string {
  try {
    const date = new Date(iso);
    const sec = Math.floor((Date.now() - date.getTime()) / 1000);
    if (sec < 60) return 'just now';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} hour${hr === 1 ? '' : 's'} ago`;
    const day = Math.floor(hr / 24);
    return `${day} day${day === 1 ? '' : 's'} ago`;
  } catch { return ''; }
}

/** Foundry-style RID composed from model location + id. Purely cosmetic
 *  — Node has no equivalent global identifier yet, but the format reads
 *  well in the About panel and is stable across renders. */
function rid(model: CreatedMLModel): string {
  const project = (model.location.projectName || 'workspace').toLowerCase().replace(/\s+/g, '-');
  return `ri.models.${project}.model.${model.id}`;
}

// ── Icons ──

function BranchIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="4" cy="3" r="1.5" /><circle cx="4" cy="13" r="1.5" /><circle cx="12" cy="6" r="1.5" />
      <path d="M4 5v6M4 11c0-3 8-3 8-5" />
    </svg>
  );
}

function MountainEmptyIcon() {
  return (
    <svg width="56" height="56" viewBox="0 0 64 64" fill="#a7b6c2" aria-hidden="true">
      <path d="M22 22 L34 38 L42 30 L58 52 L6 52 Z" />
    </svg>
  );
}

function PlusIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function ChevronDown({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="#8a9ba8" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function WarnIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="#8a9ba8" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="6.5" />
      <line x1="8" y1="5" x2="8" y2="9" /><circle cx="8" cy="11.5" r="0.5" fill="#8a9ba8" />
    </svg>
  );
}

// ─────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────

export default function MLModelDetail({ model, onBack }: Props) {
  const [topTab, setTopTab] = useState<TopTab>('overview');
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('about');
  const [addVersionModalOpen, setAddVersionModalOpen] = useState(false);
  const [externalModalOpen, setExternalModalOpen] = useState(false);
  // 'upload' once the user picks "Upload model artifact" in
  // AddModelVersionModal. Unlocks the Artifact upload top tab + the
  // guided 3-step empty state on Overview. External is gated to a
  // toast until Phase 4 lands its own schema + serving path.
  const [versionSource, setVersionSource] = useState<VersionSource>('none');

  const { user } = useUser();
  const purposeDef = getPurpose(model.purpose);
  const authorName = user?.fullName || user?.username || 'You';
  const created = relativeTime(model.createdAt);

  // Drive Overview's main-pane choice (empty-state-guide vs versions list).
  // Reuses the same fetch VersionsList does so cache hits are free.
  const versionsQuery = useQuery({
    queryKey: keys.ml.versions.list(model.id),
    enabled: !!model.id && model.id !== 'dev-stub',
    staleTime: 5_000,
    queryFn: async (): Promise<ModelVersion[]> => {
      const res = await fetch(`/api/ml/models/${encodeURIComponent(model.id)}/versions`);
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`versions list failed (${res.status})`);
      const data = await res.json();
      return data.versions ?? [];
    },
  });
  const versions = versionsQuery.data ?? [];
  const hasVersions = versions.length > 0;

  // Model-level tags (sidebar About panel).
  const { tags: modelTags, setTag: setModelTag, deleteTag: deleteModelTag, isMutating: tagsMutating } =
    useModelTags(model.id);

  // Local description state — synced from prop on mount, updated
  // optimistically on save. Parent (MLClassicTab) doesn't re-render
  // on this change today; that's fine for MVP since the detail page
  // is the only surface that reads description.
  const [description, setDescription] = useState<string | null>(model.description ?? null);
  useEffect(() => {
    setDescription(model.description ?? null);
  }, [model.description]);

  const handleSaveDescription = useCallback(async (next: string | null) => {
    if (model.id === 'dev-stub') {
      // Dev stub model isn't persisted; mutate local only.
      setDescription(next);
      return;
    }
    const res = await fetch(`/api/ml/models/${encodeURIComponent(model.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: next }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({} as any));
      throw new Error(body?.message || body?.error || `update failed (${res.status})`);
    }
    setDescription(next);
  }, [model.id]);

  const handleAddVersionConfirm = useCallback((source: ModelVersionSource) => {
    setAddVersionModalOpen(false);
    if (source === 'upload') {
      setVersionSource('upload');
      setTopTab('artifact-upload');
      return;
    }
    // External path (Phase 7): block the dev stub since there's no
    // real model row to attach the new version to.
    if (model.id === 'dev-stub') {
      toast.info('External endpoint registration requires a real model', {
        description: 'Flip DEV_SKIP_CREATE_MODAL=false to use the real create flow.',
        duration: 4000,
      });
      return;
    }
    setVersionSource('external');
    setExternalModalOpen(true);
  }, [model.id]);

  return (
    <div className={s.detailWrap}>
      {/* ── Top tabs ── */}
      <div className={s.detailTopTabs}>
        {onBack && (
          <button type="button" className={s.detailBackBtn} onClick={onBack} title="Back to training pipeline" aria-label="Back">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3L5 8l5 5" /></svg>
          </button>
        )}
        {([
          { id: 'overview',        label: 'Overview',        visible: true },
          { id: 'artifact-upload', label: 'Artifact upload', visible: versionSource === 'upload' },
          { id: 'live-deployment', label: 'Live deployment', visible: true },
          { id: 'experiments',     label: 'Experiments',     visible: true },
          { id: 'details',         label: 'Details',         visible: true },
        ] as Array<{ id: TopTab; label: string; visible: boolean }>)
          .filter(t => t.visible)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              className={`${s.detailTopTab} ${topTab === t.id ? s.detailTopTabActive : ''}`}
              onClick={() => setTopTab(t.id)}
            >
              {t.label}
            </button>
          ))}
      </div>

      {/* ── Body ── */}
      <div className={s.detailBody}>

        {topTab === 'overview' && (
          <>
            {/* ── Left sidebar ── */}
            <aside className={s.detailSidebar}>
              <div className={s.detailSidebarIdentity}>
                <span style={{ color: purposeDef.color, display: 'flex', width: 18, height: 18 }}>{purposeDef.icon}</span>
                <span className={s.detailSidebarIdentityName}>{model.name}</span>
              </div>

              <div className={s.detailSidebarSubTabs}>
                <button
                  type="button"
                  className={`${s.detailSidebarSubTab} ${sidebarTab === 'about' ? s.detailSidebarSubTabActive : ''}`}
                  onClick={() => setSidebarTab('about')}
                >
                  About
                </button>
                <button
                  type="button"
                  className={`${s.detailSidebarSubTab} ${sidebarTab === 'schedules' ? s.detailSidebarSubTabActive : ''}`}
                  onClick={() => setSidebarTab('schedules')}
                >
                  Schedules
                </button>
              </div>

              <div className={s.detailSidebarContent}>
                {sidebarTab === 'about' && (
                  <>
                    <MarkdownDescription
                      value={description}
                      onSave={handleSaveDescription}
                      readOnly={model.id === 'dev-stub'}
                    />

                    <div className={s.detailKvList}>
                      <div className={s.detailKvRow}>
                        <span className={s.detailKvLabel}>Created</span>
                        <span className={s.detailKvValue}>
                          {created} <span className={s.detailKvAuthor}>by <a href="#" onClick={(e) => e.preventDefault()}>{authorName}</a></span>
                        </span>
                      </div>
                      <div className={s.detailKvRow}>
                        <span className={s.detailKvLabel}>Model</span>
                        <span className={`${s.detailKvValue} ${s.detailKvValueMono}`} title={rid(model)}>{rid(model)}</span>
                      </div>
                    </div>

                    {/* Tags — model-level metadata (MLflow-style) */}
                    <TagsPanel
                      tags={modelTags}
                      onSet={setModelTag}
                      onDelete={deleteModelTag}
                      busy={tagsMutating}
                      readOnly={model.id === 'dev-stub'}
                      valueMaxLength={5000}
                    />

                    {/* Branch selector */}
                    <button type="button" className={s.detailDropdown} disabled>
                      <BranchIcon size={13} />
                      <span className={s.detailDropdownLabel}>master</span>
                      <ChevronDown />
                    </button>

                    {/* Version selector */}
                    <button
                      type="button"
                      className={`${s.detailDropdown} ${hasVersions ? '' : s.detailDropdownMuted}`}
                      disabled={!hasVersions}
                      title={hasVersions ? `Latest: v${versions[0].version}` : ''}
                    >
                      {hasVersions ? (
                        <>
                          <span className={s.detailDropdownLabel}>v{versions[0].version}</span>
                          <span className={s.detailKvAuthor}>({versions.length} total)</span>
                        </>
                      ) : (
                        <>
                          <WarnIcon size={13} />
                          <span className={s.detailDropdownLabel}>No model versions available</span>
                        </>
                      )}
                      <ChevronDown />
                    </button>

                    {/* Function block */}
                    <div className={s.detailSection}>
                      <div className={s.detailSectionHeader}>
                        <span className={s.detailSectionTitle}>Function</span>
                        <button
                          type="button"
                          className={s.detailIconBtn}
                          title="Publish a function version"
                          onClick={() => setAddVersionModalOpen(true)}
                        >
                          <PlusIcon />
                        </button>
                      </div>
                      <p className={s.detailSectionMuted}>No function version published.</p>
                    </div>
                  </>
                )}

                {sidebarTab === 'schedules' && (
                  <p className={s.detailSectionMuted}>No schedules configured.</p>
                )}
              </div>
            </aside>

            {/* ── Main pane ── */}
            <main className={s.detailMain}>
              {hasVersions ? (
                <div className={s.detailVersionsHost}>
                  <div className={s.detailVersionsHeader}>
                    <h3 className={s.detailVersionsTitle}>Versions</h3>
                    <button
                      type="button"
                      className={s.detailVersionsAddBtn}
                      onClick={() => setAddVersionModalOpen(true)}
                    >
                      <PlusIcon size={11} />
                      <span style={{ marginLeft: 6 }}>Add version</span>
                    </button>
                  </div>
                  <VersionsList modelNameOrId={model.id} bare />
                </div>
              ) : versionSource === 'upload' ? (
                /* 3-step guide once the user picked "Upload" but no
                   version has been pushed yet. Mirrors the original
                   container-images guide but rewritten for upload. */
                <div className={s.detailEmptyState}>
                  <MountainEmptyIcon />
                  <h3 className={s.detailEmptyTitle}>No model versions</h3>
                  <p className={s.detailEmptyDesc}>Upload a model artifact to create your first version</p>

                  <div className={s.detailStepsCard}>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>1</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Upload model artifact</span>
                        <p className={s.detailStepDesc}>
                          In the <em>Artifact upload</em> tab, drop your serialized model file
                          (.joblib, .pkl, .onnx).
                        </p>
                        <button
                          type="button"
                          className={s.detailStepBtn}
                          onClick={() => setTopTab('artifact-upload')}
                        >
                          Upload artifact
                        </button>
                      </div>
                    </div>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>2</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Wait for validation</span>
                        <p className={s.detailStepDesc}>
                          We smoke-test that the artifact loads in our runtime (~10 seconds).
                        </p>
                      </div>
                    </div>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>3</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Promote to alias</span>
                        <p className={s.detailStepDesc}>
                          Your new version will appear{' '}
                          <a href="#" className={s.docLink} onClick={(e) => e.preventDefault()}>here</a>.
                          Promote it to <code>@production</code> to start serving predictions.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* Generic empty state — user hasn't picked a source yet. */
                <div className={s.detailEmptyState}>
                  <MountainEmptyIcon />
                  <h3 className={s.detailEmptyTitle}>No model versions</h3>
                  <p className={s.detailEmptyDesc}>
                    This model was created, but no versions have been published on this branch.
                  </p>
                  <button type="button" className={s.detailEmptyCta} onClick={() => setAddVersionModalOpen(true)}>
                    <PlusIcon size={11} />
                    <span style={{ marginLeft: 6 }}>Add model version</span>
                  </button>
                </div>
              )}
            </main>
          </>
        )}

        {topTab === 'artifact-upload' && (
          <UploadArtifactTab modelNameOrId={model.id} modelPurpose={model.purpose} />
        )}

        {topTab === 'live-deployment' && (
          <LiveDeploymentTab modelNameOrId={model.id} modelName={model.name} />
        )}
        {topTab === 'experiments' && (
          <div className={s.detailPlaceholder}>Experiments — training runs list lives here.</div>
        )}
        {topTab === 'details' && (
          <div className={s.detailPlaceholder}>Details — coming next.</div>
        )}

      </div>

      {/* ── Add model version modal (External / Upload) ── */}
      {addVersionModalOpen && (
        <AddModelVersionModal
          onConfirm={handleAddVersionConfirm}
          onCancel={() => setAddVersionModalOpen(false)}
        />
      )}

      {/* ── External endpoint form (Phase 7) ── */}
      {externalModalOpen && (
        <ExternalEndpointModal
          modelNameOrId={model.id}
          onClose={() => setExternalModalOpen(false)}
        />
      )}
    </div>
  );
}
