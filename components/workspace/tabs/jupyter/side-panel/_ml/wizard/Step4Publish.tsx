// components/workspace/tabs/jupyter/side-panel/_ml/wizard/Step4Publish.tsx
//
// Step 4 — Publish: preview the publish snippet and insert it into
// the active notebook cell.
//
// Optional inputs:
//   • version label (semver, e.g. "1.0.0")
//   • alias (e.g. "staging", "production")
//
// publishSnippetInserted = true enables the "Finish" button.

'use client';

import React, { useState } from 'react';
import { buildMLPublishSnippet } from '../snippets/publishing';
import type { MLWizardFields } from './useMLWizardState';
import type { StepProps } from './MLWizard';
import sp from '../../sidePanel.module.css';

// ─────────────────────────────────────────────────────────────────
// Alias presets
// ─────────────────────────────────────────────────────────────────

const ALIAS_PRESETS = ['staging', 'production', 'latest'] as const;

export default function Step4Publish({ bridge, fields, update }: StepProps) {
  const f = fields as MLWizardFields;

  const [version, setVersion]   = useState('');
  const [alias, setAlias]       = useState('staging');
  const [customAlias, setCustomAlias] = useState('');
  const [insertStatus, setInsertStatus] = useState<'idle' | 'sent' | 'error'>('idle');
  const [copied, setCopied]     = useState(false);

  const effectiveAlias = alias === 'custom' ? customAlias : alias;

  const snippet = buildMLPublishSnippet({
    modelName: f.modelName,
    version:   version.trim() || undefined,
    alias:     effectiveAlias.trim() || undefined,
  });

  const handleInsert = async () => {
    try {
      await bridge.sendSnippetToActiveCell(snippet);
      setInsertStatus('sent');
      update({ publishSnippetInserted: true });
      setTimeout(() => setInsertStatus('idle'), 2500);
    } catch {
      setInsertStatus('error');
      setTimeout(() => setInsertStatus('idle'), 3000);
    }
  };

  const handleCopy = () => {
    void navigator.clipboard?.writeText(snippet).then(() => {
      setCopied(true);
      update({ publishSnippetInserted: true });
      setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  };

  return (
    <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 12 }}>

      <p style={{ fontSize: 12, color: 'var(--ws-text-secondary)', margin: 0 }}>
        Publish the trained model to the Node ML registry. After
        inserting this cell, run it to register the version.
      </p>

      {/* Version label (optional) */}
      <div>
        <label
          htmlFor="ml-publish-version"
          style={{ display: 'block', fontSize: 11, fontWeight: 600,
            color: 'var(--ws-text-secondary)', marginBottom: 4,
            textTransform: 'uppercase', letterSpacing: '0.06em' }}
        >
          Version <span style={{ fontWeight: 400, textTransform: 'none' }}>(optional)</span>
        </label>
        <input
          id="ml-publish-version"
          type="text"
          value={version}
          onChange={(e) => setVersion(e.target.value)}
          placeholder="e.g. 1.0.0"
          style={{
            width: '100%', padding: '5px 8px', fontSize: 12,
            borderRadius: 5, border: '1px solid rgba(255,255,255,0.12)',
            background: 'rgba(255,255,255,0.04)', color: 'var(--ws-text)',
            outline: 'none', boxSizing: 'border-box',
          }}
        />
      </div>

      {/* Alias selector */}
      <div>
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-secondary)',
          marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Alias <span style={{ fontWeight: 400, textTransform: 'none' }}>(optional)</span>
        </div>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {[...ALIAS_PRESETS, 'custom' as const].map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setAlias(a)}
              style={{
                fontSize: 11, fontWeight: 500,
                padding: '3px 10px', borderRadius: 4,
                border: alias === a ? '1.5px solid #7C6FF7' : '1px solid rgba(255,255,255,0.1)',
                background: alias === a ? 'rgba(124,111,247,0.15)' : 'rgba(255,255,255,0.04)',
                color: alias === a ? '#a89ff7' : 'var(--ws-text-secondary)',
                cursor: 'pointer',
                textTransform: 'capitalize',
              }}
            >
              {a}
            </button>
          ))}
        </div>

        {alias === 'custom' && (
          <input
            type="text"
            value={customAlias}
            onChange={(e) => setCustomAlias(e.target.value)}
            placeholder="custom-alias"
            style={{
              marginTop: 6, width: '100%', padding: '5px 8px', fontSize: 12,
              borderRadius: 5, border: '1px solid rgba(255,255,255,0.12)',
              background: 'rgba(255,255,255,0.04)', color: 'var(--ws-text)',
              outline: 'none', boxSizing: 'border-box',
            }}
          />
        )}
      </div>

      {/* Snippet preview */}
      <pre className={sp.expCodeBlock}
        style={{ fontSize: 10, maxHeight: 180, overflowY: 'auto', margin: 0 }}>
        <code>{snippet}</code>
      </pre>

      {/* Actions */}
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          onClick={handleInsert}
          disabled={!bridge.ready || insertStatus !== 'idle'}
          style={{
            flex: 1, padding: '7px 10px', fontSize: 11, fontWeight: 600,
            borderRadius: 6, border: 'none',
            background: bridge.ready ? '#22c55e' : 'rgba(255,255,255,0.08)',
            color: bridge.ready ? '#fff' : 'var(--ws-text-secondary)',
            cursor: bridge.ready ? 'pointer' : 'not-allowed',
          }}
        >
          {insertStatus === 'sent'  ? '✓ Inserted'    :
           insertStatus === 'error' ? '✗ No open tab' :
           '⟨/⟩ Insert in active cell'}
        </button>

        <button
          type="button"
          onClick={handleCopy}
          style={{
            padding: '7px 10px', fontSize: 11, fontWeight: 500,
            borderRadius: 6, border: '1px solid rgba(255,255,255,0.12)',
            background: 'rgba(255,255,255,0.04)', color: 'var(--ws-text-secondary)',
            cursor: 'pointer',
          }}
        >
          {copied ? '✓' : 'Copy'}
        </button>
      </div>

      {f.publishSnippetInserted && (
        <div style={{ fontSize: 11, color: '#22c55e', fontWeight: 500 }}>
          ✓ Snippet ready — run the cell, then click Finish.
        </div>
      )}

      {!bridge.ready && (
        <div style={{ fontSize: 11, color: 'var(--ws-text-secondary)' }}>
          Start your kernel to insert snippets.
        </div>
      )}
    </div>
  );
}
