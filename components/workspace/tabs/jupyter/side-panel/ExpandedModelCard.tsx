// components/workspace/tabs/jupyter/side-panel/ExpandedModelCard.tsx
//
// ExpandedModelCard — calque of Foundry's expanded model entry in the
// Models sidebar. Shows two tabs:
//
//   • Code snippets  → "Select snippets" picker that generates Python
//                      against our SDK (`from node._ml.model import Model`)
//                      and copies it to the clipboard.
//   • Deployments    → placeholder until the deployments-in-sidebar
//                      surface is wired (mirrors the studio's
//                      LiveDeploymentContainerEmpty).
//
// Collapse button at the bottom returns to the compact row.

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import s from './mlPanel.module.css';
import type { HubBridge } from './hooks/useHubBridge';
import PublishAccordionView from './PublishAccordionView';
import DownloadAccordionView from './DownloadAccordionView';
import DeployAccordionView from './DeployAccordionView';

interface MLModel { id: string; name: string; }
interface Props {
  model: MLModel;
  alias: string;
  /** When true, the Download snippet is greyed-out + non-clickable —
   *  containerised models don't expose pickleable bytes to pull. */
  isContainerized?: boolean;
  /** Forwarded to the Publish accordion so the Run install button + the
   *  Send-to-cell publish button can post into the active notebook
   *  kernel. */
  bridge: HubBridge;
  /** Forwarded to the accordion CodeCards so the "Send to cell" buttons
   *  can open the per-tab picker (CellPickerMenu) instead of dispatching
   *  blindly to the active tab. */
  notebookId: string;
  onCollapse: () => void;
}

type TabId = 'snippets' | 'deployments';

// ─────────────────────────────────────────────────────────────────
// Snippet catalogue — Python templates that consume the real SDK at
// services/jupyterhub/node-sdk/node/_ml/. Generated from the model's
// registry name + the alias the user chose in the publish step.
// ─────────────────────────────────────────────────────────────────

function titleCase(v: string): string {
  return v.length === 0 ? '' : v.charAt(0).toUpperCase() + v.slice(1);
}

interface SnippetDef {
  id: string;
  label: string;
  build: (modelName: string, alias: string) => string;
  /** When set, the picker greys this snippet out for matching model
   *  kinds and skips its click handler. Future-proofed as a list so
   *  more gates can be added without touching the picker. */
  disabledFor?: ReadonlyArray<'container'>;
}

const SNIPPETS: SnippetDef[] = [
  {
    id: 'publish',
    label: 'Publish model version',
    build: (name, alias) => {
      const className = `${titleCase(alias)}Adapter`;
      return [
        'from node._ml.publish import publish',
        `from ${alias}_adapter import ${className}`,
        '',
        '# Wrap your trained model and publish a new version.',
        `adapter = ${className}(some_trained_model)`,
        `version = publish(adapter, "${name}")`,
        'print(f"Published version {version.version}")',
      ].join('\n');
    },
  },
  {
    id: 'download',
    label: 'Download model',
    disabledFor: ['container'],
    build: (name, alias) => [
      'from node._ml.model import Model',
      '',
      '# Resolve the alias and inspect the version metadata.',
      `${alias} = Model.get("${name}", alias="production")`,
      `print(${alias}.version, ${alias}.adapter_class, ${alias}.checksum_sha256)`,
      '',
      '# Artifact bytes live at the storage path on the version row;',
      '# pull them via your project\'s storage helpers when needed.',
      `print("artifact:", ${alias}.artifact_uri if hasattr(${alias}, "artifact_uri") else ${alias})`,
    ].join('\n'),
  },
  {
    id: 'deploy',
    label: 'Deploy for inference',
    build: (name, alias) => [
      'from node._ml.model import Model',
      '',
      '# Call the live serving endpoint via the deployed alias.',
      `${alias} = Model.get("${name}", alias="production")`,
      '',
      '# Replace the dict with your real feature row.',
      `result = ${alias}.predict({"feature": value})`,
      'print(result)',
    ].join('\n'),
  },
];


// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

