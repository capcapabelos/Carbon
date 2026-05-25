// components/workspace/tabs/jupyter/side-panel/DeployAccordionView.tsx
//
// DeployAccordionView — calques Foundry's "Deploy for inference"
// expanded panel inside the Code snippets tab. Renders under the
// SnippetPicker when "Deploy for inference" is selected. Same
// structural pattern as DownloadAccordionView (version picker +
// single-expand accordions with grid-trick animation) but with 6
// sections that walk the user through the full deployment lifecycle:
//
//   1. Install                            — pip install node-sdk
//   2. Deploy model                       — Model.get → n.deploy(...)
//   3. Check deployment health & readiness — get_health_checks /
//                                            is_ready / wait_for_readiness
//   4. Change deployment resources        — n_client.scale(...)
//   5. Run inference                      — n_client.predict(...)
//   6. Disable deployment                 — n_client.disable()
//
// Snippets use a deploy/serve client API that doesn't fully exist on
// the SDK today (`n.deploy`, `n_client.scale`, etc.) — the calque
// signals the contract; the SDK ships those methods in a follow-up.

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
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
// every boot. Pre-installed in the default env; this command only
// matters when the user creates a custom env. See PublishAccordionView
// for the canonical comment.
const INSTALL_SNIPPET = `pip install --upgrade file:///workspace/.node-sdk-source`;


// ─────────────────────────────────────────────────────────────────
// Version picker — narrows the reference snippet to a specific stage
// ─────────────────────────────────────────────────────────────────

type VersionMode = 'latest' | 'production' | 'staging';

interface VersionOption { id: VersionMode; label: string; }

const VERSION_OPTIONS: VersionOption[] = [
  { id: 'latest',     label: 'Latest on current branch' },
  { id: 'production', label: 'By alias @production' },
  { id: 'staging',    label: 'By alias @staging' },
];


// ─────────────────────────────────────────────────────────────────
// Snippet builders
// ─────────────────────────────────────────────────────────────────

function buildReferenceSnippet(
  modelName: string, alias: string, version: VersionMode,
): string {
  const aliasArg = version === 'latest' ? '' : `, alias="${version}"`;
  return [
    'from node._ml.model import Model',
    '',
    `${alias} = Model.get("${modelName}"${aliasArg})`,
  ].join('\n');
}

function buildDeploySnippet(alias: string): string {
  return [
    '# Specify deployment resources such as cpus, memory and replicas.',
    '# GPUs can be allocated by passing the require_gpu flag.',
    `${alias}_client = ${alias}.deploy(cpu=0.5, memory="4G", max_replicas=3)`,
  ].join('\n');
}

function buildHealthSnippet(alias: string): string {
  return [
    `print(${alias}_client.get_health_checks(timeout=5))`,
    `print(${alias}_client.is_ready(timeout=5))`,
  ].join('\n');
}

function buildWaitSnippet(alias: string): string {
  return [
    '# wait at most 600 seconds (5 minutes) for the deployment to be ready',
    `${alias}_client.wait_for_readiness(max_wait_seconds=600)`,
  ].join('\n');
}

function buildScaleSnippet(alias: string): string {
  return [
    '# Specify deployment resources such as cpus, memory and replicas.',
    '# GPUs can be allocated by passing the require_gpu flag.',
    `${alias}_client.scale(cpu=0.5, memory="4G", max_replicas=3)`,
  ].join('\n');
}

function buildPredictSnippet(alias: string): string {
  return `${alias}_client.predict(...)`;
}

function buildDisableSnippet(alias: string): string {
  return `${alias}_client.disable()`;
}


// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

type AccordionId =
  | 'install'
  | 'deploy'
  | 'health'
  | 'scale'
  | 'run'
  | 'disable';

