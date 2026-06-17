// components/workspace/tabs/projects/UploadFilesModal.tsx
// "Upload files" modal — a drag-and-drop zone + "choose from your computer".
// Replaces the bare file-picker click for the +New › Upload files action.
//
// Two modes:
//   · default (Project & Files) — picking files hands them straight to
//     `onFiles`; the parent uploads them to the current folder.
//   · `staged` (Pipeline Builder) — picked files are held in the modal so the
//     user can review the list and pick a destination kind (media set /
//     unstructured dataset) before confirming with Next. Used where the upload
//     lives inside the pipeline artifact rather than the project filesystem.

'use client';

import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import MediaSetConfigView from './MediaSetConfigView';

const overlay: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(17,20,24,.45)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
};
const card: React.CSSProperties = {
  width: 560, maxWidth: 'calc(100vw - 32px)', background: 'var(--ws-bg-elevated)',
  border: '1px solid var(--ws-border)', borderRadius: 4, boxShadow: '0 12px 40px rgba(0,0,0,.28)',
  display: 'flex', flexDirection: 'column', fontFamily: 'inherit',
};
const header: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 9, padding: '10px 16px',
  borderBottom: '1px solid var(--ws-border-subtle)',
};
const titleText: React.CSSProperties = { fontSize: 15, fontWeight: 600, color: 'var(--ws-text)', flex: 1 };
const closeBtn: React.CSSProperties = {
  width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  border: 'none', background: 'none', color: 'var(--ws-text-tertiary)', cursor: 'pointer', borderRadius: 3,
};
const body: React.CSSProperties = { padding: 16 };
const linkText: React.CSSProperties = { color: '#2d72d2', fontWeight: 500, cursor: 'pointer' };

const fileList: React.CSSProperties = { marginTop: 12, display: 'flex', flexDirection: 'column' };
const fileRow: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 9, padding: '9px 2px',
  borderTop: '1px solid var(--ws-border-subtle)',
};
const fileName: React.CSSProperties = {
  flex: 1, fontSize: 13, color: 'var(--ws-text)',
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};
const fileSize: React.CSSProperties = { fontSize: 12, color: 'var(--ws-text-tertiary)', flexShrink: 0 };
const fileRemove: React.CSSProperties = {
  width: 22, height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  border: 'none', background: 'none', color: 'var(--ws-text-tertiary)', cursor: 'pointer', borderRadius: 3, flexShrink: 0,
};

