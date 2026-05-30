// components/workspace/tabs/jupyter/side-panel/PublishSidebar.tsx
//
// PublishSidebar — third step of the create-model flow, rendered
// in-place inside the ML side panel. Calques Foundry's "Publish a new
// model" view with 3 sub-sections:
//
//   1. Install required packages   (runnable bash snippet)
//   2. Develop your model adapter  (open the generated <alias>_adapter.py)
//   3. Publish your model          (Python snippet that imports + publishes)
//
// Snippet generation maps `alias` to the file name (`<alias>_adapter.py`),
// the adapter class (`<TitleCase(alias)>Adapter`), and the model name
// (`ModelOutput`/registry key). The publish snippet targets our real
// SDK path — `from node._ml.publish import publish` — not the M4
// wizard's drifted symbols.

'use client';

import React, { useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { openFileInLab } from '@/lib/jupyter/lab-bridge';
import s from './mlPanel.module.css';
import type { HubBridge } from './hooks/useHubBridge';

interface Props {
  modelName: string;
  alias: string;
  /** Adapter kind. 'upload' keeps the 3-step publish-from-cell flow;
   *  'external' shows the import-from-Studio guidance — external
   *  adapters are registered through Studio, not publish(). */
  kind: 'upload' | 'external';
  bridge: HubBridge;
  onBack: () => void;
  onDone: () => void;
}

const INSTALL_SNIPPET = 'pip install "node-sdk>=0.1.0"';

function titleCase(s: string): string {
  return s.length === 0 ? '' : s.charAt(0).toUpperCase() + s.slice(1);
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

export default function PublishSidebar({ modelName, alias, kind, bridge, onBack, onDone }: Props) {
  const fileName = `${alias}_adapter.py`;
  const publishSnippet = useMemo(
    () => buildPublishSnippet(alias, modelName),
    [alias, modelName],
  );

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

  const handleOpenAdapterFile = useCallback(() => {
    openFileInLab({ path: fileName });
    toast.info(`Opening ${fileName}…`, { duration: 1500 });
  }, [fileName]);

  // External adapters have no local artifact to serialize and publish()
  // raises for them — they are registered through Studio's headless
  // Import flow. The notebook's job ends at building the adapter, so this
  // step guides the user to Studio rather than offering a publish cell.
  if (kind === 'external') {
    return (
      <div className={s.root}>
        <div className={s.cmStepHeader}>
          <button type="button" className={s.cmBackBtn} onClick={onBack}>
            <ChevronLeft /> Back
          </button>
        </div>

        <div className={`${s.cmBody} ${s.cmPublishBody}`}>
          <div className={s.cmPublishTitleRow}>
            <h3 className={s.cmStepTitle}>Your external adapter is ready</h3>
            <button
              type="button"
              className={s.cmShareBtn}
              aria-label="Share import flow"
              title="Open in new tab"
            >
              <ShareIcon />
            </button>
          </div>

          <section className={s.cmPubStep}>
            <h4 className={s.cmPubStepTitle}>Import from Training Studio</h4>
            <p className={s.cmPubText}>
              Your external adapter lives in{' '}
              <button
                type="button"
                className={s.cmInlineCodeBtn}
                onClick={handleOpenAdapterFile}
                title="Open in JupyterLab"
              >
                {fileName}
              </button>
              . Fill in the endpoint URL and auth in{' '}
              <code className={s.cmInlineCode}>extract_config()</code>, then open{' '}
              <strong>Training Studio</strong> and import this file to register and
              deploy <strong>{modelName}</strong>.
            </p>
            <p className={s.cmPubText}>
              External adapters don&rsquo;t publish from a cell — there&rsquo;s no
              local artifact to upload. Studio reads{' '}
              <code className={s.cmInlineCode}>extract_config()</code> headless and
              handles registration. See the{' '}
              <a href="#" className={s.cmPubLink} onClick={(e) => e.preventDefault()}>
                documentation
              </a>
              {' '}to learn more.
            </p>
          </section>

          <div className={s.cmStepFooter}>
            <button type="button" className={s.cmPrimaryBtn} onClick={onDone}>
              Done
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={s.root}>
      <div className={s.cmStepHeader}>
        <button type="button" className={s.cmBackBtn} onClick={onBack}>
          <ChevronLeft /> Back
        </button>
      </div>

      <div className={`${s.cmBody} ${s.cmPublishBody}`}>
        <div className={s.cmPublishTitleRow}>
          <h3 className={s.cmStepTitle}>Publish a new model</h3>
          <button
            type="button"
            className={s.cmShareBtn}
            aria-label="Share publish flow"
            title="Open in new tab"
          >
            <ShareIcon />
          </button>
        </div>

        {/* Step 1 — Install */}
        <section className={s.cmPubStep}>
          <h4 className={s.cmPubStepTitle}>Step 1: Install required packages</h4>
          <div className={s.cmCodeCard}>
            <div className={s.cmCodeCardHeader}>
              <span className={s.cmCodeCardTitle}>Install node-sdk</span>
              <div className={s.cmCodeCardActions}>
                <button
                  type="button"
                  className={s.cmIconBtn}
                  aria-label="Send install command to active cell"
                  title={bridge.ready ? 'Send to active cell' : 'Start your kernel first'}
                  onClick={() => sendToActiveCell(INSTALL_SNIPPET, 'Install command')}
                >
                  <PlayIcon />
                </button>
                <button
                  type="button"
                  className={s.cmIconBtn}
                  aria-label="Copy install command"
                  title="Copy"
                  onClick={() => copy(INSTALL_SNIPPET, 'Install command')}
                >
                  <ClipboardIcon />
                </button>
              </div>
            </div>
            <pre className={s.cmCodeBlock}>{INSTALL_SNIPPET}</pre>
          </div>
        </section>

        {/* Step 2 — Adapter file */}
        <section className={s.cmPubStep}>
          <h4 className={s.cmPubStepTitle}>Step 2: Develop your model adapter</h4>
          <p className={s.cmPubText}>
            Open the generated file{' '}
            <button
              type="button"
              className={s.cmInlineCodeBtn}
              onClick={handleOpenAdapterFile}
              title="Open in JupyterLab"
            >
              {fileName}
            </button>
            {' '}to develop your model adapter. See the{' '}
            <a
              href="#"
              className={s.cmPubLink}
              onClick={(e) => e.preventDefault()}
            >
              documentation
            </a>
            {' '}to learn more about developing model adapters.
          </p>
        </section>

        {/* Step 3 — Publish snippet */}
        <section className={s.cmPubStep}>
          <h4 className={s.cmPubStepTitle}>Step 3: Publish your model</h4>
          <div className={s.cmCodeCard}>
            <div className={s.cmCodeCardHeader}>
              <span className={s.cmCodeCardTitle}>Publish {modelName}</span>
              <div className={s.cmCodeCardActions}>
                <button
                  type="button"
                  className={s.cmIconBtn}
                  aria-label="Send publish snippet to active cell"
                  title={bridge.ready ? 'Send to active cell' : 'Start your kernel first'}
                  onClick={() => sendToActiveCell(publishSnippet, 'Publish snippet')}
                >
                  <PlusInBoxIcon />
                </button>
                <button
                  type="button"
                  className={s.cmIconBtn}
                  aria-label="Copy publish snippet"
                  title="Copy"
                  onClick={() => copy(publishSnippet, 'Publish snippet')}
                >
                  <ClipboardIcon />
                </button>
              </div>
            </div>
            <pre className={s.cmCodeBlock}>
              <PythonHighlight code={publishSnippet} />
            </pre>
          </div>
        </section>

        <div className={s.cmStepFooter}>
          <button type="button" className={s.cmPrimaryBtn} onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// Lightweight Python syntax highlighter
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

function ChevronLeft() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 4L6 8l4 4" />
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

function PlusInBoxIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
      <path d="M8 5.5v5M5.5 8h5" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3h4v4M6 10l7-7M11 9v3.5a.5.5 0 0 1-.5.5h-7a.5.5 0 0 1-.5-.5v-7a.5.5 0 0 1 .5-.5H7" />
    </svg>
  );
}
