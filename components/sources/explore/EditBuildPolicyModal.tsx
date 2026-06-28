// components/sources/explore/EditBuildPolicyModal.tsx
// "Edit Build Policy" modal — opened from the Build policy card's "Edit" button
// in NewMediaSetSyncView's Sync configuration.
//
// A build policy is a declarative YAML rule that controls WHEN a sync is allowed
// to run (orthogonal to the schedule, which says how OFTEN it's attempted). Types:
//   always   — always allowed (default)
//   never    — never allowed
//   frequency — a maximum cadence (ISO-8601 duration, e.g. PT20M = once / 20 min)
//   time     — an allowlist of day/time windows in a timezone
//   and / or — combine multiple policies
//
// Left rail = reference docs (each type with a YAML example, click to load it into
// the editor). Right = a YAML editor (line-number gutter + key highlighting +
// live "Syntax is valid" validation). Done returns the YAML + parsed `type`.

'use client';

import React, { useState, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { parse } from 'yaml';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

interface PolicyDoc { name: string; desc: string; code: string; }

const POLICY_DOCS: PolicyDoc[] = [
  { name: 'Always', desc: 'Always allow the sync to run (default).', code: 'type: always\nalways: {}' },
  { name: 'Never', desc: 'Never allow the sync to run.', code: 'type: never\nnever: {}' },
  { name: 'Frequency', desc: 'Specify a maximum cadence for the sync.', code: 'type: frequency\nfrequency:\n    duration: PT20M' },
  {
    name: 'Time', desc: 'Allowlist times the sync is allowed to run.',
    code: "type: time\ntime:\n    timeZone: UTC\n    timeIntervals:\n      - start:\n          day: MONDAY\n          time: '23:30:00'\n        end:\n          day: TUESDAY\n          time: '01:00'",
  },
  {
    name: 'And', desc: 'The conjunction of multiple build policies.',
    code: "type: and\nand:\n    buildPolicies:\n        - type: time\n          time:\n            timeZone: UTC\n            timeIntervals:\n              - start:\n                  day: MONDAY\n                  time: '23:30:00'\n                end:\n                  day: TUESDAY\n                  time: '01:00'\n        - type: frequency\n          frequency:\n            duration: PT20M",
  },
  {
    name: 'Or', desc: 'The disjunction of multiple build policies.',
    code: "type: or\nor:\n    buildPolicies:\n        - type: time\n          time:\n            timeZone: UTC\n            timeIntervals:\n              - start:\n                  day: MONDAY\n                  time: '23:30:00'\n                end:\n                  day: TUESDAY\n                  time: '01:00'\n        - type: frequency\n          frequency:\n            duration: PT20M",
  },
];

const MONO: React.CSSProperties = {
  fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)',
  fontSize: 12.5,
  lineHeight: '20px',
};
const KEY_COLOR = '#0c8599';

