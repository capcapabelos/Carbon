// components/workspace/tabs/jupyter/side-panel/SdkPanel.tsx
//
// Notebook side-panel: SDK. Three phases of a mock generation flow:
//   idle       → empty state with "Generate SDK" CTA
//   generating → spinner for 3s
//   generated  → tabbed view (Data resources / SDK versions) showing
//                a freshly minted v0.1.0 with install / reload /
//                initialize code snippets.
//
// Everything is a stand-in for the real backend (codegen pipeline,
// version pinning against ConnectorContract artifacts, publish surface
// to the Hub baseline image / kernel sys.path). Once that lands, the
// state machine stays — only the timers/data swap to real calls.
//
// Colours pull from the workspace token set (--ws-*) so the panel
// flips light/dark with the rest of the shell. Brand amber for the
// cube comes from --ws-icon-object-type (the model/cube icon colour).

'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle, Search, Play, Copy, Check, FileCode2 } from 'lucide-react';
import sp from './sidePanel.module.css';
import type { RailPanelBodyProps } from './panels';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';

const C_TEXT          = 'var(--ws-text)';
const C_TEXT_2        = 'var(--ws-text-secondary)';
const C_TEXT_3        = 'var(--ws-text-tertiary)';
const C_BG            = 'var(--ws-bg)';
const C_BG_ELEVATED   = 'var(--ws-bg-elevated)';
const C_BG_SUBTLE     = 'var(--ws-bg-subtle)';
const C_BG_HOVER      = 'var(--ws-bg-hover)';
const C_BORDER        = 'var(--ws-border-light)';
const C_BORDER_STRONG = 'var(--ws-border-strong)';
const C_PRIMARY       = 'var(--ws-accent-primary)';
const C_PRIMARY_HOVER = 'var(--ws-accent-primary-hover)';
const C_PRIMARY_SOFT  = 'var(--ws-accent-primary-soft)';
const C_SUCCESS       = 'var(--ws-accent-success)';
const C_ON_ACCENT     = 'var(--ws-text-on-accent)';
const C_AMBER         = 'var(--ws-icon-object-type)';

type Phase = 'idle' | 'generating' | 'generated';

export default function SdkPanel(_props: RailPanelBodyProps) {
  const [phase, setPhase] = useState<Phase>('idle');

  useEffect(() => {
    if (phase !== 'generating') return;
    const t = setTimeout(() => setPhase('generated'), 3000);
    return () => clearTimeout(t);
  }, [phase]);

  const handleGenerate = () => setPhase('generating');

  if (phase === 'idle') return <IdleView onGenerate={handleGenerate} />;
  if (phase === 'generating') return <LoadingView />;
  return <GeneratedView onRegenerate={handleGenerate} />;
}

// ─────────────────────────────────────────────────────────────────
// Phase: idle
// ─────────────────────────────────────────────────────────────────

