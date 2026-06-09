// components/workspace/tabs/map/MapTab.tsx
// ═══════════════════════════════════════════════════════════════════
// Map — geospatial & geotemporal analysis application.
//
// Top-level workspace application, peer of Dashboards / Graphs /
// Pipelines. Lives at the same shell route as the others and is wired
// into WorkspaceShell via the 'map' TabType.
//
// Identity: path-search icon (Blueprint location group), forest-green
// accent (#15803d). The body is a full-screen interactive globe
// (GlobeView) — the empty base canvas. Data layers (objects, datasets,
// time window) land on top in later phases.
// ═══════════════════════════════════════════════════════════════════

'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useUser } from '@clerk/nextjs';
import { toast } from 'sonner';
import AppTopBar, { TopBarButton } from '@/components/workspace/shared/AppTopBar';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import SaveMapModal, { type SaveMapResult } from './SaveMapModal';
import MapArtifactTopBar from './MapArtifactTopBar';
import styles from './map.module.css';

export const MAP_ICON = 'path-search';
export const MAP_COLOR = '#15803d'; // forest green

// MapLibre touches `window` on import — load client-only, no SSR.
const GlobeView = dynamic(() => import('./GlobeView'), { ssr: false });

interface MapTabProps {
  deepState?: Record<string, any>;
}

export default function MapTab({ deepState }: MapTabProps) {
  const { user } = useUser();
  const ws = useWorkspace();
  const [saveOpen, setSaveOpen] = useState(false);
  // The map artifact currently open. Null = unsaved canvas ("Save new…" bar).
  const [savedMap, setSavedMap] = useState<SaveMapResult | null>(null);

  // Deep-link from Project & Files: clicking a map row opens this app with
  // { mapFileId, mapName, projectId } → switch to that artifact's chrome.
  const deepHandled = useRef(false);
  useEffect(() => {
    const id = deepState?.mapFileId;
    if (deepHandled.current || !id) return;
    deepHandled.current = true;
    setSavedMap({ fileId: id, name: deepState?.mapName || 'Map', projectId: deepState?.projectId || '', parentId: null });
  }, [deepState?.mapFileId, deepState?.mapName, deepState?.projectId]);

  // Breadcrumb deep-link → open Project & Files at the map's project (root) or
  // a specific ancestor folder. FilesTab consumes this deepState.
  const openInFiles = useCallback((projectId: string, folderId?: string | null) => {
    ws.navigateTo({
      id: 'files', type: 'files', label: 'Files',
      deepState: folderId ? { projectId, folderId } : { projectId },
    });
  }, [ws]);

  return (
    <div className={styles.root}>
      {savedMap ? (
        <MapArtifactTopBar
          userId={user?.id || ''}
          fileId={savedMap.fileId}
          name={savedMap.name}
          onBack={() => setSavedMap(null)}
          onNew={() => setSavedMap(null)}
          onRenamed={(n) => setSavedMap(prev => (prev ? { ...prev, name: n } : prev))}
          onOpenInFiles={openInFiles}
          onSave={() => toast.success('Map saved')}
        />
      ) : (
        <AppTopBar
          icon={MAP_ICON}
          iconColor={MAP_COLOR}
          title="Map"
          right={<TopBarButton variant="primary" onClick={() => setSaveOpen(true)}>Save new...</TopBarButton>}
        />
      )}
      <GlobeView />
      {saveOpen && (
        <SaveMapModal
          userId={user?.id || ''}
          onClose={() => setSaveOpen(false)}
          onSaved={(result) => { setSavedMap(result); setSaveOpen(false); }}
        />
      )}
    </div>
  );
}
