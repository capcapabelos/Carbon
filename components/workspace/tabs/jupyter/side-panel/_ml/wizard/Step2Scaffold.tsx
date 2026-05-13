// components/workspace/tabs/jupyter/side-panel/_ml/wizard/Step2Scaffold.tsx
//
// Step 2 — Scaffold: preview the adapter file and create it in the
// user's JupyterLab workspace.
//
// Flow:
//   1. Show editable file path + preview of generated adapter code
//   2. Check if file already exists (via bridge.fileExists)
//   3. If exists → show overwrite confirmation
//   4. "Create file" → bridge.writeFile() → mark scaffoldDone

'use client';

import React, { useEffect, useState } from 'react';
import { buildAdapterScaffold } from '../snippets/adapters';
import { deriveAdapterPath } from './useMLWizardState';
import type { MLWizardFields } from './useMLWizardState';
import type { StepProps } from './MLWizard';
import sp from '../../sidePanel.module.css';

export default function Step2Scaffold({ bridge, fields, update }: StepProps) {
  const f = fields as MLWizardFields;
  const adapterPath = f.adapterFilePath || deriveAdapterPath(f.modelName);
  const snippet = buildAdapterScaffold({
    framework: f.framework as import('../wizard/useMLWizardState').MLFramework,
    modelName: f.modelName,
  });

  const [fileExistsState, setFileExistsState] = useState<'checking' | 'exists' | 'free' | 'error'>('checking');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Check file existence once when step mounts (or path changes).
  useEffect(() => {
    let cancelled = false;
    setFileExistsState('checking');
    bridge.fileExists(adapterPath).then((exists) => {
      if (cancelled) return;
      setFileExistsState(exists ? 'exists' : 'free');
    }).catch(() => {
      if (!cancelled) setFileExistsState('error');
    });
    return () => { cancelled = true; };
  }, [adapterPath, bridge]);

  const handleCreate = async () => {
    setIsCreating(true);
    setCreateError(null);
    try {
      await bridge.writeFile(adapterPath, snippet);
      update({ scaffoldDone: true, adapterFilePath: adapterPath, overwriteConfirmed: true });
    } catch (err) {
      setCreateError((err as Error).message ?? 'Unknown error');
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 12 }}>

      {/* File path */}
      <div>
        <label
          htmlFor="ml-adapter-path"
          style={{ display: 'block', fontSize: 11, fontWeight: 600,
            color: 'var(--ws-text-secondary)', marginBottom: 4,
            textTransform: 'uppercase', letterSpacing: '0.06em' }}
        >
          Adapter file path
        </label>
        <input
          id="ml-adapter-path"
          type="text"
          value={adapterPath}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
            update({ adapterFilePath: e.target.value, scaffoldDone: false })
          }
          style={{
            width: '100%', padding: '5px 8px', fontSize: 11,
            borderRadius: 5, border: '1px solid rgba(255,255,255,0.12)',
            background: 'rgba(255,255,255,0.04)', color: 'var(--ws-text)',
            outline: 'none', boxSizing: 'border-box', fontFamily: 'monospace',
          }}
        />
      </div>

      {/* Existence check status */}
      {fileExistsState === 'exists' && !f.overwriteConfirmed && (
        <div style={{
          padding: '8px 10px', borderRadius: 6, fontSize: 11,
          background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.3)',
          color: '#f59e0b',
        }}>
          ⚠ A file already exists at this path.{' '}
          <button type="button" onClick={() => update({ overwriteConfirmed: true })}
            style={{ color: '#f59e0b', fontWeight: 700, background: 'none',
              border: 'none', cursor: 'pointer', padding: 0, fontSize: 11 }}
          >
            Confirm overwrite
          </button>
        </div>
      )}

      {/* Code preview */}
      <div>
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-secondary)',
          marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Preview
        </div>
        <pre className={sp.expCodeBlock}
          style={{ fontSize: 10, maxHeight: 180, overflowY: 'auto', margin: 0 }}>
          <code>{snippet}</code>
        </pre>
      </div>

      {/* Create button */}
      {f.scaffoldDone ? (
        <div style={{ fontSize: 12, color: '#22c55e', fontWeight: 500 }}>
          ✓ File created at <code style={{ fontSize: 10 }}>{adapterPath}</code>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleCreate}
          disabled={
            isCreating ||
            !bridge.ready ||
            (fileExistsState === 'exists' && !f.overwriteConfirmed) ||
            fileExistsState === 'checking'
          }
          style={{
            padding: '7px 12px', fontSize: 12, fontWeight: 600,
            borderRadius: 6, border: 'none',
            background: bridge.ready ? '#7C6FF7' : 'rgba(255,255,255,0.08)',
            color: bridge.ready ? '#fff' : 'var(--ws-text-secondary)',
            cursor: bridge.ready ? 'pointer' : 'not-allowed',
            opacity: isCreating ? 0.6 : 1,
          }}
        >
          {isCreating ? 'Creating…' : '⟨/⟩ Create adapter file'}
        </button>
      )}

      {createError && (
        <div style={{ fontSize: 11, color: 'var(--ws-accent-error, #ef4444)' }}>
          Error: {createError}
        </div>
      )}

      {!bridge.ready && (
        <div style={{ fontSize: 11, color: 'var(--ws-text-secondary)' }}>
          Start your kernel to write files to your workspace.
        </div>
      )}
    </div>
  );
}
