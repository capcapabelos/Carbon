// components/workspace/tabs/jupyter/side-panel/DownloadAccordionView.tsx
//
// DownloadAccordionView — calques Foundry's "Download model" expanded
// panel inside the Code snippets tab. Renders under the SnippetPicker
// when "Download model" is selected. Mirrors PublishAccordionView's
// structural pattern (3 accordions, single-expand, smooth grid-trick
// animation via the shared `pubAcc*` CSS).
//
// One pre-accordion control: the "For version:" picker. It changes
// which `Model.get()` call the reference snippet generates — Latest
// (no alias arg), or one of the standard stage aliases. The Install
// section is identical to PublishAccordionView's; the rest is
// download-flow specific.

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import s from './mlPanel.module.css';
import { keys } from '@/lib/query/keys';
import type { HubBridge } from './hooks/useHubBridge';
import CellPickerMenu from './CellPickerMenu';

interface Props {
  modelName: string;
  alias: string;
  bridge: HubBridge;
  notebookId: string;
}

// Minimal row shapes the dropdown + metadata line need — typed
// loosely so a registry response with extra fields keeps working.
interface MLAliasRow {
  id: string;
  alias: string;
  versionId: string;
}

interface MLVersionRow {
  id: string;
  version: number;
  artifactHash: string | null;
  sizeBytes: number | null;
}

const PACKAGE_NAME = 'node-sdk';
// Install from the local source the Hub publishes to /workspace on
// every boot. Pre-installed in the default env; this command only
// matters when the user creates a custom env. See PublishAccordionView
// for the canonical comment.
const INSTALL_SNIPPET = `pip install --upgrade file:///workspace/.node-sdk-source`;

function titleCase(v: string): string {
  return v.length === 0 ? '' : v.charAt(0).toUpperCase() + v.slice(1);
}


// ─────────────────────────────────────────────────────────────────
// Version picker — dropdown options are derived from the real aliases
// the registry has for THIS model. "" is the sentinel for "Latest"
// (no alias kwarg in the snippet). The list always shows Latest at
// the top, then each alias in registry order — so @champion or
// custom labels appear automatically without code changes.
// ─────────────────────────────────────────────────────────────────

type VersionMode = string; // '' = latest, else = alias name

interface VersionOption { id: VersionMode; label: string; }

const LATEST_OPTION: VersionOption = { id: '', label: 'Latest on current branch' };


// ─────────────────────────────────────────────────────────────────
// Snippet builders
// ─────────────────────────────────────────────────────────────────

function buildReferenceSnippet(
  modelName: string, alias: string, versionMode: VersionMode,
): string {
  const aliasArg = versionMode === '' ? '' : `, alias="${versionMode}"`;
  return [
    'from node._ml.model import Model',
    '',
    `${alias} = Model.get("${modelName}"${aliasArg})`,
    `print(${alias}.version, ${alias}.adapter_class)`,
  ].join('\n');
}

function buildDownloadFilesSnippet(alias: string): string {
  return `${alias}_files = ${alias}.download_artifact()`;
}

function buildInitAdapterSnippet(alias: string): string {
  const className = `${titleCase(alias)}Adapter`;
  return [
    `# Requires ${alias}_adapter.py to be importable from your workspace.`,
    `from ${alias}_adapter import ${className}`,
    `${alias}_adapter = ${className}.deserialize(${alias}.download_artifact())`,
  ].join('\n');
}


// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

type AccordionId = 'install' | 'reference' | 'download';