function IdleView({ onGenerate }: { onGenerate: () => void }) {
  return (
    <div className={sp.tabRoot}>
      <div className={sp.empty}>
        <span className={sp.emptyIcon}>{renderIconByName('cube', 26, C_AMBER)}</span>
        <p className={sp.emptyText}>SDK from your data model</p>
        <p className={sp.emptyHint}>
          Generate a typed client over your model — object types,
          properties, and action types surfaced as an importable SDK.
        </p>
        <button
          type="button"
          onClick={onGenerate}
          style={{
            marginTop: 12,
            padding: '6px 14px',
            fontSize: 12,
            fontWeight: 500,
            color: C_ON_ACCENT,
            background: C_AMBER,
            border: 'none',
            borderRadius: 4,
            cursor: 'pointer',
          }}
        >
          Generate SDK
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Phase: generating
// ─────────────────────────────────────────────────────────────────

function LoadingView() {
  return (
    <div className={sp.tabRoot}>
      <div className={sp.empty}>
        <div className={sp.spinnerAmber} aria-label="Generating SDK" />
        <p className={sp.emptyText} style={{ marginTop: 14 }}>
          Generating SDK…
        </p>
        <p className={sp.emptyHint}>
          Compiling object types, properties and action types into a
          typed client. This usually takes a few seconds.
        </p>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Phase: generated — tabbed view
// ─────────────────────────────────────────────────────────────────

type GenTab = 'resources' | 'versions';

function GeneratedView({ onRegenerate }: { onRegenerate: () => void }) {
  const [tab, setTab] = useState<GenTab>('resources');

  return (
    <div
      className={sp.tabRoot}
      style={{ display: 'flex', flexDirection: 'column', height: '100%', background: C_BG_ELEVATED }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 14px 6px',
        }}
      >
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: C_TEXT }}>Model</h2>
        <button
          type="button"
          aria-label="Help"
          title="About SDKs"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 22,
            height: 22,
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            color: C_TEXT_2,
          }}
        >
          <HelpCircle size={16} />
        </button>
      </div>

      <div style={{ display: 'flex', borderBottom: `1px solid ${C_BORDER}` }}>
        <TabBtn active={tab === 'resources'} label="Data resources" onClick={() => setTab('resources')} />
        <TabBtn active={tab === 'versions'} label="SDK versions" onClick={() => setTab('versions')} />
      </div>

      <div style={{ flex: 1, overflow: 'auto' }}>
        {tab === 'resources' ? <DataResourcesTab /> : <VersionsTab />}
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          padding: '10px 14px',
          borderTop: `1px solid ${C_BORDER}`,
          background: C_BG_ELEVATED,
        }}
      >
        <button
          type="button"
          onClick={onRegenerate}
          style={{
            padding: '6px 12px',
            fontSize: 12,
            fontWeight: 500,
            color: C_ON_ACCENT,
            background: C_PRIMARY,
            border: 'none',
            borderRadius: 4,
            cursor: 'pointer',
          }}
          onMouseEnter={(e) => (e.currentTarget.style.background = C_PRIMARY_HOVER)}
          onMouseLeave={(e) => (e.currentTarget.style.background = C_PRIMARY)}
        >
          Generate new version
        </button>
      </div>
    </div>
  );
}

function TabBtn({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        padding: '10px 8px',
        fontSize: 12,
        fontWeight: 500,
        color: active ? C_PRIMARY : C_TEXT_2,
        background: active ? C_PRIMARY_SOFT : 'transparent',
        border: 'none',
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  );
}

// ─── Data resources tab ──────────────────────────────────────────

function DataResourcesTab() {
  return (
    <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div
          style={{
            position: 'relative',
            flex: 1,
            display: 'inline-flex',
            alignItems: 'center',
            border: `1px solid ${C_PRIMARY}`,
            borderRadius: 4,
            background: C_BG_ELEVATED,
          }}
        >
          <span style={{ display: 'inline-flex', paddingLeft: 8, paddingRight: 4, color: C_TEXT_2 }}>
            <Search size={13} />
          </span>
          <input
            type="text"
            placeholder="Search imported data resources…"
            style={{
              flex: 1,
              padding: '5px 0',
              fontSize: 12,
              color: C_TEXT,
              background: 'transparent',
              border: 'none',
              outline: 'none',
            }}
          />
        </div>
        <button
          type="button"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 3,
            padding: '5px 8px',
            fontSize: 12,
            fontWeight: 500,
            color: C_PRIMARY,
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
          }}
        >
          Add <span style={{ fontSize: 9 }}>▾</span>
        </button>
      </div>

      <SectionRow label="Objects and links" count={0} />
      <SectionRow label="Actions" count={0} />
      <SectionRow label="Models" count={0} beta />
    </div>
  );
}

function SectionRow({ label, count, beta }: { label: string; count: number; beta?: boolean }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 0',
        borderBottom: `1px solid ${C_BORDER}`,
      }}
    >
      <span style={{ fontSize: 12, fontWeight: 700, color: C_TEXT }}>{label}</span>
      {beta && (
        <span
          style={{
            padding: '0 6px',
            fontSize: 10,
            fontWeight: 600,
            color: C_TEXT_2,
            background: C_BG_ELEVATED,
            border: `1px solid ${C_BORDER}`,
            borderRadius: 10,
          }}
        >
          Beta
        </span>
      )}
      <span
        style={{
          marginLeft: 'auto',
          padding: '0 6px',
          minWidth: 16,
          textAlign: 'center',
          fontSize: 11,
          fontWeight: 600,
          color: C_TEXT,
          background: C_BG_SUBTLE,
          borderRadius: 4,
        }}
      >
        {count}
      </span>
    </div>
  );
}

