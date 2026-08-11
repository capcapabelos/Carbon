// components/sources-carbon/newsource/NameLocationStep.tsx
// Versión Carbon de components/sources/newsource/NameLocationStep.tsx —
// mismo contrato de props (drop-in). Sólo cambia la presentación: Tile/
// TextInput/Button de Carbon en vez de las cards a mano, centrado con el
// mismo .stepContent que Overview/Summary.
//
// El picker de ubicación es el nuevo FolderPickerModal (Carbon) en su modo
// live por defecto — navega file_items (Files nuevo) de verdad, no el árbol
// legacy project_files/user_projects. El source en sí (fila navegable +
// syncs) también vive en file_items desde
// supabase/migrations/20261273_file_items_sources.sql — ver
// app/api/integrations/[service]/connect/route.ts. Un único punto de
// entrada ("Elegir ubicación") cubre navegar + crear carpeta + elegir en
// una sola pantalla.
'use client';

import { useState } from 'react';
import { Tile, TextInput, Button } from '@carbon/react';
import { Folder, FolderOpen } from '@carbon/icons-react';
import FolderPickerModal, { type FolderPickerResult } from '@/components/workspace-carbon/files/FolderPickerModal';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import WarehouseDestinationCard from './WarehouseDestinationCard';
import type { WarehouseDestination } from './WarehouseDestinationCard';
import styles from './wizard.module.css';

// Los folders se pintan siempre en #E8A838 en toda la app.
const FOLDER_COLOR = '#E8A838';

interface NameLocationStepProps {
  serviceName: string;
  sourceName: string;
  onSourceNameChange: (name: string) => void;
  userId: string;
  onLocationChange?: (location: LocationSelection | null) => void;
  selectedLocation?: LocationSelection | null;
  warehouseDestination?: WarehouseDestination | null;
  onWarehouseDestinationChange?: (dest: WarehouseDestination | null) => void;
}

export default function NameLocationStep({
  serviceName,
  sourceName,
  onSourceNameChange,
  userId: _userId,
  onLocationChange,
  selectedLocation,
  warehouseDestination,
  onWarehouseDestinationChange,
}: NameLocationStepProps) {
  const [pickerOpen, setPickerOpen] = useState(false);

  const handleChangeLocation = () => {
    onLocationChange?.(null);
  };

  const handlePickerConfirm = (folder: FolderPickerResult) => {
    // mode="files" (default) → the destination is a file_items folder, or
    // the workspace root (folder.id === null). `LocationSelection.projectId`
    // is legacy-shaped (shared with the old ProjectLocationPicker) but
    // nothing reads it anymore post-migration — the connect route takes
    // `parentId` straight off `folderId`. Kept populated (not left undefined)
    // only so this still satisfies the shared, non-nullable-projectId type.
    const folderPath = folder.path ? `/${folder.path}` : '/';
    onLocationChange?.({
      projectId: folder.id ?? '',
      projectName: folder.name,
      folderId: folder.id,
      folderPath,
    });
    setPickerOpen(false);
  };

  return (
    <div className={styles.stepContent}>
      <h2 className={styles.stepTitle}>Nombre y Ubicación</h2>

      {/* ── Nombre del source ── */}
      <Tile className={styles.card}>
        <h4 className={styles.cardHeading}>Nombre del source</h4>
        <TextInput
          id="source-name"
          labelText="Nombre"
          value={sourceName}
          onChange={(e) => onSourceNameChange(e.target.value)}
          placeholder={`${serviceName} - ${new Date().toISOString().slice(0, 19)}Z`}
          helperText="Proporciona un nombre único y distinguible que difiera de otros recursos en esta ubicación."
        />
      </Tile>

      {/* ── Ubicación del source ── */}
      <Tile className={styles.card}>
        <div className={styles.cardHeadingRow}>
          <Folder size={18} style={{ color: FOLDER_COLOR }} />
          <h4 className={styles.cardHeading}>Ubicación del Source</h4>
        </div>

        {selectedLocation ? (
          <div className={styles.folderSelected}>
            <div className={styles.folderSelectedRow}>
              <FolderOpen size={20} style={{ color: FOLDER_COLOR, flexShrink: 0 }} />
              <div className={styles.folderSelectedMeta}>
                <span className={styles.folderSelectedName}>
                  {selectedLocation.folderPath.split('/').filter(Boolean).pop() || selectedLocation.projectName}
                </span>
                <span className={styles.folderSelectedPath}>{selectedLocation.folderPath}</span>
              </div>
              <Button kind="ghost" size="sm" onClick={handleChangeLocation}>Cambiar</Button>
            </div>
            <p className={styles.folderSelectedHint}>
              El Source se creará aquí. Solo su metadata y los punteros de sync viven en Project &amp; Files.
            </p>
          </div>
        ) : (
          <div className={styles.folderEmpty}>
            <FolderOpen size={36} style={{ color: FOLDER_COLOR }} />
            <h5 className={styles.folderEmptyTitle}>Carpeta del Source</h5>
            <p className={styles.folderEmptyDesc}>
              Elige dónde se almacenará este Source en Files. Cualquiera con acceso de Editor o Owner podrá leer o escribir en el data source.
            </p>
            <div className={styles.folderEmptyActions}>
              <Button kind="tertiary" size="md" renderIcon={Folder} onClick={() => setPickerOpen(true)}>
                Elegir ubicación
              </Button>
            </div>
          </div>
        )}
      </Tile>

      {/* ── Destino en el Warehouse ── */}
      <WarehouseDestinationCard
        value={warehouseDestination ?? null}
        onChange={(dest) => onWarehouseDestinationChange?.(dest)}
      />

      <FolderPickerModal
        open={pickerOpen}
        itemCount={1}
        itemLabel="source"
        confirmLabel="Elegir esta carpeta"
        onCancel={() => setPickerOpen(false)}
        onConfirm={handlePickerConfirm}
      />
    </div>
  );
}
