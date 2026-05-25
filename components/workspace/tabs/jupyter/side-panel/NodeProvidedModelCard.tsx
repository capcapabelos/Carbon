// components/workspace/tabs/jupyter/side-panel/NodeProvidedModelCard.tsx
//
// NodeProvidedModelCard — Foundry-style card for an imported Node-
// provided model. Renders in MLPanel after the user picks from
// NodeProvidedPicker. Two visual states:
//
//   Collapsed (default after import):
//     ┌──────────────────────────────────────────────┐
//     │  🏷 Model name                       ⋯       │
//     │      One-liner description (3-line clamp)   │
//     │      [Vision] [Text Completion]              │
//     │              Expand ▾                        │
//     └──────────────────────────────────────────────┘
//
//   Expanded:
//     ...same head + description + tags...
//     Using Node-provided models requires the `node-sdk`
//     library to be installed.
//     ┌──────────────────────────────────────────────┐
//     │ Install node-sdk            ▶ 📋             │
//     │ pip install --upgrade "node-sdk>=0.8.0"      │
//     └──────────────────────────────────────────────┘
//     ┌──────────────────────────────────────────────┐
//     │ Initialize <model>          ▶ 📋             │
//     │ from node.completions import …               │
//     │ from node.models import …                    │
//     │ model = GenericCompletionLanguageModel.get(…)│
//     │ ...                                          │
//     └──────────────────────────────────────────────┘
//             Collapse ▲
//
// The Run button on Install opens a terminal tab; on Initialize it
// pops the CellPickerMenu so the operator chooses which notebook to
// land the snippet in (same pattern as the accordion CodeCards).

'use client';

import React, { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import s from './mlPanel.module.css';
import {
  ProviderIcon,
  type NodeModel,
} from './NodeProvidedPicker';
import CellPickerMenu from './CellPickerMenu';
import type { HubBridge } from './hooks/useHubBridge';

interface Props {
  model: NodeModel;
  expanded: boolean;
  bridge: HubBridge;
  notebookId: string;
  onToggle: () => void;
  /** Fires when the operator chooses Remove from the ⋯ menu. */
  onRemove: () => void;
}

// SDK package + version pinned across all node-provided cards. Bump
// here when the foundation-model surface ships a real lib (today the
// snippets are aspirational — the ml-runner is on the registry side,
// not the LLM side). Matches the SDK version currently published to
// /workspace/.node-sdk-source.
const SDK_PACKAGE = 'node-sdk';
const SDK_VERSION = '0.8.0';
const INSTALL_SNIPPET = `pip install --upgrade "${SDK_PACKAGE}>=${SDK_VERSION}"`;


// ─────────────────────────────────────────────────────────────────
// Snippet builders
// ─────────────────────────────────────────────────────────────────


/** Foundry-style SDK identifier for a model. Mirrors their
 *  "AnthropicClaude_4_7_Opus" shape: provider PascalCase + model name
 *  with separators replaced by underscores. Used in the Initialize
 *  snippet's `.get("<id>")` call. Deterministic — same model name
 *  always produces the same id, so notebooks regenerate consistently. */
function modelSdkId(m: NodeModel): string {
  const provider = m.providerLabel.replace(/\s+/g, '');
  const name = m.name
    .replace(/\s*\([^)]*\)/g, '')   // strip parenthetical (e.g. "(Preview)")
    .trim()
    .replace(/[\s.\-]/g, '_');
  return `${provider}${name}`;
}


function buildInitializeSnippet(m: NodeModel): string {
  const id = modelSdkId(m);
  return [
    'from node.completions import GenericCompletionRequest',
    'from node.models import GenericCompletionLanguageModel',
    '',
    `model = GenericCompletionLanguageModel.get("${id}")`,
    'response = model.create_completion(GenericCompletionRequest(prompt="why is the sky blue?"))',
  ].join('\n');
}


// ─────────────────────────────────────────────────────────────────
// Tag derivation
// ─────────────────────────────────────────────────────────────────


function derivedTags(model: NodeModel): string[] {
  const base = model.capabilities
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  // Foundation LLMs get a 'Text Completion' category. Future model
  // kinds (embedding, image) would override this; today everything in
  // the catalogue is a generative LLM.
  return [...base, 'Text Completion'];
}


// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────


export default function NodeProvidedModelCard({
  model, expanded, bridge, notebookId, onToggle, onRemove,
}: Props) {
  const tags = derivedTags(model);
  const initSnippet = buildInitializeSnippet(model);

  const handleRunInstall = useCallback(() => {
    bridge.openTerminalWithCommand(INSTALL_SNIPPET);
    toast.success('Opening terminal — install will run there', { duration: 2400 });
  }, [bridge]);

  const handleCopy = useCallback((text: string, label: string) => {
    navigator.clipboard.writeText(text)
      .then(() => toast.success(`${label} copied`, { duration: 1600 }))
      .catch(() => toast.error('Could not copy'));
  }, []);

  return (
    <div className={`${s.npCard} ${expanded ? s.npCardExpanded : ''}`}>
      <div className={s.npCardHead}>
        <ProviderIcon provider={model.provider} size={18} />
        <button
          type="button"
          className={s.npCardTitle}
          onClick={onToggle}
          aria-expanded={expanded}
        >
          {model.name}
        </button>
        <CardOverflowMenu onRemove={onRemove} modelName={model.name} />
      </div>

      <p className={s.npCardDesc}>{model.description}</p>

      <div className={s.npCardTags}>
        {tags.map((t) => (
          <span key={t} className={s.npCardTag}>{t}</span>
        ))}
      </div>

      {expanded && (
        <div className={s.npCardDetail}>
          <p className={s.npCardSnippetIntro}>
            Using Node-provided models requires the{' '}
            <code className={s.npCardInlineCode}>{SDK_PACKAGE}</code>{' '}
            library to be installed.
          </p>

          <SnippetCard
            title={`Install ${SDK_PACKAGE}`}
            code={INSTALL_SNIPPET}
            syntax="bash"
            runLabel="Run in terminal"
            runMode="terminal"
            bridgeReady={bridge.ready}
            onRunTerminal={handleRunInstall}
            onCopy={() => handleCopy(INSTALL_SNIPPET, 'Install command')}
          />

          <SnippetCard
            title={`Initialize ${model.name}`}
            code={initSnippet}
            syntax="python"
            runLabel="Send to cell"
            runMode="cell"
            bridgeReady={bridge.ready}
            cellNotebookId={notebookId}
            onCopy={() => handleCopy(initSnippet, 'Initialize snippet')}
          />
        </div>
      )}

      <button
        type="button"
        className={s.npCardExpand}
        onClick={onToggle}
        aria-expanded={expanded}
      >
        {expanded ? 'Collapse' : 'Expand'}
        <span className={`${s.npCardExpandChev} ${expanded ? s.npCardExpandChevOpen : ''}`}>
          <ChevronDown />
        </span>
      </button>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// SnippetCard — inline mini-card for Install + Initialize blocks
// ─────────────────────────────────────────────────────────────────


interface SnippetCardProps {
  title: string;
  code: string;
  syntax: 'bash' | 'python';
  runLabel: string;
  /** 'terminal' fires onRunTerminal directly; 'cell' opens the
   *  CellPickerMenu so the operator picks which notebook receives the
   *  snippet. Same pattern as the accordion CodeCards. */
  runMode: 'terminal' | 'cell';
  bridgeReady: boolean;
  onCopy: () => void;
  onRunTerminal?: () => void;
  cellNotebookId?: string;
}

function SnippetCard({
  title, code, syntax, runLabel, runMode, bridgeReady,
  onCopy, onRunTerminal, cellNotebookId,
}: SnippetCardProps) {
  const runBtnRef = useRef<HTMLButtonElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const handleRunClick = () => {
    if (runMode === 'cell') setPickerOpen((v) => !v);
    else if (onRunTerminal) onRunTerminal();
  };

  return (
    <div className={s.npSnippetCard}>
      <div className={s.npSnippetHeader}>
        <span className={s.npSnippetTitle}>{title}</span>
        <div className={s.npSnippetActions}>
          <button
            ref={runBtnRef}
            type="button"
            className={s.npSnippetIconBtn}
            onClick={handleRunClick}
            title={bridgeReady ? runLabel : 'Start your kernel first'}
            aria-label={runLabel}
            aria-haspopup={runMode === 'cell' ? 'menu' : undefined}
            aria-expanded={runMode === 'cell' ? pickerOpen : undefined}
          >
            {runMode === 'cell' ? <InsertCellIcon /> : <PlayIcon />}
          </button>
          <button
            type="button"
            className={s.npSnippetIconBtn}
            onClick={onCopy}
            title="Copy"
            aria-label="Copy code"
          >
            <ClipboardIcon />
          </button>
        </div>
      </div>
      <pre className={s.npSnippetCode}>
        {syntax === 'python' ? <PythonHighlight code={code} /> : code}
      </pre>
      {runMode === 'cell' && pickerOpen && cellNotebookId && (
        <CellPickerMenu
          notebookId={cellNotebookId}
          anchorRef={runBtnRef}
          code={code}
          onSent={(tab) => toast.success(`Sent to ${tab.name}`, { duration: 1600 })}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// Python syntax highlighter (very small — keywords + strings + comments)
// Mirrors the one used in PublishAccordionView. Inlined to avoid a
// shared util that ties the two surfaces together prematurely.
// ─────────────────────────────────────────────────────────────────


function PythonHighlight({ code }: { code: string }) {
  const KEYWORDS = new Set([
    'from', 'import', 'as', 'def', 'class', 'return', 'if', 'elif',
    'else', 'for', 'while', 'in', 'is', 'not', 'and', 'or', 'pass',
    'print', 'True', 'False', 'None',
  ]);

  const lines = code.split('\n');
  return (
    <>
      {lines.map((line, li) => {
        if (line.trim().startsWith('#')) {
          return (
            <span key={li} className={s.cmPyCmt}>
              {line}
              {li < lines.length - 1 ? '\n' : ''}
            </span>
          );
        }
        const tokens = line.split(/("[^"]*"|\b\w+\b|[^\w"])/g).filter(Boolean);
        return (
          <span key={li}>
            {tokens.map((tok, ti) => {
              if (/^"[^"]*"$/.test(tok)) return <span key={ti} className={s.cmPyStr}>{tok}</span>;
              if (KEYWORDS.has(tok)) return <span key={ti} className={s.cmPyKw}>{tok}</span>;
              return tok;
            })}
            {li < lines.length - 1 ? '\n' : ''}
          </span>
        );
      })}
    </>
  );
}


// ─────────────────────────────────────────────────────────────────
// Overflow menu (⋯)
// ─────────────────────────────────────────────────────────────────


function CardOverflowMenu({ onRemove, modelName }: { onRemove: () => void; modelName: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={s.npCardMenuWrap} ref={ref}>
      <button
        type="button"
        className={s.npCardMenuBtn}
        onClick={() => setOpen((v) => !v)}
        aria-label={`More actions for ${modelName}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <DotsIcon />
      </button>
      {open && (
        <div className={s.npCardMenu} role="menu">
          <button
            type="button"
            role="menuitem"
            className={s.npCardMenuItem}
            onClick={() => { setOpen(false); onRemove(); }}
          >
            Remove from list
          </button>
        </div>
      )}
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// Icons
// ─────────────────────────────────────────────────────────────────


function ChevronDown() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function DotsIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="8" r="1.4" />
      <circle cx="8" cy="8" r="1.4" />
      <circle cx="13" cy="8" r="1.4" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M5 3v10l8-5z" />
    </svg>
  );
}

function ClipboardIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="3" width="8" height="11" rx="1" />
      <path d="M6 3V2.5a.5.5 0 0 1 .5-.5h3a.5.5 0 0 1 .5.5V3" />
    </svg>
  );
}

function InsertCellIcon() {
  // "Document with a + on it" — matches Foundry's screenshot icon for
  // the "send to notebook cell" action (visually distinct from the play
  // triangle used for terminal/bash execution).
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="2" width="10" height="12" rx="1" />
      <path d="M8 6v4M6 8h4" />
    </svg>
  );
}
