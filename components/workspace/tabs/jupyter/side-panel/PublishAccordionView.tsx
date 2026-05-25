// components/workspace/tabs/jupyter/side-panel/PublishAccordionView.tsx
//
// PublishAccordionView — calques Foundry's "Publish model version"
// expanded panel inside the Code snippets tab of an expanded model
// row. Three independent accordions:
//
//   1. Install               — bash one-liner to install node-sdk in
//                              the kernel. Run button sends the command
//                              to the active cell + flips a "done" check.
//   2. Develop your adapter  — guidance text + clickable file chip that
//                              opens <alias>_adapter.py in JupyterLab.
//   3. Publish to Node       — the canonical Python snippet that wraps
//                              the trained model + calls publish().
//
// Open by default: only the first accordion. Multi-expand allowed so a
// user can see install + publish side by side while developing.

'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { openFileInLab } from '@/lib/jupyter/lab-bridge';
import s from './mlPanel.module.css';
import type { HubBridge } from './hooks/useHubBridge';
import CellPickerMenu from './CellPickerMenu';

interface Props {
  modelName: string;
  alias: string;
  bridge: HubBridge;
  notebookId: string;
}

const PACKAGE_NAME = 'node-sdk';
// Install from the local source the Hub publishes to /workspace on
// every boot (see services/jupyterhub/jupyterhub_config.py:65-72).
// This avoids depending on PyPI for the (private) node-sdk and works
// in every per-notebook env the env-builder spawns.
const INSTALL_SNIPPET = `pip install --upgrade file:///workspace/.node-sdk-source`;

function titleCase(v: string): string {
  return v.length === 0 ? '' : v.charAt(0).toUpperCase() + v.slice(1);
}

function buildPublishSnippet(alias: string, modelName: string): string {
  const className = `${titleCase(alias)}Adapter`;
  return [
    '# Load the autoreload extension and automatically reload modules.',
    '%load_ext autoreload',
    '%autoreload 2',
    'from node._ml.publish import publish',
    `from ${alias}_adapter import ${className}  # Update if you renamed it.`,
    '',
    '# Wrap the trained model in a Node adapter.',
    `${alias}_adapter = ${className}(some_trained_model)`,
    '',
    '# Publish a new version of the model to the workspace registry.',
    `version = publish(${alias}_adapter, "${modelName}")`,
    'print(f"Published version {version.version}")',
  ].join('\n');
}

type AccordionId = 'install' | 'adapter' | 'publish';