// ─── SDK versions tab ────────────────────────────────────────────

function VersionsTab() {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: C_TEXT }}>model</span>
        <PythonLogo size={18} />
      </div>

      <p style={{ margin: 0, fontSize: 12, color: C_TEXT_2, lineHeight: 1.5 }}>
        Select a published version to view code snippets which can be
        used to interact with the generated SDK.
      </p>

      <div
        style={{
          border: `1px solid ${C_PRIMARY}`,
          borderRadius: 6,
          padding: 10,
          background: C_BG_ELEVATED,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Pill>0.1.0</Pill>
          <Pill>Generator 2.198.0</Pill>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
          <span style={{ display: 'inline-flex', color: C_SUCCESS }}>
            {renderIconByName('tick', 13, C_SUCCESS)}
          </span>
          <span style={{ color: C_TEXT, flex: 1 }}>Published at May 7, 2026, 7:51 PM</span>
          <button
            type="button"
            style={{
              padding: 0,
              background: 'transparent',
              border: 'none',
              color: C_PRIMARY,
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            View logs
          </button>
        </div>

        {!collapsed && (
          <>
            <CodeStep
              n={1}
              title="Install package"
              directRun
              code={'maestro env conda install "model_sdk>=0.1.0"'}
              hint="Install the selected version of the package. Note that you will need to re-install the package after generating a new version to pick up changes."
            />
            <CodeStep
              n={2}
              title="Reload (optional)"
              code={'%load_ext autoreload\n%autoreload 2'}
              hint="Use this snippet to automatically reload the SDK after installing a new version."
            />
            <CodeStep
              n={3}
              title="Initialize client"
              code={'from model_sdk import NodeClient\n\nclient = NodeClient()'}
              hint="Create a new Node client to interact with your SDK."
            />
          </>
        )}

        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            padding: '4px 0',
            fontSize: 12,
            fontWeight: 500,
            color: C_PRIMARY,
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
          }}
        >
          {collapsed ? 'Expand' : 'Collapse'}
          <span style={{ fontSize: 10 }}>{collapsed ? '▾' : '▴'}</span>
        </button>
      </div>
    </div>
  );
}

function Pill({ children }: { children: React.ReactNode }) {
  return (
    <span
      style={{
        padding: '2px 8px',
        fontSize: 11,
        fontWeight: 500,
        color: C_TEXT_2,
        background: C_BG_SUBTLE,
        border: `1px solid ${C_BORDER}`,
        borderRadius: 4,
      }}
    >
      {children}
    </span>
  );
}

function CodeStep({
  n,
  title,
  code,
  hint,
  directRun,
}: {
  n: number;
  title: string;
  code: string;
  hint: string;
  // Step 1 (Install package) is a shell command for the env builder —
  // there's no notebook cell to drop it in, so the run button fires
  // directly (mock for now) instead of opening the notebook picker.
  directRun?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const runBtnRef = useRef<HTMLButtonElement>(null);

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard blocked — silent */
    }
  };

  const onRun = () => {
    if (directRun) {
      /* mock — no-op until the env builder is wired */
      return;
    }
    setPickerOpen((v) => !v);
  };

  const runActive = !directRun && pickerOpen;
  const runTitle = directRun ? 'Run install command' : 'Run snippet in a cell';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div
        style={{
          background: C_BG_SUBTLE,
          border: `1px solid ${C_BORDER}`,
          borderRadius: 4,
          padding: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: C_TEXT, flex: 1 }}>
            {n}. {title}
          </span>
          <button
            ref={runBtnRef}
            type="button"
            aria-label={runTitle}
            title={runTitle}
            aria-expanded={directRun ? undefined : pickerOpen}
            onClick={onRun}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 22,
              height: 22,
              background: runActive ? C_BG_HOVER : 'transparent',
              border: 'none',
              borderRadius: 3,
              cursor: 'pointer',
              color: C_TEXT_2,
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = C_BG_HOVER)}
            onMouseLeave={(e) => {
              if (!runActive) e.currentTarget.style.background = 'transparent';
            }}
          >
            <Play size={12} />
          </button>
          <ActionIcon label={copied ? 'Copied' : 'Copy'} onClick={onCopy}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
          </ActionIcon>
        </div>
        <pre
          style={{
            margin: 0,
            padding: '6px 8px',
            background: C_BG_ELEVATED,
            border: `1px solid ${C_BORDER}`,
            borderRadius: 3,
            fontSize: 11,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            color: C_TEXT,
            overflowX: 'auto',
            whiteSpace: 'pre',
          }}
        >
          {code}
        </pre>
      </div>
      <p style={{ margin: 0, fontSize: 11, color: C_TEXT_2, lineHeight: 1.5 }}>{hint}</p>

      {pickerOpen && (
        <RunPicker anchorRef={runBtnRef} onClose={() => setPickerOpen(false)} />
      )}
    </div>
  );
}

