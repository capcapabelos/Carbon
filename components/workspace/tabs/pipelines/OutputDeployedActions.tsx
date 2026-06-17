'use client';

// components/workspace/tabs/pipelines/OutputDeployedActions.tsx
// ═══════════════════════════════════════════════════════════════════
// Post-deploy action island for `pipeline_output` artifacts.
//
// Same visual language as `HoverActionIsland` (the menu datasets +
// artifact nodes use for Transform/Split/Join/Output) — compact 36px
// pill of icons by default, expands to 240px on hover to reveal the
// labels, slides in from the artifact's right edge. Reuses the same
// `.srcMenu*` CSS so the canvas reads as one consistent affordance.
//
// Items per kind (visual stubs — wiring lands in subsequent passes):
//   dataset     → Analyze in Jupyter · Train a model
//   object_type → Open in Model Manager · Analyze in Dashboards ·
//                 New link type
// ═══════════════════════════════════════════════════════════════════

import React, { useState } from 'react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import { useWorkspace } from '../../WorkspaceShell';
import { createAnalysisNotebook } from './analyzeInJupyter';
import type { PipelineOutputKind } from './PipelineOutputNode';
import styles from './pipelineCanvas.module.css';

// Per-app icons + colours pulled from `WorkspaceShell.tsx` so the
// menu reads as "this routes to that app" with the same glyph the
// user sees in the workspace shell:
//   Dashboards      → BP `timeline-area-chart` (C.dashboards = #7c3aed)
//   Jupyter         → /logos/jupyter.svg
//   Training Studio → BP `layers` (C.studio = #8B5CF6)
//   Model Manager   → BP `cube` (C.model = #E07B39)
// Per user request: dashboards + model manager rows render in
// neutral slate (icon + label) so they don't compete visually with
// the accent rows. New link type uses gold (matches the canvas
// output family color OUTPUT_COLOR in HoverActionIsland). Train a
// model uses Training Studio purple for icon + label.
const NEUTRAL_SLATE  = '#5c7080'; // BP slate — same neutral most BP icons default to
const LINK_TYPE_GOLD = '#D97706'; // amber-600 — matches HoverActionIsland's OUTPUT_COLOR
const STUDIO_PURPLE  = '#8B5CF6'; // C.studio from WorkspaceShell — Training Studio family

interface MenuItem {
  id: string;
  icon: React.ReactNode;
  label: string;
  color?: string;
  onClick?: () => void;
  /** When true, the menu row renders as in-flight (dimmed + spinner)
   *  and click events are ignored. Used by async actions like
   *  "Analyze in Jupyter" which POST before navigating, so repeated
   *  clicks can't spawn duplicate notebooks. */
  busy?: boolean;
}

interface MenuActions {
  /** Opens the Model Manager focused on the produced object_type.
   *  Threaded as a callback (rather than calling `useWorkspace` inside
   *  `itemsForKind`) so the builder stays pure / testable + the
   *  component owns the navigation contract. */
  onOpenInModelManager?: () => void;
  /** Creates a fresh notebook in the same Files-tab folder as the
   *  produced dataset, then navigates the user into JupyterTab with
   *  it auto-selected. Async — sets `analyzingInJupyter=true` while
   *  the POST is in flight. */
  onAnalyzeInJupyter?: () => void;
  /** Mirrors `onAnalyzeInJupyter`'s in-flight signal so the menu can
   *  dim the row + skip clicks. */
  analyzingInJupyter?: boolean;
}

function itemsForKind(kind: PipelineOutputKind, actions: MenuActions): MenuItem[] {
  if (kind === 'object_type') {
    return [
      {
        id: 'open-model-manager',
        icon: renderIconByName('cube', 14, NEUTRAL_SLATE),
        label: 'Open in Ontology Manager',
        onClick: actions.onOpenInModelManager,
      },
      { id: 'analyze-dashboards', icon: renderIconByName('timeline-area-chart', 14, NEUTRAL_SLATE),  label: 'Analyze in Dashboards' },
      { id: 'new-link-type',      icon: renderIconByName('link',        14, LINK_TYPE_GOLD), label: 'New link type', color: LINK_TYPE_GOLD },
    ];
  }
  // dataset — Jupyter rendered as an <img> so the brand-orange of
  // the logo SVG comes through verbatim (same image the workspace
  // shell uses).
  return [
    {
      id: 'analyze-jupyter',
      // eslint-disable-next-line @next/next/no-img-element
      icon: <img src="/logos/jupyter.svg" alt="" width={14} height={14} style={{ display: 'block' }} />,
      label: actions.analyzingInJupyter ? 'Creating notebook…' : 'Analyze in Jupyter',
      onClick: actions.onAnalyzeInJupyter,
      busy: actions.analyzingInJupyter,
    },
    {
      id: 'train-model',
      icon: renderIconByName('layers', 14, STUDIO_PURPLE),
      label: 'Train a model',
      color: STUDIO_PURPLE,
    },
  ];
}

