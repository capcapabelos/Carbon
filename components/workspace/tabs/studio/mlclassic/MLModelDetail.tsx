'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { useUser } from '@clerk/nextjs';
import type { CreatedMLModel } from './CreateMLModelModal';
import { getPurpose } from './mlPurposes';
import AddModelVersionModal, { type ModelVersionSource } from './AddModelVersionModal';
import ContainerImagesTab from './ContainerImagesTab';
import DetailsMain from './DetailsMain';
import ExperimentsTab from './ExperimentsTab';
import ExternalEndpointModal from './ExternalEndpointModal';
import LiveDeploymentContainerEmpty from './LiveDeploymentContainerEmpty';
import TagsPanel from './TagsPanel';
import MarkdownDescription from './MarkdownDescription';
import { useModelTags } from './useRegistryTags';
import s from './mlModelWizard.module.css';

// ─────────────────────────────────────────────────────────────────────
// MLModelDetail — model-artifact view shown when the user clicks
// "View model" in the overview. Top tabs (Overview / [source-tab] /
// Live deployment / Experiments / Details) plus an About / Schedules
// sidebar on the left and the main version surface on the right.
//
// versionSource decides how the Overview empty state guides the user
// once they've started an Add-version flow.
//   'none'      → generic "Add model version" CTA on Overview
//   'external'  → opens ExternalEndpointModal
//   'container' → swaps Overview to the 3-step container guide
//                 (push image → configure → view). Sidebar surfaces a
//                 "Create new version" button. The push pipeline lands
//                 in the next chunk of work.
// ─────────────────────────────────────────────────────────────────────

type VersionSource = 'none' | 'external' | 'container';
type TopTab = 'overview' | 'container-images' | 'live-deployment' | 'experiments' | 'details';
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
  // Set to 'external' once the user picks "Connect an externally hosted
  // model" in AddModelVersionModal. Drives the Overview empty-state
  // copy after a flow has been initiated.
  const [versionSource, setVersionSource] = useState<VersionSource>('none');

  const { user } = useUser();
  const purposeDef = getPurpose(model.purpose);
  const authorName = user?.fullName || user?.username || 'You';
  const created = relativeTime(model.createdAt);

  // Versions list intentionally not fetched while the container build
  // pipeline is in flight. The artifact-paradigm version rows (legacy)
  // would otherwise surface in this UI even though they belong to a
  // retired flow. Re-wire to the container registry once available.
  const hasVersions = false;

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
    // Container source — switches Overview to the 3-step guide. The
    // actual push pipeline (registry + entrypoint contract + builder)
    // lands next; the Push button in step 1 is a placeholder for now.
    if (source === 'container') {
      setVersionSource('container');
      return;
    }
    // External path: block the dev stub since there's no real model
    // row to attach the new version to.
    if (model.id === 'dev-stub') {
      toast.info('External endpoint registration requires a real model', {
        description: 'Flip DEV_SKIP_CREATE_MODAL=false to use the real create flow.',
        duration: 4000,
      });
      return;
    }
    if (source === 'external') {
      setVersionSource('external');
      setExternalModalOpen(true);
    }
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
          { id: 'overview',         label: 'Overview',         visible: true },
          // Container source replaces Experiments with Container images.
          // Experiments stays in the default/external flow.
          { id: 'container-images', label: 'Container images', visible: versionSource === 'container' },
          { id: 'live-deployment',  label: 'Live deployment',  visible: true },
          { id: 'experiments',      label: 'Experiments',      visible: versionSource !== 'container' },
          { id: 'details',          label: 'Details',          visible: true },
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

        {(topTab === 'overview' || topTab === 'details') && (
          <>
            {/* ── Left sidebar ──
                Overview AND Details share the About/Schedules sidebar.
                Only the main pane swaps depending on topTab. */}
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

                    {/* Version selector — always reads "No model
                        versions available" while the container build
                        pipeline is in flight (see hasVersions). */}
                    <button
                      type="button"
                      className={`${s.detailDropdown} ${s.detailDropdownMuted}`}
                      disabled
                    >
                      <WarnIcon size={13} />
                      <span className={s.detailDropdownLabel}>No model versions available</span>
                      <ChevronDown />
                    </button>

                    {/* "Create new version" CTA — appears once a source
                        has been picked (container today). Lives under the
                        version selector so it reads as the next action
                        after seeing "no versions yet". */}
                    {!hasVersions && versionSource === 'container' && (
                      <button
                        type="button"
                        className={s.detailSidebarCreateBtn}
                        onClick={() => setTopTab('container-images')}
                      >
                        <PlusIcon size={11} />
                        <span style={{ marginLeft: 6 }}>Create new version</span>
                      </button>
                    )}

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

            {/* ── Main pane ──
                Details uses the same sidebar but a different right pane
                (Resource usage metrics + Job spec). Switch on topTab. */}
            <main className={s.detailMain}>
              {topTab === 'details' ? (
                <DetailsMain />
              ) : versionSource === 'container' ? (
                /* Container 3-step guide once the user picked "Import
                   containerized model". The Push button is a placeholder
                   until the container import pipeline (registry +
                   entrypoint contract + builder) lands. */
                <div className={s.detailEmptyState}>
                  <MountainEmptyIcon />
                  <h3 className={s.detailEmptyTitle}>No model versions</h3>
                  <p className={s.detailEmptyDesc}>Configure model images to create a model version</p>

                  <div className={s.detailStepsCard}>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>1</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Push model image to repository</span>
                        <p className={s.detailStepDesc}>
                          In the <em>Container images</em> tab, push your model image(s) to the
                          repo associated with this model.
                        </p>
                        <button
                          type="button"
                          className={s.detailStepBtn}
                          onClick={() => setTopTab('container-images')}
                        >
                          Push image
                        </button>
                      </div>
                    </div>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>2</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>Configure model image</span>
                        <p className={s.detailStepDesc}>
                          Configure your model image to create a model version.
                        </p>
                      </div>
                    </div>
                    <div className={s.detailStep}>
                      <span className={s.detailStepNumber}>3</span>
                      <div className={s.detailStepContent}>
                        <span className={s.detailStepTitle}>View your model versions</span>
                        <p className={s.detailStepDesc}>
                          Your model version will appear here.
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

        {topTab === 'container-images' && (
          <ContainerImagesTab modelNameOrId={model.id} />
        )}

        {topTab === 'live-deployment' && (
          /* Legacy LiveDeploymentTab (aliases + curl snippets +
             activity timeline) belonged to the deprecated artifact
             paradigm. While the container deploy pipeline is being
             built, this tab unconditionally shows the empty-state
             scaffolding (deployment details + live inference
             loading + accordions). Wire to live data once the
             container build/deploy backend lands. */
          <LiveDeploymentContainerEmpty />
        )}
        {topTab === 'experiments' && (
          <ExperimentsTab />
        )}
        {/* topTab === 'details' rendered above inside the shared
            overview/details sidebar+main block. */}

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