export default function DownloadAccordionView({ modelName, alias, bridge, notebookId }: Props) {
  const [versionMode, setVersionMode] = useState<VersionMode>('');
  // Single-expand: at most one section open at a time. Clicking the
  // currently-open section closes it (all three collapsed allowed).
  const [openId, setOpenId] = useState<AccordionId | null>('install');
  const [installDone, setInstallDone] = useState(false);
  const [downloading, setDownloading] = useState(false);

  // Real aliases for this model — feeds the version dropdown so
  // @champion / @v1-baseline / whatever custom aliases the user
  // registered appear automatically.
  const aliasesQuery = useQuery<MLAliasRow[]>({
    queryKey: keys.ml.aliases.list(modelName),
    queryFn: async () => {
      const res = await fetch(`/api/ml/models/${encodeURIComponent(modelName)}/aliases`);
      if (!res.ok) return [];
      const data = await res.json().catch(() => null);
      return Array.isArray(data?.aliases) ? data.aliases : [];
    },
    staleTime: 30_000,
  });

  // Real versions for this model — used to surface the metadata line
  // (v3 · 124 KB · sha256: a7f3…) and to resolve the version id the
  // browser-download button targets.
  const versionsQuery = useQuery<MLVersionRow[]>({
    queryKey: keys.ml.versions.list(modelName),
    queryFn: async () => {
      const res = await fetch(`/api/ml/models/${encodeURIComponent(modelName)}/versions`);
      if (!res.ok) return [];
      const data = await res.json().catch(() => null);
      return Array.isArray(data?.versions) ? data.versions : [];
    },
    staleTime: 30_000,
  });

  const aliases = aliasesQuery.data ?? [];
  const versions = versionsQuery.data ?? [];

  // Latest first; if no versions yet there's nothing to download.
  const versionOptions: VersionOption[] = useMemo(
    () => [
      LATEST_OPTION,
      ...aliases.map((a) => ({ id: a.alias, label: `By alias @${a.alias}` })),
    ],
    [aliases],
  );

  // The version the snippets + metadata line are about right now:
  //   - versionMode === ''     → first version (latest by version DESC)
  //   - versionMode is alias   → version pointed at by that alias
  const selectedVersion = useMemo<MLVersionRow | null>(() => {
    if (versions.length === 0) return null;
    if (versionMode === '') return versions[0]; // versions endpoint returns DESC
    const a = aliases.find((x) => x.alias === versionMode);
    if (!a) return null;
    return versions.find((v) => v.id === a.versionId) ?? null;
  }, [versions, aliases, versionMode]);

  const referenceSnippet = useMemo(
    () => buildReferenceSnippet(modelName, alias, versionMode),
    [modelName, alias, versionMode],
  );
  const downloadFilesSnippet = useMemo(
    () => buildDownloadFilesSnippet(alias),
    [alias],
  );
  const initAdapterSnippet = useMemo(
    () => buildInitAdapterSnippet(alias),
    [alias],
  );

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

  // Browser download: hits the browser-auth route (Clerk session)
  // and triggers a click on an in-memory <a download="…"> for the
  // resulting signed URL. Avoids the user having to paste the
  // snippet into a notebook just to inspect the bytes locally.
  const handleBrowserDownload = useCallback(async () => {
    if (!selectedVersion) {
      toast.error('No version available yet');
      return;
    }
    if (downloading) return;
    setDownloading(true);
    try {
      const res = await fetch(
        `/api/ml/versions/${encodeURIComponent(selectedVersion.id)}/download-url`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'artifact' }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        toast.error(body?.message ?? `Download failed (${res.status})`);
        return;
      }
      const { signedUrl } = await res.json() as { signedUrl: string };
      const a = document.createElement('a');
      a.href = signedUrl;
      a.download = `${modelName}-v${selectedVersion.version}.joblib`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast.success(`Downloading ${modelName} v${selectedVersion.version}…`, { duration: 2200 });
    } catch (e: any) {
      toast.error(e?.message ?? 'Network error');
    } finally {
      setDownloading(false);
    }
  }, [selectedVersion, downloading, modelName]);

  return (
    <>
      {/* ── Version picker (always visible, above the accordions) ── */}
      <div className={s.downloadVersionRow}>
        <span className={s.downloadVersionLabel}>For version:</span>
        <VersionPicker
          value={versionMode}
          onChange={setVersionMode}
          options={versionOptions}
        />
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

        {/* ── 2. Get model input reference ── */}
        <AccordionItem
          title="Get model input reference"
          open={openId === 'reference'}
          onToggle={() => toggle('reference')}
        >
          <p className={s.pubAccText}>
            The <code className={s.pubAccInlineCode}>Model</code> class is used
            to get a reference to the model version, which can then be used for
            downloading. Paste this snippet to load the model into your
            workspace and get the reference.
          </p>
          <CodeCard
            title="Get model input reference"
            code={referenceSnippet}
            runLabel="Send to cell"
            cellNotebookId={notebookId}
            onCopy={() => copy(referenceSnippet, 'Reference snippet')}
            syntax="python"
            bridgeReady={bridge.ready}
          />
          {selectedVersion && (
            <p className={s.downloadVersionMeta}>
              <span>v{selectedVersion.version}</span>
              {selectedVersion.sizeBytes != null && (
                <>
                  <span className={s.downloadVersionMetaDot}>·</span>
                  <span>{formatBytes(selectedVersion.sizeBytes)}</span>
                </>
              )}
              {selectedVersion.artifactHash && (
                <>
                  <span className={s.downloadVersionMetaDot}>·</span>
                  <span title={selectedVersion.artifactHash}>
                    sha256: {selectedVersion.artifactHash.slice(0, 12)}…
                  </span>
                </>
              )}
            </p>
          )}
        </AccordionItem>

        {/* ── 3. Download the model ── */}
        <AccordionItem
          title="Download the model"
          open={openId === 'download'}
          onToggle={() => toggle('download')}
        >
          <p className={s.pubAccText}>
            Downloading a model retrieves the serialized artifact bytes. You can
            interact with them directly, or initialize a Node adapter from those
            files.
          </p>
          <CodeCard
            title="Download model files"
            code={downloadFilesSnippet}
            runLabel="Send to cell"
            cellNotebookId={notebookId}
            onCopy={() => copy(downloadFilesSnippet, 'Download snippet')}
            syntax="python"
            bridgeReady={bridge.ready}
          />
          {/* Browser-side direct download — bypasses the notebook and
              streams the artifact to the user's machine via a signed
              URL. Useful for offline inspection or sharing. */}
          <div className={s.downloadDirectRow}>
            <button
              type="button"
              className={s.downloadDirectBtn}
              onClick={handleBrowserDownload}
              disabled={downloading || !selectedVersion}
              title={selectedVersion ? 'Download bytes directly to your computer' : 'No version available'}
            >
              <DownloadFileIcon />
              {downloading ? 'Preparing…' : 'Download to local file'}
            </button>
          </div>
          <p className={s.pubAccText}>
            If the model adapter that produced this model is available in your
            workspace, you can download the files and initialize the adapter
            in one command.
          </p>
          <CodeCard
            title="Initialize adapter"
            code={initAdapterSnippet}
            runLabel="Send to cell"
            cellNotebookId={notebookId}
            onCopy={() => copy(initAdapterSnippet, 'Initialize snippet')}
            syntax="python"
            bridgeReady={bridge.ready}
          />
        </AccordionItem>

      </div>
    </>
  );
}


