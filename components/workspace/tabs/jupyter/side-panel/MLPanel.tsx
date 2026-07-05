// components/workspace/tabs/jupyter/side-panel/MLPanel.tsx
//
// ML side-panel — Foundry-style Models panel for Node notebooks.
//
//   • Models                — user-published models from the workspace
//                              registry (`GET /api/ml/models`). Add ▾
//                              opens a 2-option menu: Create new model
//                              (opens the centered CreateModelModal) or
//                              Import existing model (opens the project
//                              FileBrowserModal filtered to training_run
//                              / trained_model rows).
//   • Node-provided models  — foundation / embedding catalog. The
//                              Import link opens the NodeProvidedPicker
//                              (model browser with provider chips +
//                              spec sheet on the right).
//   • Sticky footer card    — "Using your Model in a Node Workflow"
//                              with a decorative SVG.
//
// After Save in Create (or Import confirm), the panel swaps its body
// inline for the alias step → publish step. Done returns to the
// default body and the new model appears in the list.

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useUser } from '@clerk/nextjs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import s from './mlPanel.module.css';
import type { RailPanelBodyProps } from './panels';
import { keys } from '@/lib/query/keys';
import AddModelMenu, { type AddMenuChoice } from './AddModelMenu';
import NodeProvidedPicker, { type NodeModel } from './NodeProvidedPicker';
import NodeProvidedModelCard from './NodeProvidedModelCard';
import CreateModelModal from './CreateModelModal';
import AliasSidebar from './AliasSidebar';
import PublishSidebar from './PublishSidebar';
import ExpandedModelCard from './ExpandedModelCard';
import { useHubBridge, type HubBridge } from './hooks/useHubBridge';
import FileBrowserModal, {
  type BrowsedItem,
} from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

// ─────────────────────────────────────────────────────────────────
// View state — the panel swaps its body between the default models
// list and the inline alias / publish steps. Floating modals (Add
// menu, Import picker, Create modal) layer on top of 'default'.
// ─────────────────────────────────────────────────────────────────

type PanelView = 'default' | 'alias' | 'publish';

interface CreatedModel { id: string; name: string; }

interface MLModel {
  id: string;
  name: string;
  /** Set to 'container' for containerized models — gates Download in
   *  the snippet picker since containers don't expose pickleable bytes
   *  to pull. Other hints (sklearn / pytorch / xgboost / custom) flow
   *  through unchanged. */
  frameworkHint?: string | null;
}

/** Coerce a model name into a valid Python identifier — used as the
 *  default value for the alias step. */
function slugForAlias(name: string): string {
  let s = name.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!s) return '';
  if (/^[0-9]/.test(s)) s = '_' + s;
  return s;
}

// localStorage persistence for the imported Node-provided models list.
// Scoped per Clerk user id so two people sharing a browser don't see
// each other's catalog. Versioned so we can ignore stale payloads when
// the NodeModel shape changes — drift surfaces as a clean reset (empty
// list) rather than a runtime crash when the card tries to read a
// missing field.
const IMPORTED_NODE_MODELS_KEY_PREFIX = 'node:ml:imported-node-models';
const IMPORTED_NODE_MODELS_VERSION = 1;

function loadImportedNodeModels(userId: string): NodeModel[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${IMPORTED_NODE_MODELS_KEY_PREFIX}:${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { version?: number; models?: unknown };
    if (parsed?.version !== IMPORTED_NODE_MODELS_VERSION) return [];
    if (!Array.isArray(parsed.models)) return [];
    // Defensive shape check on each entry — required fields only. Extra
    // fields pass through unchanged so we don't drop forward-compatible
    // additions, and the picker writes the full NodeModel object so
    // every required field is present.
    return parsed.models.filter((m): m is NodeModel => (
      m !== null
      && typeof m === 'object'
      && typeof (m as NodeModel).id === 'string'
      && typeof (m as NodeModel).name === 'string'
      && typeof (m as NodeModel).provider === 'string'
    ));
  } catch {
    return [];
  }
}