export default function OutputDeployedActions({
  kind,
  outputName,
  producedObjectTypeId,
  producedDatasetId,
}: {
  kind: PipelineOutputKind;
  /** Display label the deploy stamped on the artifact — used as the
   *  Model Manager view label so the back stack reads naturally
   *  ("Pipelines → ${outputName}") instead of the generic "Model". */
  outputName?: string;
  /** Set after a successful deploy for `kind === 'object_type'`.
   *  Required for "Open in Model Manager" to navigate; if missing
   *  (e.g. island briefly mounted during a re-deploy), the button
   *  no-ops rather than crashing. */
  producedObjectTypeId?: string | null;
  /** Set after a successful deploy for `kind === 'dataset'`. Required
   *  for "Analyze in Jupyter" — the server resolves the notebook's
   *  project + folder from this dataset's `project_files` row so the
   *  notebook lands next to the artifact. Missing → button no-ops. */
  producedDatasetId?: string | null;
}) {
  const { navigateTo } = useWorkspace();
  const [analyzingInJupyter, setAnalyzingInJupyter] = useState(false);

  // Build the deep-link nav callback only for the object_type kind —
  // the dataset items have their own targets that land in later passes.
  // Stable identity via the closure isn't critical here (the island
  // mounts on hover, so the menu rebuilds anyway) so we don't useCallback.
  const onOpenInModelManager = kind === 'object_type' && producedObjectTypeId
    ? () => navigateTo({
        type: 'model',
        label: outputName ?? 'Ontology Manager',
        deepState: { objectTypeId: producedObjectTypeId },
      })
    : undefined;

  // "Analyze in Jupyter" — POST a new notebook with `fromDatasetId`
  // and navigate into JupyterTab with the new notebook auto-selected.
  // The server (app/api/notebooks/route.ts) resolves the notebook's
  // project + folder from the dataset's project_files row, so the
  // client only needs the producedDatasetId. We guard against
  // duplicate spawns via `analyzingInJupyter` — clicking again while
  // in-flight is a no-op.
  const onAnalyzeInJupyter = kind === 'dataset' && producedDatasetId && !analyzingInJupyter
    ? async () => {
        setAnalyzingInJupyter(true);
        try {
          const target = await createAnalysisNotebook(producedDatasetId, outputName ?? 'Untitled notebook');
          if (target) {
            navigateTo({
              type: 'jupyter',
              label: target.label,
              deepState: { notebookId: target.notebookId, defaultTabPath: target.defaultTabPath },
            });
          }
        } finally {
          setAnalyzingInJupyter(false);
        }
      }
    : undefined;

  // Hovering the island itself expands it to show labels — mirrors
  // `HoverActionIsland`'s compact/expanded contract. The parent's
  // hover-island state (in PipelineOutputNode) controls whether
  // we're mounted at all; this local state just toggles the width.
  const [expanded, setExpanded] = useState(false);
  const items = itemsForKind(kind, { onOpenInModelManager, onAnalyzeInJupyter, analyzingInJupyter });

  return (
    <div
      className={`${styles.srcMenu} ${expanded ? styles.srcMenuExpanded : ''}`}
      onMouseEnter={() => setExpanded(true)}
      onMouseLeave={() => setExpanded(false)}
      // Same marker the document-level mousedown listener in
      // PipelineCanvas uses to keep the hover island open while the
      // pointer is inside any island surface.
      data-hover-island
      role="menu"
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={styles.srcMenuItem}
          role="menuitem"
          aria-label={item.label}
          title={expanded ? undefined : item.label}
          disabled={item.busy}
          onClick={(e) => {
            e.stopPropagation();
            if (item.busy) return;
            item.onClick?.();
          }}
          style={item.busy ? { opacity: 0.6, cursor: 'wait' } : undefined}
        >
          <span className={styles.srcMenuIcon}>{item.icon}</span>
          {expanded && (
            <span
              className={styles.srcMenuLabel}
              style={item.color ? { color: item.color } : undefined}
            >
              {item.label}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
