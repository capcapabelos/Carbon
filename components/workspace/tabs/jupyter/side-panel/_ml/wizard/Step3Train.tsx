// components/workspace/tabs/jupyter/side-panel/_ml/wizard/Step3Train.tsx
//
// Step 3 — Train: preview the training snippet and insert it into
// the active notebook cell.
//
// The user can choose:
//   • "Insert in active cell"  → sendSnippetToActiveCell
//   • "Copy to clipboard"      → navigator.clipboard.writeText
//
// trainSnippetInserted = true unlocks Next.

'use client';

import React, { useState } from 'react';
import { buildMLTrainingSnippet } from '../snippets/training';
import type { MLWizardFields } from './useMLWizardState';
import type { StepProps } from './MLWizard';
import sp from '../../sidePanel.module.css';

export default function Step3Train({ bridge, fields, update }: StepProps) {
  const f = fields as MLWizardFields;
  const [insertStatus, setInsertStatus] = useState<'idle' | 'sent' | 'error'>('idle');
  const [copied, setCopied]             = useState(false);

  const snippet = buildMLTrainingSnippet({
    modelName:      f.modelName,
    framework:      f.framework as import('../wizard/useMLWizardState').MLFramework,
    adapterFilePath: f.adapterFilePath,
    datasetName:    f.datasetName || undefined,
    experimentName: f.experimentName || undefined,
  });

  const handleInsert = async () => {
    try {
      await bridge.sendSnippetToActiveCell(snippet);
      setInsertStatus('sent');
      update({ trainSnippetInserted: true });
      setTimeout(() => setInsertStatus('idle'), 2500);
    } catch {
      setInsertStatus('error');
      setTimeout(() => setInsertStatus('idle'), 3000);
    }
  };

  const handleCopy = () => {
    void navigator.clipboard?.writeText(snippet).then(() => {
      setCopied(true);
      update({ trainSnippetInserted: true });
      setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  };

  return (
    <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 12 }}>

      <p style={{ fontSize: 12, color: 'var(--ws-text-secondary)', margin: 0 }}>
        Insert the training cell into your notebook, then run it.
        When the run completes, the model will appear in{' '}
        <strong>Recent Runs</strong>.
      </p>

      {/* Snippet preview */}
      <pre className={sp.expCodeBlock}
        style={{ fontSize: 10, maxHeight: 240, overflowY: 'auto', margin: 0 }}>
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
            background: bridge.ready ? '#7C6FF7' : 'rgba(255,255,255,0.08)',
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

      {f.trainSnippetInserted && (
        <div style={{ fontSize: 11, color: '#22c55e', fontWeight: 500 }}>
          ✓ Snippet ready — run the cell, then click Next.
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