function saveImportedNodeModels(userId: string, models: NodeModel[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${IMPORTED_NODE_MODELS_KEY_PREFIX}:${userId}`,
      JSON.stringify({ version: IMPORTED_NODE_MODELS_VERSION, models }),
    );
  } catch {
    // localStorage quota / privacy-mode failures — silently degrade.
    // The list still works in-memory; just won't survive a reload.
  }
}

// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

export default function MLPanel({ notebookId }: RailPanelBodyProps) {
  const { user } = useUser();
  const bridge = useHubBridge(notebookId);
  const queryClient = useQueryClient();

  const [modelsOpen, setModelsOpen] = useState(true);
  const [providedOpen, setProvidedOpen] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [importBrowserOpen, setImportBrowserOpen] = useState(false);

  // Wizard state — owned by the panel so alias/publish render in-place.
  const [view, setView] = useState<PanelView>('default');
  const [createdModel, setCreatedModel] = useState<CreatedModel | null>(null);
  const [alias, setAlias] = useState('');
  const [adapterKind, setAdapterKind] = useState<'upload' | 'external'>('upload');

  // Single-expand pattern: only one row open at a time, like Foundry.
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Node-provided models — imported via NodeProvidedPicker, rendered
  // as cards in the section below. Persisted in localStorage scoped
  // per Clerk user id so the list survives reloads. Dedupe by id so
  // re-importing the same model is a no-op.
  //
  // Hydration race: Clerk loads `user` async. We hold mutations until
  // `hydrated` flips true to avoid writing the empty initial state
  // over the real persisted payload during the brief window before
  // user.id resolves.
  const [importedNodeModels, setImportedNodeModels] = useState<NodeModel[]>([]);
  const [expandedNodeId, setExpandedNodeId] = useState<string | null>(null);
  const [hydratedNodeModels, setHydratedNodeModels] = useState(false);
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    if (hydratedNodeModels) return;
    setImportedNodeModels(loadImportedNodeModels(userId));
    setHydratedNodeModels(true);
  }, [userId, hydratedNodeModels]);

  useEffect(() => {
    if (!userId) return;
    if (!hydratedNodeModels) return;
    saveImportedNodeModels(userId, importedNodeModels);
  }, [userId, hydratedNodeModels, importedNodeModels]);

  const handleNodeModelImported = useCallback((m: NodeModel) => {
    setImportedNodeModels((prev) => {
      if (prev.some((p) => p.id === m.id)) return prev;
      return [...prev, m];
    });
    // Card lands collapsed — the expanded body holds executable snippets
    // (Install + Initialize), which is a commitment the operator opts
    // into by clicking Expand. Same pattern as Foundry's screenshot.
    setImportRect(null);
    toast.success(`Imported ${m.name}`, { duration: 1800 });
  }, []);

  const handleNodeModelRemoved = useCallback((modelId: string) => {
    setImportedNodeModels((prev) => prev.filter((m) => m.id !== modelId));
    setExpandedNodeId((cur) => (cur === modelId ? null : cur));
  }, []);

  const addBtnRef = useRef<HTMLButtonElement>(null);
  const importBtnRef = useRef<HTMLButtonElement>(null);
  const [addRect, setAddRect] = useState<DOMRect | null>(null);
  const [importRect, setImportRect] = useState<DOMRect | null>(null);

  // Models list — refetched after a successful create via React Query
  // invalidation (see CreateModelModal handleSave). The query is keyed
  // at `.all` rather than `byWorkspace(ws)` because the server already
  // scopes results to the caller's workspace via RLS; the client
  // doesn't reliably know its own workspaceId from Clerk metadata
  // (see docs/runbooks/m4-deploy.md "publicMetadata.workspaceId"
  // failure mode), so gating the query on it leaves the panel stuck
  // on the empty state.
  // Notebook-origin only: this panel shows models the user created or
  // imported through its own "Add" menu (POST /api/ml/models stamps
  // created_from='notebook'). Models that materialized from Studio /
  // SDK publish stay out — that's what "Import existing model" is for.
  // Distinct query key from Studio's unfiltered list so the two caches
  // don't collide; the keys.ml.models.all prefix still invalidates both.
  const modelsQuery = useQuery({
    queryKey: keys.ml.models.byOrigin('notebook'),
    queryFn: async (): Promise<MLModel[]> => {
      const res = await fetch('/api/ml/models?createdFrom=notebook');
      if (!res.ok) return [];
      const data = await res.json().catch(() => null);
      return Array.isArray(data?.models) ? data.models : [];
    },
    staleTime: 30_000,
  });
  const models = modelsQuery.data ?? [];
  const hasModels = models.length > 0;

  const resetWizard = () => {
    setView('default');
    setCreatedModel(null);
    setAlias('');
    setAdapterKind('upload');
  };

  const handleModelCreated = (model: CreatedModel) => {
    setCreatedModel(model);
    setAlias(slugForAlias(model.name));
    setAdapterKind('upload');
    setView('alias');
    setCreateOpen(false);
  };

  // Import flow: pick a project file (training_run / trained_model),
  // promote it to a registry entry via POST /api/ml/models, then route
  // into the same alias step that the Create flow uses. After the
  // user assigns an alias, the model lands in the panel's list
  // alongside notebook-published ones (the React Query invalidation
  // refetches `keys.ml.models.all`).
  const handleImportConfirm = useCallback(async (items: BrowsedItem[]) => {
    const picked = items[0];
    setImportBrowserOpen(false);
    if (!picked) return;

    try {
      const res = await fetch('/api/ml/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: picked.name,
          description: `Imported from project "${picked.projectName}"`,
        }),
      });
      if (res.status === 409) {
        toast.error(`A model named "${picked.name}" already exists`);
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        toast.error(body?.error ?? `Import failed (${res.status})`);
        return;
      }
      const { model } = await res.json() as { model: CreatedModel };
      queryClient.invalidateQueries({ queryKey: keys.ml.models.all });
      toast.success(`Imported "${model.name}"`, { duration: 2000 });
      handleModelCreated(model);
    } catch (e: any) {
      toast.error(e?.message ?? 'Network error');
    }
  }, [queryClient]);

  // ── Inline sidebar branches ───────────────────────────────────
  if (view === 'alias' && createdModel) {
    return (
      <AliasSidebar
        alias={alias}
        setAlias={setAlias}
        kind={adapterKind}
        setKind={setAdapterKind}
        bridge={bridge}
        notebookId={notebookId}
        onBack={resetWizard}
        onCreate={() => setView('publish')}
      />
    );
  }

  if (view === 'publish' && createdModel) {
    return (
      <PublishSidebar
        modelName={createdModel.name}
        alias={alias}
        kind={adapterKind}
        bridge={bridge}
        onBack={() => setView('alias')}
        onDone={resetWizard}
      />
    );
  }

  const openAddMenu = () => {
    const r = addBtnRef.current?.getBoundingClientRect();
    if (r) setAddRect(r);
  };
  const openImportPicker = () => {
    const r = importBtnRef.current?.getBoundingClientRect();
    if (r) setImportRect(r);
  };

  const handleAddChoice = (choice: AddMenuChoice) => {
    if (choice === 'create') setCreateOpen(true);
    else if (choice === 'import') setImportBrowserOpen(true);
  };

  return (
    <div className={s.root}>

      {/* ── Panel header ── */}
      <div className={s.header}>
        <span className={s.headerTitle}>Models</span>
        <div className={s.headerActions}>
          <button type="button" className={s.experimentsLink}>
            <ExperimentsIcon />
            Show experiments
          </button>
          <button type="button" className={s.helpBtn} aria-label="Help">
            <HelpIcon />
          </button>
        </div>
      </div>

      {/* ── Body ── */}
      <div className={s.body}>

        {/* Models section */}
        <section className={s.section}>
          <div className={s.sectionHeader}>
            <span className={s.sectionTitle}>
              Models
              {hasModels && <span className={s.countChip}>{models.length}</span>}
            </span>
            <div className={s.sectionActions}>
              <button
                ref={addBtnRef}
                type="button"
                className={s.addDropdown}
                onClick={openAddMenu}
                aria-haspopup="menu"
                aria-expanded={addRect !== null}
              >
                Add <ChevronDown />
              </button>
              <button
                type="button"
                className={`${s.collapseBtn} ${modelsOpen ? '' : s.collapseBtnRotated}`}
                aria-label={modelsOpen ? 'Collapse' : 'Expand'}
                onClick={() => setModelsOpen((v) => !v)}
              >
                <ChevronDown />
              </button>
            </div>
          </div>

          {modelsOpen && (
            modelsQuery.isLoading ? (
              <div className={s.modelListStatus}>Loading models…</div>
            ) : hasModels ? (
              <div className={s.modelList}>
                {models.map((m) => (
                  <ModelSlot
                    key={m.id}
                    model={m}
                    expanded={expandedId === m.id}
                    isContainerized={m.frameworkHint === 'container'}
                    bridge={bridge}
                    notebookId={notebookId}
                    onExpand={() => setExpandedId(m.id)}
                    onCollapse={() => setExpandedId(null)}
                  />
                ))}
              </div>
            ) : (
              <div className={s.empty}>
                <span className={s.emptyIcon} aria-hidden="true">
                  {renderIconByName('learning', 44, '#8B5CF6')}
                </span>
                <p className={s.emptyDesc}>
                  Models published from your workspace can be immediately used in
                  downstream applications. See the{' '}
                  <button type="button" className={s.emptyDescLink}>documentation</button>
                  {' '}for details.
                </p>
                <button
                  type="button"
                  className={s.emptyCta}
                  onClick={() => setCreateOpen(true)}
                >
                  <PlusIcon /> Add model
                </button>
              </div>
            )
          )}
        </section>

        {/* Node-provided models section */}
        <section className={s.section}>
          <div className={s.sectionHeader}>
            <span className={s.sectionTitle}>
              Node-provided models
              {importedNodeModels.length > 0 && (
                <span className={s.countChip}>{importedNodeModels.length}</span>
              )}
            </span>
            <div className={s.sectionActions}>
              <button
                ref={importBtnRef}
                type="button"
                className={s.importLink}
                onClick={openImportPicker}
                aria-haspopup="dialog"
                aria-expanded={importRect !== null}
              >
                <DownloadIcon /> Import
              </button>
              <button
                type="button"
                className={`${s.collapseBtn} ${providedOpen ? '' : s.collapseBtnRotated}`}
                aria-label={providedOpen ? 'Collapse' : 'Expand'}
                onClick={() => setProvidedOpen((v) => !v)}
              >
                <ChevronDown />
              </button>
            </div>
          </div>

          {providedOpen && (
            importedNodeModels.length > 0 ? (
              <div className={s.modelList}>
                {importedNodeModels.map((m) => (
                  <NodeProvidedModelCard
                    key={m.id}
                    model={m}
                    expanded={expandedNodeId === m.id}
                    bridge={bridge}
                    notebookId={notebookId}
                    onToggle={() =>
                      setExpandedNodeId((cur) => (cur === m.id ? null : m.id))
                    }
                    onRemove={() => handleNodeModelRemoved(m.id)}
                  />
                ))}
              </div>
            ) : (
              <div className={s.empty}>
                <span className={s.emptyIcon} aria-hidden="true">
                  {renderIconByName('learning', 44, '#8B5CF6')}
                </span>
                <p className={s.emptyDesc}>
                  Node provides a set of language and embedding models out-of-the-box.
                  See the{' '}
                  <button type="button" className={s.emptyDescLink}>documentation</button>
                  {' '}for details.
                </p>
                <button
                  type="button"
                  className={s.emptyCta}
                  onClick={openImportPicker}
                >
                  <PlusIcon /> Import a Node-provided model
                </button>
              </div>
            )
          )}
        </section>

      </div>

      {/* ── Sticky footer card ── */}
      <div className={s.footer}>
        <div className={s.footerLeft}>
          <span className={s.footerTitle}>Using your Model in a Node Workflow</span>
          <button type="button" className={s.footerCta}>
            Show me how <ArrowUpRightIcon />
          </button>
        </div>
        <WorkflowIllustration className={s.footerIllo} />
      </div>

      {addRect && (
        <AddModelMenu
          anchorRect={addRect}
          onSelect={handleAddChoice}
          onClose={() => setAddRect(null)}
        />
      )}

      {importRect && (
        <NodeProvidedPicker
          anchorRect={importRect}
          onConfirm={handleNodeModelImported}
          onClose={() => setImportRect(null)}
        />
      )}

      {createOpen && (
        <CreateModelModal
          userId={user?.id ?? ''}
          onCreated={handleModelCreated}
          onClose={() => setCreateOpen(false)}
        />
      )}

      {importBrowserOpen && (
        <FileBrowserModal
          userId={user?.id ?? ''}
          mode="single"
          title="Import existing model"
          confirmLabel="Import"
          selectableTypes={['training_run', 'trained_model']}
          onConfirm={handleImportConfirm}
          onClose={() => setImportBrowserOpen(false)}
        />
      )}

    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// ModelSlot — one entry in the Models list. Hosts both the compact
// ModelRow and the (lazily-mounted) ExpandedModelCard, switching
// between them via the same grid-template-rows transition used by
// the accordion subsections so the visual feels coherent end-to-end.
//
// Two-phase mount/unmount for the card so the shrink-out animation
// gets a frame to play before React strips the DOM:
//   • expand: mount card → next frame flip wrapper to 1fr (height
//     animates 0 → auto)
//   • collapse: flip wrapper to 0fr (height animates auto → 0) →
//     after the 220ms transition completes, unmount card
// ─────────────────────────────────────────────────────────────────

const CARD_TRANSITION_MS = 220;

function ModelSlot({
  model, expanded, isContainerized, bridge, notebookId, onExpand, onCollapse,
}: {
  model: MLModel;
  expanded: boolean;
  isContainerized: boolean;
  bridge: HubBridge;
  notebookId: string;
  onExpand: () => void;
  onCollapse: () => void;
}) {
  const [cardMounted, setCardMounted] = useState(expanded);
  const [cardOpen, setCardOpen] = useState(expanded);

  useEffect(() => {
    if (expanded) {
      setCardMounted(true);
      // Wait a frame so the wrapper paints at 0fr before flipping to
      // 1fr — otherwise the browser collapses the transition and the
      // card snaps in.
      const raf = requestAnimationFrame(() => setCardOpen(true));
      return () => cancelAnimationFrame(raf);
    }
    setCardOpen(false);
    const timer = window.setTimeout(() => setCardMounted(false), CARD_TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [expanded]);

  return (
    <>
      {!cardMounted && <ModelRow model={model} onExpand={onExpand} />}
      <div
        className={`${s.cardWrap} ${cardOpen ? s.cardWrapOpen : ''}`}
        aria-hidden={!cardOpen}
      >
        <div className={s.cardWrapInner}>
          {cardMounted && (
            <ExpandedModelCard
              model={model}
              alias={slugForAlias(model.name)}
              isContainerized={isContainerized}
              bridge={bridge}
              notebookId={notebookId}
              onCollapse={onCollapse}
            />
          )}
        </div>
      </div>
    </>
  );
}


// ─────────────────────────────────────────────────────────────────
// ModelRow — one entry in the Models list. Shows mountain glyph +
// name + " as " + alias chip + overflow menu. The alias is derived
// from the model name for now (no per-model alias persisted yet).
// ─────────────────────────────────────────────────────────────────

function ModelRow({ model, onExpand }: { model: MLModel; onExpand: () => void }) {
  const alias = slugForAlias(model.name);
  // Wrapper is a <div> (not <button>) so the inner ellipsis menu can
  // be its own real <button> — nesting <button> in <button> is invalid
  // HTML. The hover / focus-visible visuals on .modelRow stay coherent
  // because the wrapper uses :focus-within and the expander button
  // covers the whole row except the menu strip.
  return (
    <div className={s.modelRow}>
      <button
        type="button"
        className={s.modelRowExpander}
        onClick={onExpand}
        aria-expanded={false}
        aria-label={`Expand ${model.name}`}
      >
        <span className={s.modelRowIcon} aria-hidden="true">
          {renderIconByName('learning', 18, '#8B5CF6')}
        </span>
        <div className={s.modelRowText}>
          <span className={s.modelRowName} title={model.name}>{model.name}</span>
          <span className={s.modelRowAs}>as</span>
          <span className={s.modelRowAlias} title={alias}>{alias}</span>
        </div>
      </button>
      <button
        type="button"
        className={s.modelRowMenu}
        aria-label={`More actions for ${model.name}`}
        title="More actions"
        onClick={() => { /* menu wiring next pass */ }}
      >
        <EllipsisIcon />
      </button>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────

function ExperimentsIcon() {
  // Twin-peak silhouette — front peak partially overlapping the back
  // one, with a soft ground line. Matches Foundry's experiments glyph
  // without the visual noise of the previous freehand path.
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" className={s.experimentsIcon} aria-hidden="true">
      <path d="M9 4l4 8H5l4-8z" opacity="0.85" />
      <path d="M5 7l3.5 5h-7l3.5-5z" />
    </svg>
  );
}

function HelpIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <circle cx="8" cy="8" r="6.5" />
      <path d="M6.3 6.3a1.7 1.7 0 1 1 2.3 2c-.7.5-.6 1.3-.6 1.7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="8" cy="12" r="0.6" fill="currentColor" />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.5v8M4.5 7l3.5 3.5L11.5 7M3 13h10" />
    </svg>
  );
}

function ArrowUpRightIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 11L11 5M6 5h5v5" />
    </svg>
  );
}

function EllipsisIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="8" r="1.4" />
      <circle cx="8" cy="8" r="1.4" />
      <circle cx="13" cy="8" r="1.4" />
    </svg>
  );
}

function WorkflowIllustration({ className }: { className?: string }) {
  // Decorative cluster of nodes + connectors — evokes a model
  // participating in a downstream workflow. Pure ornament, no
  // semantic meaning.
  return (
    <svg width="92" height="68" viewBox="0 0 100 72" fill="none" className={className} aria-hidden="true">
      {/* connectors */}
      <path d="M22 36 L50 18 M22 36 L50 36 M22 36 L50 54 M62 18 L86 28 M62 36 L86 36 M62 54 L86 44"
            stroke="#a7b6c2" strokeWidth="1" />
      {/* left model cube */}
      <rect x="10" y="28" width="16" height="16" rx="2"
            fill="#ede7ff" stroke="#8B5CF6" strokeWidth="1.2" />
      <path d="M14 36 L18 32 L22 36 L18 40 Z" fill="#8B5CF6" opacity="0.7" />
      {/* right targets */}
      <rect x="50" y="10" width="14" height="14" rx="2" fill="#fff7e6" stroke="#E07B39" strokeWidth="1" />
      <rect x="50" y="28" width="14" height="14" rx="2" fill="#e6f4ec" stroke="#1c8f5a" strokeWidth="1" />
      <rect x="50" y="46" width="14" height="14" rx="2" fill="#e6f0ff" stroke="#2d72d2" strokeWidth="1" />
      <circle cx="90" cy="28" r="5" fill="#fff" stroke="#a7b6c2" />
      <circle cx="90" cy="42" r="5" fill="#fff" stroke="#a7b6c2" />
    </svg>
  );
}
