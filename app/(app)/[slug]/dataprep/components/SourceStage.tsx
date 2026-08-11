// app/(app)/[slug]/dataprep/components/SourceStage.tsx
// The Source artifact's dedicated Stage content — the first artifact to
// get bespoke UI instead of the generic field-schema form (see
// ArtifactInspector.tsx's CUSTOM_STAGES registry; more artifacts get their
// own stage component here as they're designed). Visual only: the dropzone
// only tracks file *names* locally to show the interaction working —
// nothing is uploaded anywhere.
//
// "Connect a new source" used to live here too, but that's now its own
// artifact (src-external -> FromSourceStage.tsx) — this stage only covers
// what's already inside Carbon's governed catalog.
//
// "Add data" opens a real catalog → schema → item browser in place, right
// here in the inspector — CatalogTree (the SQL Editor's own catalog rail)
// reused as-is rather than re-fetching/re-rendering the same tree a third
// time: it already talks to /api/dataspace/catalog and is built on Carbon
// tokens (unlike WarehouseCatalogSidebar, which paints with the legacy
// `--ws-*` shell tokens and would clash with the rest of this Carbon-only
// surface — see CatalogTree.tsx's own header comment for that history).
//
// The browser now checks tables instead of single-picking one — CatalogTree's
// own opt-in multi-select mode (selectedTableIds/onToggleTable, added
// alongside this change) — and "Pull dataset(s)" (pluralized off the count,
// not Cancel/Apply: Index Data doesn't need that footer, since pulling
// datasets isn't "configuring this node," it's an action that drops NEW
// 'dataset' nodes on the canvas, one per checked table, each stamped with
// its own real tier) replaces the old single "Selected: x" chip + implicit
// Apply. SourceStage is in ArtifactInspector's own SELF_FOOTERED_STAGES for
// exactly this reason — it renders this button itself instead.

'use client';

import { useEffect, useRef, useState } from 'react';
import { Search } from '@carbon/react';
import { Catalog, CloudUpload, ChevronRight, ChevronLeft, Close } from '@carbon/icons-react';
import CatalogTree, { type PickableTable } from '@/components/workspace/tabs/editor-carbon/CatalogTree';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

const PICKER_ITEMS = [
  { id: 'catalog', icon: Catalog, title: 'Add data', description: 'Browse Index Catalog' },
];

export default function SourceStage({ value, onChange, onPullDatasets }: CustomStageProps) {
  // Uploaded file names are this stage's own configuration; browsing/
  // search/the in-progress catalog selection are transient nav/draft state
  // (same treatment as every other stage's), not reported — a "pull" hands
  // its checked tables off as brand-new canvas nodes, so there's nothing
  // left here worth persisting once it's done.
  const [files, setFiles] = useState<string[]>(() => (Array.isArray(value?.files) ? (value.files as string[]) : []));
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [browsing, setBrowsing] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [pickedTables, setPickedTables] = useState<Map<string, PickableTable>>(new Map());

  useEffect(() => {
    onChange?.({ files });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files]);

  const addFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setFiles((prev) => [...prev, ...Array.from(list).map((f) => f.name)]);
  };

  const toggleTable = (table: PickableTable) => {
    setPickedTables((prev) => {
      const next = new Map(prev);
      if (next.has(table.id)) next.delete(table.id);
      else next.set(table.id, table);
      return next;
    });
  };

  const pulledCount = pickedTables.size;
  const pullDatasets = () => {
    if (pulledCount === 0) return;
    onPullDatasets?.(Array.from(pickedTables.values()));
    setPickedTables(new Map());
    setBrowsing(false);
  };

  if (browsing) {
    return (
      <div className={styles.catalogBrowse}>
        <div className={styles.catalogBrowseHeader}>
          <button
            type="button"
            className={styles.catalogBrowseBack}
            onClick={() => setBrowsing(false)}
            aria-label="Back to Add data"
          >
            <ChevronLeft size={16} />
          </button>
          <span className={styles.catalogBrowseTitle}>Index Catalog</span>
        </div>

        <div className={styles.catalogBrowseSearch}>
          <Search
            size="sm"
            labelText="Search catalog"
            placeholder="Search tables…"
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
          />
        </div>

        <CatalogTree
          searchTerm={catalogSearch}
          selectedTableIds={new Set(pickedTables.keys())}
          onToggleTable={toggleTable}
        />

        {pulledCount > 0 && (
          // Anchored to the inspector panel's own bottom edge, full width —
          // same `position: absolute; left: 0; right: 0; bottom: 0` .inspectorFooter
          // itself uses, not just floating inline under the tree. No chip
          // list above it any more (dropped — the button's own label
          // already carries the count).
          <button type="button" className={styles.catalogBrowsePullButton} onClick={pullDatasets}>
            Pull {pulledCount} dataset{pulledCount === 1 ? '' : 's'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={styles.sourceStage}>
      {PICKER_ITEMS.map((item) => (
        <button key={item.id} type="button" className={styles.pickerRow} onClick={() => setBrowsing(true)}>
          <span className={styles.pickerIcon}>
            <item.icon size={20} />
          </span>
          <span className={styles.pickerText}>
            <span className={styles.pickerTitle}>{item.title}</span>
            <span className={styles.pickerDesc}>{item.description}</span>
          </span>
          <ChevronRight size={16} className={styles.pickerChevron} />
        </button>
      ))}

      <div
        className={`${styles.dropzone} ${dragOver ? styles.dropzoneActive : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          addFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
      >
        <input ref={inputRef} type="file" multiple hidden onChange={(e) => addFiles(e.target.files)} />
        <span className={styles.dropzoneIcon}>
          <CloudUpload size={24} />
        </span>
        <p className={styles.dropzoneTitle}>Upload from your computer</p>
        <p className={styles.dropzoneHint}>Drag and drop files here, or click to browse</p>
      </div>

      {files.length > 0 && (
        <ul className={styles.fileList}>
          {files.map((name, i) => (
            <li key={`${name}-${i}`} className={styles.fileChip}>
              <span className={styles.fileChipName}>{name}</span>
              <button type="button" onClick={() => setFiles((prev) => prev.filter((_, idx) => idx !== i))} aria-label={`Remove ${name}`}>
                <Close size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