const optionsGroup: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 14, marginTop: 16 };
const optionRow: React.CSSProperties = { display: 'flex', gap: 10, cursor: 'pointer', alignItems: 'flex-start' };
const optionTitle: React.CSSProperties = { fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' };
const optionDesc: React.CSSProperties = { fontSize: 12.5, color: 'var(--ws-text-secondary)', marginTop: 2, lineHeight: 1.45 };
const docLink: React.CSSProperties = { color: '#2d72d2', fontWeight: 500, cursor: 'pointer', textDecoration: 'none' };

const footer: React.CSSProperties = {
  display: 'flex', justifyContent: 'flex-end', padding: '10px 16px',
  borderTop: '1px solid var(--ws-border-subtle)', background: 'var(--ws-bg)',
  borderBottomLeftRadius: 4, borderBottomRightRadius: 4,
};
const nextBtn: React.CSSProperties = {
  padding: '7px 18px', fontSize: 13, fontWeight: 600, color: '#fff',
  background: '#2d72d2', border: 'none', borderRadius: 3, cursor: 'pointer',
};

type DatasetKind = 'media-set' | 'unstructured';
// Import-into-an-existing-dataset modes (Foundry parity).
//   · update   → same-name files overridden, new names added (UPDATE txn)
//   · snapshot → dataset content entirely replaced (SNAPSHOT txn)
type ImportType = 'update' | 'snapshot';

const IMPORT_OPTIONS: { id: ImportType; title: string; desc: string }[] = [
  {
    id: 'update',
    title: 'Add/update file(s)',
    desc: 'Files with the same name will be overridden, files with new names will be added to the existing file collection. This will create an UPDATE transaction.',
  },
  {
    id: 'snapshot',
    title: 'Replace all content with new file(s)',
    desc: 'The content of the dataset will be entirely replaced with uploaded files and a new schema will be inferred if possible. This will create a SNAPSHOT transaction.',
  },
];

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(2)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export default function UploadFilesModal({
  onCancel, onFiles, staged = false, onStagedUpload, importMode = false, onStagedImport,
}: {
  onCancel: () => void;
  onFiles: (files: FileList | File[]) => void;
  /** Pipeline Builder flow: hold picked files for review + a destination-kind
   *  step, confirmed with Next. Default (Project & Files) hands files off on
   *  pick. */
  staged?: boolean;
  /** Pipeline Builder flow: called when the user confirms the upload. `kind`
   *  discriminates the artifact spawned — a media set (with its schema summary)
   *  or an unstructured dataset (schema parsed from the file, or "No schema"). */
  onStagedUpload?: (payload: { files: File[]; kind: DatasetKind; schemaLabel?: string; multimodal?: boolean }) => void;
  /** Import-into-an-existing-dataset flow: the review step offers the import
   *  TYPE (Add/update vs Replace all) instead of the destination kind. Implies
   *  `staged`. Confirmed via `onStagedImport`. */
  importMode?: boolean;
  onStagedImport?: (payload: { files: File[]; importType: ImportType }) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [pending, setPending] = useState<File[]>([]);
  const [kind, setKind] = useState<DatasetKind>('media-set');
  const [importType, setImportType] = useState<ImportType>('update');
  // Staged flow sub-step: file picker + kind options → media-set config.
  const [step, setStep] = useState<'pick' | 'configure'>('pick');

  const dropZone: React.CSSProperties = {
    border: `1.5px dashed ${dragging ? '#2d72d2' : 'var(--ws-border-strong)'}`,
    borderRadius: 6,
    background: dragging ? 'rgba(45,114,210,.06)' : 'var(--ws-bg)',
    padding: '40px 20px',
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
    textAlign: 'center', transition: 'border-color .12s, background .12s',
  };

  const pick = () => inputRef.current?.click();

  // Default mode hands files straight to the parent; staged mode accumulates
  // them for the review + kind step.
  const receive = (files: FileList | File[]) => {
    if (staged) setPending((prev) => [...prev, ...Array.from(files)]);
    else onFiles(files);
  };

  const showStaged = staged && pending.length > 0;

  return createPortal(
    <div style={overlay} onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div style={card} role="dialog" aria-modal="true" aria-label="Upload files">
        <div style={header}>
          {renderIconByName(step === 'configure' ? 'properties' : 'cloud-upload', 16, 'var(--ws-text-secondary)')}
          <span style={titleText}>{step === 'configure' ? 'Configure upload…' : 'Upload files'}</span>
          <button style={closeBtn} onClick={onCancel} aria-label="Close">
            {renderIconByName('cross', 15, 'currentColor')}
          </button>
        </div>

        {step === 'configure' ? (
          <MediaSetConfigView
            files={pending}
            onBack={() => setStep('pick')}
            onUpload={(cfg) => onStagedUpload?.({ files: pending, kind: 'media-set', ...cfg })}
          />
        ) : (
        <>
        <div style={body}>
          <div
            style={dropZone}
            onClick={pick}
            onDragEnter={(e) => { e.preventDefault(); dragDepth.current += 1; setDragging(true); }}
            onDragOver={(e) => { e.preventDefault(); }}
            onDragLeave={(e) => { e.preventDefault(); dragDepth.current -= 1; if (dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false); } }}
            onDrop={(e) => {
              e.preventDefault();
              dragDepth.current = 0;
              setDragging(false);
              if (e.dataTransfer.files?.length) receive(e.dataTransfer.files);
            }}
          >
            {renderIconByName('cloud-upload', 46, 'var(--ws-text-quaternary)')}
            <div style={{ fontSize: 14, color: 'var(--ws-text-secondary)' }}>
              Drop files here or{' '}
              <span style={linkText} onClick={(e) => { e.stopPropagation(); pick(); }}>choose from your computer</span>
            </div>
          </div>
          <input
            ref={inputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => { if (e.target.files?.length) receive(e.target.files); e.target.value = ''; }}
          />

          {showStaged && (
            <>
              <div style={fileList}>
                {pending.map((file, i) => (
                  <div key={`${file.name}-${i}`} style={fileRow}>
                    {renderIconByName('document', 16, 'var(--ws-text-tertiary)')}
                    <span style={fileName}>{file.name}</span>
                    <span style={fileSize}>{humanSize(file.size)}</span>
                    <button
                      style={fileRemove}
                      aria-label={`Remove ${file.name}`}
                      onClick={() => setPending((prev) => prev.filter((_, idx) => idx !== i))}
                    >
                      {renderIconByName('cross', 14, 'currentColor')}
                    </button>
                  </div>
                ))}
              </div>

              {importMode ? (
                <div style={optionsGroup}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)' }}>Select import type</div>
                  {IMPORT_OPTIONS.map((opt) => (
                    <label key={opt.id} style={optionRow}>
                      <input
                        type="radio"
                        name="upload-import-type"
                        checked={importType === opt.id}
                        onChange={() => setImportType(opt.id)}
                        style={{ marginTop: 2, accentColor: '#2d72d2' }}
                      />
                      <div>
                        <div style={optionTitle}>{opt.title}</div>
                        <div style={optionDesc}>{opt.desc}</div>
                      </div>
                    </label>
                  ))}
                </div>
              ) : (
                <div style={optionsGroup}>
                  <label style={optionRow}>
                    <input
                      type="radio"
                      name="upload-dataset-kind"
                      checked={kind === 'media-set'}
                      onChange={() => setKind('media-set')}
                      style={{ marginTop: 2, accentColor: '#2d72d2' }}
                    />
                    <div>
                      <div style={optionTitle}>Upload to a new media set (recommended)</div>
                      <div style={optionDesc}>
                        Media sets enable media-specific capabilities for media files (e.g. audio,
                        imagery, video, and documents). <a href="#" style={docLink} onClick={(e) => e.preventDefault()}>Documentation&nbsp;↗</a>
                      </div>
                    </div>
                  </label>

                  <label style={optionRow}>
                    <input
                      type="radio"
                      name="upload-dataset-kind"
                      checked={kind === 'unstructured'}
                      onChange={() => setKind('unstructured')}
                      style={{ marginTop: 2, accentColor: '#2d72d2' }}
                    />
                    <div>
                      <div style={optionTitle}>Upload to a new unstructured dataset</div>
                      <div style={optionDesc}>
                        Unstructured datasets can store arbitrary files for processing and analysis.
                        Structured data can be extracted from unstructured datasets using Pipeline
                        Builder or Transforms. <a href="#" style={docLink} onClick={(e) => e.preventDefault()}>Documentation&nbsp;↗</a>
                      </div>
                    </div>
                  </label>
                </div>
              )}
            </>
          )}
        </div>

        {showStaged && (
          <div style={footer}>
            <button
              style={nextBtn}
              onClick={() => {
                // Import-into-existing-dataset: confirm with the chosen import type.
                if (importMode) { onStagedImport?.({ files: pending, importType }); return; }
                // A media set has a Schema/Format config step; an unstructured
                // dataset spawns straight onto the canvas (schema is whatever
                // the file carries, or "No schema").
                if (kind === 'media-set') setStep('configure');
                else onStagedUpload?.({ files: pending, kind: 'unstructured' });
              }}
            >
              {importMode ? 'Import' : (kind === 'media-set' ? 'Next…' : 'Upload')}
            </button>
          </div>
        )}
        </>
        )}
      </div>
    </div>,
    document.body,
  );
}
