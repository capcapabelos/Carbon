// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/map/MapArtifactTopBar.tsx
//
// "Saved map" top bar — shown once a map artifact is open. Mirrors the
// Pipelines/Dashboards artifact chrome: app icon + breadcrumb path (+ star)
// then the File/Help menu bar, with Save + Share on the right. File ▸
// Rename / Move / Move-to-trash use the shared artifact hooks + modals,
// exactly like every other app's top bar.
// ═══════════════════════════════════════════════════════════════════
'use client';

import { useState } from 'react';
import AppTopBar, { TopBarButton } from '@/components/workspace/shared/AppTopBar';
import ArtifactBreadcrumb from '@/components/workspace/shared/ArtifactBreadcrumb';
import AppMenuBar from '@/components/workspace/shared/AppMenuBar';
import FavoriteStar from '@/components/workspace/shared/FavoriteStar';
import InlineRename from '@/components/workspace/shared/InlineRename';
import ShareResourceModal from '@/components/workspace/shared/ShareResourceModal';
import MoveArtifactModal from '@/components/workspace/shared/MoveArtifactModal';
import ConfirmDialog from '@/components/workspace/shared/ConfirmDialog';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { useArtifactFavorite } from '@/lib/projects/useArtifactFavorite';
import { useArtifactTrash } from '@/lib/projects/useArtifactTrash';
import { checkArtifactNameAvailable } from '@/lib/projects/nameAvailability';
import styles from './map.module.css';

// The Map application's identity. Inlined to avoid a circular import with
// MapTab (which imports this component).
const MAP_ICON = 'path-search';
const MAP_COLOR = '#15803d';

interface Props {
  userId: string;
  fileId: string;
  name: string;
  onBack: () => void;
  onNew: () => void;
  onRenamed: (name: string) => void;
  onOpenInFiles: (projectId: string, folderId?: string | null) => void;
  onSave: () => void;
}

export default function MapArtifactTopBar({ userId, fileId, name, onBack, onNew, onRenamed, onOpenInFiles, onSave }: Props) {
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'trash' | 'restore' | null>(null);
  const fav = useArtifactFavorite(fileId);
  const trash = useArtifactTrash(fileId);

  // Persist the rename; throw to keep the inline editor open on failure.
  const handleRename = async (next: string) => {
    const res = await fetch('/api/projects', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: fileId, type: 'file', updates: { name: next } }),
    });
    if (res.status === 409) throw new Error('A map with that name already exists here.');
    if (!res.ok) throw new Error('Rename failed');
    onRenamed(next);
  };

  return (
    <>
      <AppTopBar
        icon={MAP_ICON}
        iconColor={MAP_COLOR}
        onIconClick={onBack}
        content={
          <>
            <ArtifactBreadcrumb
              fileId={fileId}
              name={name}
              fallbackRoot="Map"
              onOpenInFiles={onOpenInFiles}
              onRootClick={onBack}
              onLeafDoubleClick={() => setRenaming(true)}
              renameNode={renaming ? (
                <InlineRename
                  value={name}
                  onSubmit={handleRename}
                  onClose={() => setRenaming(false)}
                  checkAvailability={(n) => checkArtifactNameAvailable(fileId, n)}
                  width={220}
                />
              ) : undefined}
              trailing={<FavoriteStar pinned={fav.pinned} onToggle={fav.toggle} size={14} />}
            />
            <span className={styles.artDivider} />
            <AppMenuBar
              resourceNoun="map"
              pathLabel={`Map / ${name}`}
              fileId={fileId}
              onNew={onNew}
              onOpen={onBack}
              onRename={() => setRenaming(true)}
              onMove={() => setMoving(true)}
              onShare={() => setSharing(true)}
              favorite={fav.pinned}
              onToggleFavorite={fav.toggle}
              trashed={trash.trashed}
              onTrash={() => setConfirmAction('trash')}
              onRestore={() => setConfirmAction('restore')}
            />
            <div className={styles.artRowRight}>
              <TopBarButton variant="primary" onClick={onSave}>Save</TopBarButton>
              <button type="button" className={styles.artShareBtn} onClick={() => setSharing(true)}>
                {renderIconByName('people', 14, 'currentColor')} Share
              </button>
            </div>
          </>
        }
      />

      {sharing && <ShareResourceModal fileId={fileId} name={name} fileType="map" onClose={() => setSharing(false)} />}
      {moving && <MoveArtifactModal userId={userId} fileId={fileId} name={name} fileType="map" onClose={() => setMoving(false)} />}
      {confirmAction === 'trash' && (
        <ConfirmDialog
          icon="warning-sign"
          iconColor="#d9822b"
          title={<>Move <strong>{name}</strong> to trash?</>}
          body="You will be able to restore it later from this menu."
          confirmLabel="Move to trash"
          onConfirm={async () => { await trash.trash(); setConfirmAction(null); onBack(); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {confirmAction === 'restore' && (
        <ConfirmDialog
          title={<>Restore <strong>{name}</strong> from the trash?</>}
          confirmLabel="Restore"
          onConfirm={async () => { await trash.restore(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </>
  );
}