// Mock until we wire to the real /lab/tabs endpoint that DatasetsPanel
// uses (useOpenNotebookTabs). Exact-copy of that menu's chrome — same
// CSS classes from sidePanel.module.css, same anchoring math.
const MOCK_OPEN_TABS: Array<{ sessionId: string; name: string; busy: boolean }> = [
  { sessionId: '1', name: 'Untitled.ipynb', busy: false },
  { sessionId: '2', name: 'analysis.ipynb', busy: true },
];

function RunPicker({
  anchorRef,
  onClose,
}: {
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const MENU_WIDTH = 280;
    const GAP = 6;
    let left = rect.right - MENU_WIDTH;
    if (left < 8) left = 8;
    const top = rect.bottom + GAP;
    setPos({ left, top });
  }, [anchorRef]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const onClick = (e: MouseEvent) => {
      const m = menuRef.current;
      const a = anchorRef.current;
      if (m && m.contains(e.target as Node)) return;
      if (a && a.contains(e.target as Node)) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    const t = setTimeout(() => document.addEventListener('mousedown', onClick), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [onClose, anchorRef]);

  useEffect(() => {
    if (!pos) return;
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [pos, onClose]);

  if (!pos || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={menuRef}
      className={sp.cellPickerMenu}
      style={{ left: pos.left, top: pos.top }}
      role="menu"
    >
      <div className={sp.cellPickerHeading}>Open notebooks</div>
      {MOCK_OPEN_TABS.length === 0 ? (
        <div className={sp.cellPickerEmpty}>
          No notebooks open in JupyterLab. Open one to push the snippet there.
        </div>
      ) : (
        MOCK_OPEN_TABS.map((t) => (
          <button
            key={t.sessionId}
            type="button"
            role="menuitem"
            className={sp.cellPickerItem}
            onClick={onClose}
          >
            <span className={sp.cellPickerIcon}><FileCode2 size={14} /></span>
            <span className={sp.cellPickerPreview}>{t.name}</span>
            {t.busy && (
              <span className={sp.cellPickerActiveBadge}>busy</span>
            )}
          </button>
        ))
      )}
    </div>,
    document.body,
  );
}

function ActionIcon({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 22,
        height: 22,
        background: 'transparent',
        border: 'none',
        borderRadius: 3,
        cursor: 'pointer',
        color: C_TEXT_2,
      }}
      onMouseEnter={(e) => (e.currentTarget.style.background = C_BG_HOVER)}
      onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
    >
      {children}
    </button>
  );
}

// Mock Python logo — two stacked rounded rects in Python's blue/yellow.
// Brand colours stay fixed across themes (Python identity is colour-anchored).
function PythonLogo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-label="Python">
      <rect x="2" y="2" width="9" height="6.4" rx="2" fill="#3776AB" />
      <rect x="5" y="7.6" width="9" height="6.4" rx="2" fill="#FFD43B" />
      <circle cx="4.2" cy="4.6" r="0.7" fill="#fff" />
      <circle cx="11.8" cy="11.4" r="0.7" fill="#666" />
    </svg>
  );
}