export default function ExpandedModelCard({
  model, alias, isContainerized, bridge, notebookId, onCollapse,
}: Props) {
  const [tab, setTab] = useState<TabId>('snippets');
  // Expand/collapse animation lives in the parent ModelSlot wrapper
  // (grid-template-rows transition, same as the accordion subsections).
  // onCollapse is called as soon as the user clicks; the wrapper plays
  // the shrink-out animation before unmounting this component.

  // Selected snippet lives here (not in SnippetPicker) so the body
  // can react: 'publish' renders the 3-accordion PublishAccordionView,
  // 'download' / 'deploy' fall back to the simple copy-on-pick
  // behavior. Initial value is null — the body stays empty until the
  // user explicitly picks one of the three options (matches Foundry's
  // mock).
  const [selected, setSelected] = useState<SnippetDef | null>(null);

  return (
    <div className={s.modelCardExpanded}>

      {/* Header — mirrors the collapsed ModelRow */}
      <div className={s.modelCardHeader}>
        <span className={s.modelRowIcon} aria-hidden="true">
          {renderIconByName('learning', 18, '#8B5CF6')}
        </span>
        <div className={s.modelRowText}>
          <span className={s.modelRowName} title={model.name}>{model.name}</span>
          <span className={s.modelRowAs}>as</span>
          <span className={s.modelRowAlias} title={alias}>{alias}</span>
        </div>
        <button
          type="button"
          className={s.modelRowMenu}
          aria-label={`More actions for ${model.name}`}
          title="More actions"
          onClick={(e) => e.stopPropagation()}
        >
          <EllipsisIcon />
        </button>
      </div>

      {/* Tab bar */}
      <div className={s.modelTabs}>
        <button
          type="button"
          className={`${s.modelTab} ${tab === 'snippets' ? s.modelTabActive : ''}`}
          onClick={() => setTab('snippets')}
        >
          Code snippets
        </button>
        <button
          type="button"
          className={`${s.modelTab} ${tab === 'deployments' ? s.modelTabActive : ''}`}
          onClick={() => setTab('deployments')}
        >
          Deployments
        </button>
      </div>

      {/* Tab body */}
      <div className={s.modelTabBody}>
        {tab === 'snippets' ? (
          <>
            <SnippetPicker
              modelName={model.name}
              alias={alias}
              isContainerized={!!isContainerized}
              selected={selected}
              onChange={setSelected}
            />
            {selected?.id === 'publish' && (
              <PublishAccordionView
                modelName={model.name}
                alias={alias}
                bridge={bridge}
                notebookId={notebookId}
              />
            )}
            {selected?.id === 'download' && (
              <DownloadAccordionView
                modelName={model.name}
                alias={alias}
                bridge={bridge}
                notebookId={notebookId}
              />
            )}
            {selected?.id === 'deploy' && (
              <DeployAccordionView
                modelName={model.name}
                alias={alias}
                bridge={bridge}
                notebookId={notebookId}
              />
            )}
          </>
        ) : <DeploymentsEmpty />}
      </div>

      {/* Collapse */}
      <button type="button" className={s.collapseFooter} onClick={onCollapse}>
        Collapse <ChevronUp />
      </button>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// SnippetPicker — single-select dropdown that copies the chosen
// template to the clipboard. When the bridge wiring lands, this will
// also send the snippet to the active notebook cell.
// ─────────────────────────────────────────────────────────────────

function SnippetPicker({
  modelName,
  alias,
  isContainerized,
  selected,
  onChange,
}: {
  modelName: string;
  alias: string;
  isContainerized: boolean;
  /** Controlled: parent owns the current selection so the body can
   *  branch on `selected.id` (e.g. render the Publish accordion). `null`
   *  is the empty-state — picker shows "Select snippets" placeholder. */
  selected: SnippetDef | null;
  onChange: (sn: SnippetDef) => void;
}) {
  const isDisabled = useCallback(
    (sn: SnippetDef): boolean =>
      !!sn.disabledFor?.includes('container') && isContainerized,
    [isContainerized],
  );

  const [menuRect, setMenuRect] = useState<DOMRect | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  const open = menuRect !== null;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t)) return;
      if (menuRef.current?.contains(t)) return;
      setMenuRect(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuRect(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleToggle = () => {
    if (open) {
      setMenuRect(null);
      return;
    }
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setMenuRect(r);
  };

  const handlePick = useCallback((def: SnippetDef) => {
    if (isDisabled(def)) return;
    onChange(def);
    setMenuRect(null);
    // All three snippets now render their own accordion view with
    // explicit Copy buttons — skip the auto-clipboard so the snippet
    // only travels when the user asks.
    if (def.id === 'publish' || def.id === 'download' || def.id === 'deploy') return;
    const snippet = def.build(modelName, alias);
    navigator.clipboard.writeText(snippet)
      .then(() => toast.success(`${def.label} snippet copied`, { duration: 1800 }))
      .catch(() => toast.error('Could not copy snippet'));
  }, [modelName, alias, isDisabled, onChange]);

  return (
    <div className={s.snippetPickerWrap}>
      <button
        ref={btnRef}
        type="button"
        className={s.snippetPickerBtn}
        onClick={handleToggle}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span
          className={selected ? s.snippetPickerValue : s.snippetPickerPlaceholder}
        >
          {selected ? selected.label : 'Select snippets'}
        </span>
        <UpDownIcon />
      </button>

      {open && menuRect && typeof document !== 'undefined' && createPortal(
        <ul
          ref={menuRef}
          className={s.snippetMenuFloating}
          role="listbox"
          style={{
            top: menuRect.bottom + 4,
            left: menuRect.left,
            width: menuRect.width,
          }}
        >
          {SNIPPETS.map((sn) => {
            const disabled = isDisabled(sn);
            return (
              <li key={sn.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={selected?.id === sn.id}
                  aria-disabled={disabled}
                  disabled={disabled}
                  title={disabled ? 'Not available for containerized models' : undefined}
                  className={[
                    s.snippetMenuItem,
                    selected?.id === sn.id ? s.snippetMenuItemActive : '',
                    disabled ? s.snippetMenuItemDisabled : '',
                  ].filter(Boolean).join(' ')}
                  onClick={() => handlePick(sn)}
                >
                  {sn.label}
                </button>
              </li>
            );
          })}
        </ul>,
        document.body,
      )}
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// DeploymentsEmpty — placeholder until the deployments surface ships.
// ─────────────────────────────────────────────────────────────────

function DeploymentsEmpty() {
  return (
    <p className={s.deploymentsEmpty}>
      No deployments yet. Promote a model version to an alias to surface it here.
    </p>
  );
}


// ─────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────

function EllipsisIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="8" r="1.4" />
      <circle cx="8" cy="8" r="1.4" />
      <circle cx="13" cy="8" r="1.4" />
    </svg>
  );
}

function ChevronUp() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 10l4-4 4 4" />
    </svg>
  );
}

function UpDownIcon() {
  return (
    <svg width="10" height="13" viewBox="0 0 12 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6l3-3 3 3M3 10l3 3 3-3" />
    </svg>
  );
}