// ─────────────────────────────────────────────────────────────────
// AccordionItem — same pattern as PublishAccordionView's (grid-trick
// expand + always-in-DOM body). Inlined here so the file stays
// self-contained; if either grows we can factor a shared module.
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


// ─────────────────────────────────────────────────────────────────
// CodeCard — same shape as PublishAccordionView's. Inlined for the
// same reason: small, self-contained, easy to evolve independently.
// ─────────────────────────────────────────────────────────────────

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


// ─────────────────────────────────────────────────────────────────
// VersionPicker — narrow dropdown for the "For version:" field.
// Same portal-based pattern as the main SnippetPicker so the menu
// can't be clipped by the expanded card's overflow.
// ─────────────────────────────────────────────────────────────────

function VersionPicker({
  value, onChange, options,
}: {
  value: VersionMode;
  onChange: (v: VersionMode) => void;
  options: VersionOption[];
}) {
  const [menuRect, setMenuRect] = useState<DOMRect | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);

  const open = menuRect !== null;
  const selected = options.find((o) => o.id === value) ?? options[0];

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
          {options.map((opt) => (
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


// ─────────────────────────────────────────────────────────────────
// Lightweight Python highlighter (shared shape with PublishAccordionView).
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

function DownloadFileIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.5v8M4.5 7l3.5 3.5L11.5 7M3 13h10" />
    </svg>
  );
}

/** Format byte counts as KB / MB / GB. ML artifacts are typically
 *  in the multi-MB range so we cap at 3 significant figures. */
function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