export default function PublishAccordionView({ modelName, alias, bridge, notebookId }: Props) {
  const fileName = `${alias}_adapter.py`;
  const publishSnippet = useMemo(
    () => buildPublishSnippet(alias, modelName),
    [alias, modelName],
  );

  // Single-expand: at most one section open at a time. Clicking the
  // currently-open section closes it (all three collapsed allowed).
  const [openId, setOpenId] = useState<AccordionId | null>('install');
  const [installDone, setInstallDone] = useState(false);

  const toggle = useCallback((id: AccordionId) => {
    setOpenId((cur) => (cur === id ? null : id));
  }, []);

  const copy = useCallback((text: string, label: string) => {
    navigator.clipboard.writeText(text)
      .then(() => toast.success(`${label} copied`, { duration: 1800 }))
      .catch(() => toast.error('Could not copy'));
  }, []);

  const sendToActiveCell = useCallback(async (snippet: string, label: string) => {
    try {
      await bridge.sendSnippetToActiveCell(snippet);
      toast.success(`${label} sent to active cell`, { duration: 1800 });
    } catch (e: any) {
      toast.error(e?.message ?? 'No open notebook tab');
    }
  }, [bridge]);

  // Install belongs in a terminal, not a notebook cell. `pip install`
  // works either way but env-setup is conventionally terminal-side and
  // its multi-line output is easier to read there. Fire-and-forget;
  // the user sees a fresh terminal tab pop in JupyterLab.
  const handleRunInstall = useCallback(() => {
    bridge.openTerminalWithCommand(INSTALL_SNIPPET);
    toast.success('Opening terminal — install will run there', { duration: 2400 });
    setInstallDone(true);
  }, [bridge]);

  const handleOpenAdapterFile = useCallback(() => {
    openFileInLab({ path: fileName });
    toast.info(`Opening ${fileName}…`, { duration: 1500 });
  }, [fileName]);

  return (
    <div className={s.pubAccordion}>

      {/* ── 1. Install ── */}
      <AccordionItem
        title={
          <>
            Install <span className={s.pubAccChip}>{PACKAGE_NAME}</span>
          </>
        }
        completed={installDone}
        open={openId === 'install'}
        onToggle={() => toggle('install')}
      >
        <p className={s.pubAccText}>
          Run the following command in a terminal to install the{' '}
          <code className={s.pubAccInlineCode}>{PACKAGE_NAME}</code> SDK
          from the workspace-published source. Pre-installed in the default
          environment — re-run only after creating a custom env.
        </p>
        <CodeCard
          title={`Install ${PACKAGE_NAME}`}
          code={INSTALL_SNIPPET}
          runLabel="Run in terminal"
          onRunTerminal={handleRunInstall}
          onCopy={() => copy(INSTALL_SNIPPET, 'Install command')}
          bridgeReady={bridge.ready}
        />
      </AccordionItem>

      {/* ── 2. Develop your model adapter ── */}
      <AccordionItem
        title="Develop your model adapter"
        open={openId === 'adapter'}
        onToggle={() => toggle('adapter')}
      >
        <p className={s.pubAccText}>
          For models created from this sidebar, a Python file was generated
          named after the alias. Open{' '}
          <button
            type="button"
            className={s.pubAccFileChip}
            onClick={handleOpenAdapterFile}
            title="Open in JupyterLab"
          >
            {fileName}
          </button>
          {' '}to develop your adapter.
        </p>
        <p className={s.pubAccText}>
          If this model was imported into the workspace, no adapter file was
          generated. To publish, create a Python file in the Jupyter
          workspace and develop your adapter there.
        </p>
        <p className={s.pubAccText}>
          See the{' '}
          <a
            href="#"
            className={s.pubAccLink}
            onClick={(e) => e.preventDefault()}
          >
            documentation
          </a>
          {' '}to learn more about developing model adapters.
        </p>
      </AccordionItem>

      {/* ── 3. Publish to Node ── */}
      <AccordionItem
        title="Publish to Node"
        open={openId === 'publish'}
        onToggle={() => toggle('publish')}
      >
        <p className={s.pubAccText}>
          Publish a model version to save your model to Node, exposing it
          for use in downstream applications.
        </p>
        <CodeCard
          title={`Publish ${modelName}`}
          code={publishSnippet}
          runLabel="Send to cell"
          cellNotebookId={notebookId}
          onCopy={() => copy(publishSnippet, 'Publish snippet')}
          syntax="python"
          bridgeReady={bridge.ready}
        />
      </AccordionItem>

    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────────────────────────

interface AccordionItemProps {
  title: React.ReactNode;
  completed?: boolean;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

function AccordionItem({
  title, completed, open, onToggle, children,
}: AccordionItemProps) {
  return (
    <div className={`${s.pubAccItem} ${open ? s.pubAccItemOpen : ''}`}>
      <button
        type="button"
        className={s.pubAccHeader}
        onClick={onToggle}
        aria-expanded={open}
      >
        <span className={s.pubAccTitle}>{title}</span>
        <span className={s.pubAccHeaderRight}>
          {completed && <CheckBadge />}
          <span className={`${s.pubAccChevron} ${open ? s.pubAccChevronOpen : ''}`}>
            <ChevronDown />
          </span>
        </span>
      </button>
      {/* The body is always rendered in the DOM — the wrapping
          `.pubAccCollapse` is a CSS Grid container that animates its
          row template from 0fr → 1fr to give us a smooth height
          transition. Inner overflow:hidden clips the body content
          while the row collapses. */}
      <div
        className={`${s.pubAccCollapse} ${open ? s.pubAccCollapseOpen : ''}`}
        aria-hidden={!open}
      >
        <div className={s.pubAccCollapseInner}>
          <div className={s.pubAccBody}>{children}</div>
        </div>
      </div>
    </div>
  );
}

interface CodeCardProps {
  title: string;
  code: string;
  runLabel: string;
  onCopy: () => void;
  syntax?: 'bash' | 'python';
  bridgeReady: boolean;
  /** Run-mode dispatch. EITHER:
   *    - cellNotebookId is set  → Run button opens CellPickerMenu;
   *                               the menu picks a tab and dual-path
   *                               sends the snippet (postMessage +
   *                               file write fallback).
   *    - onRunTerminal is set   → Run button fires the callback (used
   *                               by Install which goes to a fresh
   *                               JupyterLab terminal tab).
   *  Pass exactly one. */
  cellNotebookId?: string;
  onRunTerminal?: () => void;
}

function CodeCard({
  title, code, runLabel, onCopy, syntax = 'bash', bridgeReady,
  cellNotebookId, onRunTerminal,
}: CodeCardProps) {
  const runBtnRef = useRef<HTMLButtonElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const isCellMode = !!cellNotebookId;

  const handleRunClick = () => {
    if (isCellMode) {
      setPickerOpen((v) => !v);
    } else if (onRunTerminal) {
      onRunTerminal();
    }
  };

  return (
    <div className={s.pubAccCodeCard}>
      <div className={s.pubAccCodeHeader}>
        <span className={s.pubAccCodeTitle}>{title}</span>
        <div className={s.pubAccCodeActions}>
          <button
            ref={runBtnRef}
            type="button"
            className={s.pubAccIconBtn}
            onClick={handleRunClick}
            title={bridgeReady ? runLabel : 'Start your kernel first'}
            aria-label={runLabel}
            aria-haspopup={isCellMode ? 'menu' : undefined}
            aria-expanded={isCellMode ? pickerOpen : undefined}
          >
            <PlayIcon />
          </button>
          <button
            type="button"
            className={s.pubAccIconBtn}
            onClick={onCopy}
            title="Copy"
            aria-label="Copy code"
          >
            <ClipboardIcon />
          </button>
        </div>
      </div>
      <pre className={s.pubAccCodeBlock}>
        {syntax === 'python' ? <PythonHighlight code={code} /> : code}
      </pre>
      {isCellMode && pickerOpen && cellNotebookId && (
        <CellPickerMenu
          notebookId={cellNotebookId}
          anchorRef={runBtnRef}
          code={code}
          onSent={(tab) => toast.success(`Sent to ${tab.name}`, { duration: 1800 })}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}


// Lightweight Python syntax-highlighter — reused shape from
// PublishSidebar (keyword/string/comment/decorator colors).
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
        if (line.trim().startsWith('%')) {
          return (
            <span key={li}>
              <span className={s.cmPyDec}>{line}</span>
              {li < lines.length - 1 ? '\n' : ''}
            </span>
          );
        }
        const tokens = line.split(/("[^"]*"|\b\w+\b|[^\w"])/g).filter(Boolean);
        return (
          <span key={li}>
            {tokens.map((tok, ti) => {
              if (/^"[^"]*"$/.test(tok)) {
                return <span key={ti} className={s.cmPyStr}>{tok}</span>;
              }
              if (KEYWORDS.has(tok)) {
                return <span key={ti} className={s.cmPyKw}>{tok}</span>;
              }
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
// Icons
// ─────────────────────────────────────────────────────────────────

function ChevronDown() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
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

function CheckBadge() {
  // Green circle + check — signals the install step has been run from
  // this session. Cleared if the user dismounts the panel.
  return (
    <span className={s.pubAccCheckBadge} aria-label="Completed">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <circle cx="8" cy="8" r="7" />
        <path d="M4.5 8l2.2 2.2L11.5 5.5" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