// Highlight YAML keys (the `word:` at the start of a line, after indent + optional
// list dash). Each line is a fixed-height block so it aligns with the textarea.
function renderLine(line: string): React.ReactNode {
  if (/^\s*#/.test(line)) return <span style={{ color: 'var(--ws-text-tertiary)' }}>{line}</span>;
  const m = /^(\s*(?:-\s+)?)([A-Za-z_][\w-]*)(:)(.*)$/.exec(line);
  if (!m) return line || '​';
  return (
    <>
      {m[1]}
      <span style={{ color: KEY_COLOR }}>{m[2]}</span>
      <span style={{ color: 'var(--ws-text-secondary)' }}>{m[3]}</span>
      {m[4]}
    </>
  );
}

const S: Record<string, React.CSSProperties> = {
  overlay: { position: 'fixed', inset: 0, background: 'rgba(17,20,24,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: 16 },
  card: { width: 1080, maxWidth: '100%', height: 620, maxHeight: 'calc(100vh - 32px)', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 6, boxShadow: '0 16px 48px rgba(0,0,0,.3)', display: 'flex', flexDirection: 'column', overflow: 'hidden', fontFamily: 'inherit' },
  header: { display: 'flex', alignItems: 'center', gap: 10, padding: '13px 18px', borderBottom: '1px solid var(--ws-border-subtle)', flexShrink: 0 },
  title: { flex: 1, fontSize: 15, fontWeight: 600, color: 'var(--ws-text)' },
  close: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, border: 'none', background: 'none', color: 'var(--ws-text-tertiary)', cursor: 'pointer', borderRadius: 3 },
  body: { flex: 1, display: 'flex', minHeight: 0 },
  left: { width: 460, flexShrink: 0, overflowY: 'auto', padding: '20px 22px', borderRight: '1px solid var(--ws-border-subtle)' },
  right: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', padding: 16 },
  footer: { display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 18px', borderTop: '1px solid var(--ws-border-subtle)', flexShrink: 0 },
  codeBlock: { margin: '0 0 4px', padding: '12px 14px', border: '1px solid var(--ws-border)', borderRadius: 4, background: 'var(--ws-bg-subtle)', overflowX: 'auto', cursor: 'pointer', ...MONO, color: 'var(--ws-text)' },
  cancelBtn: { padding: '7px 16px', fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 3, cursor: 'pointer' },
  doneBtn: { padding: '7px 18px', fontSize: 13, fontWeight: 600, color: '#fff', background: '#2d72d2', border: 'none', borderRadius: 3, cursor: 'pointer' },
  doneBtnOff: { padding: '7px 18px', fontSize: 13, fontWeight: 600, color: '#fff', background: '#2d72d2', border: 'none', borderRadius: 3, opacity: 0.5, cursor: 'not-allowed' },
};

export default function EditBuildPolicyModal({ initialYaml, onCancel, onSave }: {
  initialYaml: string;
  onCancel: () => void;
  onSave: (yaml: string, type: string) => void;
}) {
  const [value, setValue] = useState(initialYaml || 'type: always\nalways: {}');
  const taRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  // Live validation: parse the YAML; surface the parser error if it fails.
  const { valid, error, parsedType } = useMemo(() => {
    try {
      const doc = parse(value);
      const t = doc && typeof doc === 'object' && 'type' in doc ? String((doc as { type: unknown }).type) : '';
      return { valid: true, error: '', parsedType: t };
    } catch (e) {
      return { valid: false, error: (e as Error).message.split('\n')[0], parsedType: '' };
    }
  }, [value]);

  const lineCount = value.split('\n').length;

  const onScroll = useCallback(() => {
    const ta = taRef.current; if (!ta) return;
    if (preRef.current) { preRef.current.scrollTop = ta.scrollTop; preRef.current.scrollLeft = ta.scrollLeft; }
    if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
  }, []);

  const handleDone = () => { if (valid) onSave(value, parsedType || 'always'); };

  return createPortal(
    <div style={S.overlay} onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div style={S.card} role="dialog" aria-modal="true" aria-label="Edit build policy">
        <div style={S.header}>
          <span style={S.title}>Edit Build Policy</span>
          <button style={S.close} onClick={onCancel} aria-label="Close">{renderIconByName('cross', 15, 'currentColor')}</button>
        </div>

        <div style={S.body}>
          {/* ── Left: reference docs ── */}
          <div style={S.left}>
            <h3 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 8px', color: 'var(--ws-text)' }}>Build Policies</h3>
            <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)', margin: '0 0 18px', lineHeight: 1.5 }}>
              Build policies can be used to control when your sync is allowed to run. For example, you can specify that your sync may run at most once every hour, or that it may only run on Mondays between 8 and 9 AM.
            </p>
            {POLICY_DOCS.map((p) => (
              <div key={p.name} style={{ marginBottom: 18 }}>
                <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)', margin: '0 0 7px', lineHeight: 1.5 }}>
                  <strong style={{ fontWeight: 600, color: 'var(--ws-text)' }}>{p.name}</strong> {p.desc}
                </p>
                <pre style={S.codeBlock} title="Click to load this policy into the editor"
                  onClick={() => { setValue(p.code); requestAnimationFrame(() => taRef.current?.focus()); }}>
                  {p.code}
                </pre>
              </div>
            ))}
          </div>

          {/* ── Right: YAML editor ── */}
          <div style={S.right}>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', border: '1px solid var(--ws-border)', borderRadius: 4, overflow: 'hidden', background: 'var(--ws-bg-elevated)', minHeight: 0 }}>
              <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
                <div ref={gutterRef} style={{ width: 46, flexShrink: 0, overflow: 'hidden', borderRight: '1px solid var(--ws-border-subtle)', background: 'var(--ws-bg-subtle)', padding: '12px 0', textAlign: 'right', ...MONO, color: 'var(--ws-text-quaternary)' }}>
                  {Array.from({ length: lineCount }, (_, i) => <div key={i} style={{ height: 20, padding: '0 9px' }}>{i + 1}</div>)}
                </div>
                <div style={{ flex: 1, position: 'relative', minWidth: 0 }}>
                  <pre ref={preRef} aria-hidden style={{ position: 'absolute', inset: 0, margin: 0, padding: '12px 14px', overflow: 'hidden', whiteSpace: 'pre', ...MONO, color: 'var(--ws-text)', pointerEvents: 'none' }}>
                    {value.split('\n').map((line, i) => <span key={i} style={{ display: 'block', height: 20 }}>{renderLine(line)}</span>)}
                  </pre>
                  <textarea ref={taRef} value={value} onChange={(e) => setValue(e.target.value)} onScroll={onScroll}
                    spellCheck={false} autoFocus wrap="off"
                    style={{ position: 'absolute', inset: 0, margin: 0, padding: '12px 14px', border: 'none', outline: 'none', resize: 'none', overflow: 'auto', whiteSpace: 'pre', ...MONO, color: 'transparent', caretColor: 'var(--ws-text)', background: 'transparent' }} />
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '8px 12px', borderTop: '1px solid var(--ws-border-subtle)' }}>
                {valid ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 500, color: '#0f9960' }}>
                    {renderIconByName('tick', 14, 'currentColor')} Syntax is valid
                  </span>
                ) : (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 500, color: '#c23030', maxWidth: '100%', overflow: 'hidden' }} title={error}>
                    {renderIconByName('error', 14, 'currentColor')}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{error || 'Syntax is invalid'}</span>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div style={S.footer}>
          <button style={S.cancelBtn} onClick={onCancel}>Cancel</button>
          <button style={valid ? S.doneBtn : S.doneBtnOff} onClick={handleDone} disabled={!valid}>Done</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