export default function DeployAccordionView({ modelName, alias, bridge, notebookId }: Props) {
  const [versionMode, setVersionMode] = useState<VersionMode>('latest');
  // Single-expand: at most one section open at a time. Clicking the
  // currently-open section closes it (all six collapsed allowed).
  const [openId, setOpenId] = useState<AccordionId | null>('install');
  const [installDone, setInstallDone] = useState(false);

  const referenceSnippet = useMemo(
    () => buildReferenceSnippet(modelName, alias, versionMode),
    [modelName, alias, versionMode],
  );
  const deploySnippet  = useMemo(() => buildDeploySnippet(alias),  [alias]);
  const healthSnippet  = useMemo(() => buildHealthSnippet(alias),  [alias]);
  const waitSnippet    = useMemo(() => buildWaitSnippet(alias),    [alias]);
  const scaleSnippet   = useMemo(() => buildScaleSnippet(alias),   [alias]);
  const predictSnippet = useMemo(() => buildPredictSnippet(alias), [alias]);
  const disableSnippet = useMemo(() => buildDisableSnippet(alias), [alias]);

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

  const handleRunInstall = useCallback(() => {
    bridge.openTerminalWithCommand(INSTALL_SNIPPET);
    toast.success('Opening terminal — install will run there', { duration: 2400 });
    setInstallDone(true);
  }, [bridge]);

  return (
    <>
      {/* ── Version picker ── */}
      <div className={s.downloadVersionRow}>
        <span className={s.downloadVersionLabel}>For version:</span>
        <VersionPicker value={versionMode} onChange={setVersionMode} />
      </div>

      <div className={s.pubAccordion}>

        {/* ── 1. Install ── */}
        <AccordionItem
          title={<>Install <span className={s.pubAccChip}>{PACKAGE_NAME}</span></>}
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

        {/* ── 2. Deploy model ── */}
        <AccordionItem
          title="Deploy model"
          open={openId === 'deploy'}
          onToggle={() => toggle('deploy')}
        >
          <p className={s.pubAccText}>
            To deploy the model, you first need to use the{' '}
            <code className={s.pubAccInlineCode}>Model</code> class to load a
            reference to the model.
          </p>
          <CodeCard
            title="Get model reference"
            code={referenceSnippet}
            runLabel="Send to cell"
            cellNotebookId={notebookId}
            onCopy={() => copy(referenceSnippet, 'Reference snippet')}
            syntax="python"
            bridgeReady={bridge.ready}
          />
          <p className={s.pubAccText}>
            The model reference can then be used to create a client to interact
            with the deployment. The deployment may not be immediately available
            after running this snippet, as it may take time to fully start up.
          </p>
          <CodeCard
            title={`Deploy ${modelName}`}
            code={deploySnippet}
            runLabel="Send to cell"
            cellNotebookId={notebookId}
            onCopy={() => copy(deploySnippet, 'Deploy snippet')}
            syntax="python"
            bridgeReady={bridge.ready}
          />
        </AccordionItem>

        {/* ── 3. Check deployment health and readiness ── */}
        <AccordionItem
          title="Check deployment health and readiness"
          open={openId === 'health'}
          onToggle={() => toggle('health')}
        >
          <p className={s.pubAccText}>
            Probe the deployment endpoint to check whether it is healthy and
            ready to accept requests.
          </p>
          <CodeCard
            title="Health and readiness"
            code={healthSnippet}
            runLabel="Send to cell"
            cellNotebookId={notebookId}
            onCopy={() => copy(healthSnippet, 'Health snippet')}
            syntax="python"
            bridgeReady={bridge.ready}
          />
          <p className={s.pubAccText}>
            Deployment clients can also block code execution until the
            deployment reports as ready.
          </p>
          <CodeCard
            title="Wait for readiness"
            code={waitSnippet}
            runLabel="Send to cell"
            cellNotebookId={notebookId}
            onCopy={() => copy(waitSnippet, 'Wait snippet')}
            syntax="python"
            bridgeReady={bridge.ready}
          />
        </AccordionItem>

        {/* ── 4. Change deployment resources ── */}
        <AccordionItem
          title="Change deployment resources"
          open={openId === 'scale'}
          onToggle={() => toggle('scale')}
        >
          <CodeCard
            title="Scale deployment"
            code={scaleSnippet}
            runLabel="Send to cell"
            cellNotebookId={notebookId}
            onCopy={() => copy(scaleSnippet, 'Scale snippet')}
            syntax="python"
            bridgeReady={bridge.ready}
          />
        </AccordionItem>

        {/* ── 5. Run inference ── */}
        <AccordionItem
          title="Run inference"
          open={openId === 'run'}
          onToggle={() => toggle('run')}
        >
          <p className={s.pubAccText}>
            The <code className={s.pubAccInlineCode}>predict</code> method
            allows you to run inference against your model. The inputs/outputs
            of the predict method will match the arguments defined in the
            model&apos;s API.
          </p>
          <CodeCard
            title="Run inference"
            code={predictSnippet}
            runLabel="Send to cell"
            cellNotebookId={notebookId}
            onCopy={() => copy(predictSnippet, 'Predict snippet')}
            syntax="python"
            bridgeReady={bridge.ready}
          />
        </AccordionItem>

        {/* ── 6. Disable deployment ── */}
        <AccordionItem
          title="Disable deployment"
          open={openId === 'disable'}
          onToggle={() => toggle('disable')}
        >
          <p className={s.pubAccText}>
            By default, these deployments will shut down after 20 minutes of
            inactivity (no requests sent). To shut down the deployment manually,
            call the <code className={s.pubAccInlineCode}>disable</code> method.
          </p>
          <CodeCard
            title="Disable deployment"
            code={disableSnippet}
            runLabel="Send to cell"
            cellNotebookId={notebookId}
            onCopy={() => copy(disableSnippet, 'Disable snippet')}
            syntax="python"
            bridgeReady={bridge.ready}
          />
        </AccordionItem>

      </div>
    </>
  );
}


