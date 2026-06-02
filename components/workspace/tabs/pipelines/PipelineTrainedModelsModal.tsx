'use client';

// components/workspace/tabs/pipelines/PipelineTrainedModelsModal.tsx
// ═══════════════════════════════════════════════════════════════════
// "Trained models" modal — the management surface behind the model
// select prompt's "Import a model" link. Lists the workspace's
// registered models (rich metadata from the ML tables) and lets the
// user bring new ones in from Project & Files via the shared
// FileBrowserModal (registers an ml_registered_models row, mirroring
// the Jupyter ML panel's import). Models listed here are what the
// select prompt's dropdown offers for dropping onto the canvas.
// ═══════════════════════════════════════════════════════════════════

import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import FileBrowserModal, { type BrowsedItem } from '../modelmanager/FileBrowserModal';
import type { ImportableModel } from './PipelineModelSelectPrompt';
import styles from './pipelineTrainedModelsModal.module.css';

const MODEL_COLOR = '#8B5CF6';

interface Props {
  models: ImportableModel[];
  userId: string;
  onClose: () => void;
  /** Called with the resolved model after a successful import so the
   *  parent appends it to the imported set (dropdown + this list). */
  onImported: (model: ImportableModel) => void;
}

export default function PipelineTrainedModelsModal({
  models, userId, onClose, onImported,
}: Props) {
  const [query, setQuery] = useState('');
  const [browserOpen, setBrowserOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return models;
    return models.filter((m) => m.displayName.toLowerCase().includes(q));
  }, [models, query]);

  // Resolve the picked Project & Files model to its registered trained
  // model. The usable INPUT SIGNATURE lives in a trained version
  // (ml_model_versions.signature) — NOT in the bare ml_registered_models
  // row — so a name-only registration would land an input-less node.
  // The app's canonical mapping (project_file → registry) is BY NAME
  // (see ProjectDetailView: opens Studio with mlModelName=file.name), so
  // we GET /api/ml/models/<name> and require a version (or latest run)
  // that actually declares inputs. A shell with no trained version is
  // rejected with a clear reason rather than dropped as a no-input node.
  const handleImportConfirm = async (items: BrowsedItem[]) => {
    const picked = items[0];
    setBrowserOpen(false);
    if (!picked) return;
    setError(null);
    setImporting(true);
    try {
      const g = await fetch(`/api/ml/models/${encodeURIComponent(picked.name)}`, { cache: 'no-store' });
      if (g.status === 404) {
        setError(`"${picked.name}" isn't a registered trained model yet — train or publish it first.`);
        return;
      }
      if (!g.ok) {
        setError(`Lookup failed (HTTP ${g.status}).`);
        return;
      }
      const gj = await g.json();
      const model = gj?.model as { id: string; name: string } | undefined;
      const versions: any[] = Array.isArray(gj?.versions) ? gj.versions : [];
      const aliases: any[] = Array.isArray(gj?.aliases) ? gj.aliases : [];
      const latestRunInputs: any[] = Array.isArray(gj?.latestRunInputs) ? gj.latestRunInputs : [];

      if (!model?.id) {
        setError('Could not resolve the imported model.');
        return;
      }

      // A model is usable only if SOME version carries a signature with
      // inputs, or a succeeded run exposes a dataset-derived schema —
      // exactly what PipelineModelInputsView falls back to.
      const hasVersionInputs = versions.some(
        (v) => Array.isArray(v?.signature?.inputs) && v.signature.inputs.length > 0,
      );
      const hasInputs = hasVersionInputs || latestRunInputs.length > 0;
      if (!hasInputs) {
        setError(`"${model.name}" has no trained version with inputs yet — train or publish it first.`);
        return;
      }

      const a = aliases?.[0]?.alias;
      const alias = a ? String(a).replace(/^@/, '') : null;

      // Full Project & Files breadcrumb for the row subtitle. file_path
      // walks parent_id and returns segments root→leaf ending with the
      // file's OWN name — drop that last segment so we show the folder
      // path (the model name is already the row title). Best-effort:
      // falls back to the project name if the lookup fails.
      let path: string | null = picked.projectName ? `/${picked.projectName}` : null;
      try {
        const pr = await fetch(`/api/projects?scope=file_path&fileId=${encodeURIComponent(picked.id)}`, { cache: 'no-store' });
        if (pr.ok) {
          const pj = await pr.json();
          const segs: string[] = Array.isArray(pj?.segments) ? pj.segments : [];
          const folder = [pj?.space, pj?.projectName, ...segs.slice(0, -1)].filter(Boolean) as string[];
          if (folder.length) path = `/${folder.join('/')}`;
        }
      } catch { /* keep the project-name fallback */ }

      onImported({
        modelId: model.id,
        modelName: model.name,
        alias,
        displayName: picked.displayName ?? picked.name,
        path,
      });
    } catch (e: any) {
      setError(e?.message ?? 'Network error');
    } finally {
      setImporting(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div className={styles.overlay} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className={styles.modal} role="dialog" aria-modal="true" aria-label="Trained models">
          <div className={styles.header}>
            <span className={styles.headerTitle}>
              <span className={styles.headerIcon}>{renderIconByName('learning', 18, MODEL_COLOR)}</span>
              <h3 className={styles.title}>Trained models</h3>
            </span>
            <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>

          <p className={styles.subtitle}>
            Trained models can be used in Pipeline Builder to perform inference and transform data.
          </p>

          <div className={styles.banner}>
            <span className={styles.bannerIcon}>{renderIconByName('info-sign', 16, '#3b82f6')}</span>
            <span className={styles.bannerText}>
              Models auto-upgrade to the latest version on the current Pipeline Builder branch or
              configured fallback branches. <a className={styles.bannerLink} href="#" onClick={(e) => e.preventDefault()}>Learn more.</a>
            </span>
          </div>

          <div className={styles.toolbar}>
            <span className={styles.search}>
              <span className={styles.searchIcon}>{renderIconByName('search', 14, 'var(--ws-text-tertiary)')}</span>
              <input
                className={styles.searchInput}
                placeholder="Search models"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </span>
            <button
              type="button"
              className={styles.importBtn}
              onClick={() => { setError(null); setBrowserOpen(true); }}
              disabled={importing}
            >
              <span className={styles.importBtnIcon}>{renderIconByName('import', 14, 'currentColor')}</span>
              {importing ? 'Importing…' : 'Import model'}
            </button>
          </div>

          {error && <div className={styles.error}>{error}</div>}

          <div className={styles.list}>
            {filtered.length === 0 ? (
              <div className={styles.empty}>
                <span className={styles.emptyIcon}>{renderIconByName('learning', 28, 'var(--ws-text-tertiary)')}</span>
                <p className={styles.emptyTitle}>
                  {models.length === 0 ? 'No trained models yet' : 'No models match your search'}
                </p>
                {models.length === 0 && (
                  <p className={styles.emptyHint}>Import a model from your Project &amp; Files to use it here.</p>
                )}
              </div>
            ) : (
              filtered.map((m) => (
                <div key={m.modelId} className={styles.row}>
                  <span className={styles.rowIcon}>{renderIconByName('learning', 18, MODEL_COLOR)}</span>
                  <span className={styles.rowBody}>
                    <span className={styles.rowName}>{m.displayName}</span>
                    <span className={styles.rowPath}>
                      {m.path ?? (m.alias ? `@${m.alias}` : 'No deployment')}
                    </span>
                  </span>
                </div>
              ))
            )}
          </div>

          <div className={styles.footer}>
            <button type="button" className={styles.footerCloseBtn} onClick={onClose}>Close</button>
          </div>
        </div>
      </div>

      {browserOpen && (
        <FileBrowserModal
          userId={userId}
          mode="single"
          title="Import trained model"
          confirmLabel="Import"
          selectableTypes={['training_run', 'trained_model']}
          onConfirm={handleImportConfirm}
          onClose={() => setBrowserOpen(false)}
        />
      )}
    </>,
    document.body,
  );
}
