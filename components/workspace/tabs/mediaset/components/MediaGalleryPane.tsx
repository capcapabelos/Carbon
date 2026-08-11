// components/workspace/tabs/mediaset/components/MediaGalleryPane.tsx
// Media-set right pane: grid/table view toggle, thumbnail grid (or a plain
// file table), drag-and-drop empty state. Lightbox is opened by the
// orchestrator (owns lightboxIndex) — this pane only reports which index
// was clicked via onPreview.
'use client';

import { useRef, useState } from 'react';
import { IconButton, Tag } from '@carbon/react';
import { Grid, DataTable as TableIcon } from '@carbon/icons-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import MediaThumbnail from '../MediaThumbnail';
import { resolveMedia } from '@/lib/media/mediaTypes';
import type { ManifestItem } from '../shared';
import styles from '../dataAssetView.module.css';

const COLUMNS = [
  { name: 'media_reference', type: 'string' },
  { name: 'media_item_rid', type: 'string' },
  { name: 'timestamp', type: 'timestamp' },
  { name: 'path', type: 'string' },
];

interface MediaGalleryPaneProps {
  icon: string;
  noun: string;
  items: ManifestItem[];
  loading: boolean;
  error: string | null;
  datasetId: string | null;
  viewMode: 'grid' | 'table';
  onViewModeChange: (mode: 'grid' | 'table') => void;
  onPreview: (index: number) => void;
  onFiles: (files: FileList | File[]) => void;
}

export default function MediaGalleryPane({
  icon, noun, items, loading, error, datasetId, viewMode, onViewModeChange, onPreview, onFiles,
}: MediaGalleryPaneProps) {
  return (
    <>
      <header className={styles.galleryHeader}>
        <Tag type="gray" size="sm" renderIcon={() => renderIconByName(icon, 13, 'currentColor')}>
          {items.length} {items.length === 1 ? 'item' : 'items'}
        </Tag>
        <span className={styles.gridHeaderSpacer} />
        <IconButton kind={viewMode === 'grid' ? 'primary' : 'ghost'} size="sm" label="Gallery view" onClick={() => onViewModeChange('grid')}>
          <Grid size={16} />
        </IconButton>
        <IconButton kind={viewMode === 'table' ? 'primary' : 'ghost'} size="sm" label="Table view" onClick={() => onViewModeChange('table')}>
          <TableIcon size={16} />
        </IconButton>
      </header>

      <div className={styles.galleryBody}>
        {loading ? (
          <div className={styles.gridEmptyState}>Loading media set…</div>
        ) : error ? (
          <div className={styles.gridEmptyState}>{renderIconByName(icon, 28, 'var(--cds-icon-disabled)')}<div>{error}</div></div>
        ) : items.length === 0 ? (
          <EmptyMediaState icon={icon} noun={noun} onFiles={onFiles} />
        ) : viewMode === 'grid' ? (
          <div className={styles.galleryGrid}>
            {items.map((it, i) => {
              const media = resolveMedia({ mimeType: it.mimeType, path: it.path });
              const src = datasetId && it.mediaItemRid
                ? `/api/projects/media-set/item?datasetId=${encodeURIComponent(datasetId)}&rid=${encodeURIComponent(it.mediaItemRid)}`
                : '';
              return (
                <div key={i} role="button" tabIndex={0} className={styles.galleryCard}
                  onClick={() => onPreview(i)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPreview(i); } }}
                >
                  <div className={styles.galleryThumb}>
                    <MediaThumbnail src={src} kind={media.previewKind} icon={media.icon} color={media.color} format={media.format} label={media.label} name={it.path} size={150} />
                  </div>
                  <span className={styles.galleryCardLabel} title={it.path}>{it.path}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <table className={styles.plainTable}>
            <thead>
              <tr>
                <th>#</th>
                {COLUMNS.map((c) => <th key={c.name}>{c.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {items.map((it, idx) => (
                <tr key={idx}>
                  <td className={styles.plainTableMuted}>{idx + 1}</td>
                  <td>{it.mimeType}</td>
                  <td>{it.mediaItemRid}</td>
                  <td>{it.timestamp}</td>
                  <td>{it.path}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function EmptyMediaState({ icon, noun, onFiles }: { icon: string; noun: string; onFiles: (files: FileList | File[]) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  return (
    <div className={styles.emptyMediaState}>
      {renderIconByName(icon, 36, 'var(--cds-icon-disabled)')}
      <div className={styles.emptyMediaTextWrap}>
        <div className={styles.emptyMediaTitle}>Empty {noun}</div>
        <div className={styles.emptyMediaSubtitle}>Start by adding data.</div>
      </div>
      <div
        className={`${styles.dropZone} ${dragging ? styles.dropZoneActive : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragEnter={(e) => { e.preventDefault(); depth.current += 1; setDragging(true); }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={(e) => { e.preventDefault(); depth.current -= 1; if (depth.current <= 0) { depth.current = 0; setDragging(false); } }}
        onDrop={(e) => {
          e.preventDefault(); depth.current = 0; setDragging(false);
          if (e.dataTransfer.files?.length) onFiles(e.dataTransfer.files);
        }}
      >
        Drop files here or <span className={styles.dropZoneLink}>choose from your computer.</span>
        <input ref={inputRef} type="file" multiple className={styles.hiddenInput}
          onChange={(e) => { if (e.target.files?.length) onFiles(e.target.files); e.target.value = ''; }}
        />
      </div>
    </div>
  );
}