// ─────────────────────────────────────────────────────────────────
// AccordionItem + CodeCard + VersionPicker + PythonHighlight + icons
// — same shape as Publish/DownloadAccordionView. Inlined for now;
// when Deploy gets a sibling we should factor these into a shared
// module to stop the duplication.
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
  /** Cell-mode (cellNotebookId) opens CellPickerMenu; terminal-mode
   *  (onRunTerminal) fires the callback directly. Pass exactly one. */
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
    if (isCellMode) setPickerOpen((v) => !v);
    else if (onRunTerminal) onRunTerminal();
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


function VersionPicker({
  value, onChange,
}: {
  value: VersionMode;
  onChange: (v: VersionMode) => void;
}) {
  const [menuRect, setMenuRect] = useState<DOMRect | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  const open = menuRect !== null;
  const selected = VERSION_OPTIONS.find((o) => o.id === value) ?? VERSION_OPTIONS[0];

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
    if (open) { setMenuRect(null); return; }
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setMenuRect(r);
  };

  return (
    <div className={s.downloadVersionPicker}>
      <button
        ref={btnRef}
        type="button"
        className={s.downloadVersionBtn}
        onClick={handleToggle}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={s.downloadVersionValue}>{selected.label}</span>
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
            width: Math.max(menuRect.width, 200),
          }}
        >
          {VERSION_OPTIONS.map((opt) => (
            <li key={opt.id}>
              <button
                type="button"
                role="option"
                aria-selected={value === opt.id}
                className={`${s.snippetMenuItem} ${value === opt.id ? s.snippetMenuItemActive : ''}`}
                onClick={() => { onChange(opt.id); setMenuRect(null); }}
              >
                {opt.label}
              </button>
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  );
}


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
// Icons
// ─────────────────────────────────────────────────────────────────

function ChevronDown() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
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
  return (
    <span className={s.pubAccCheckBadge} aria-label="Completed">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <circle cx="8" cy="8" r="7" />
        <path d="M4.5 8l2.2 2.2L11.5 5.5" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
