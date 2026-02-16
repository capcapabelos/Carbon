// components/sources/newsource/NameLocationStep.tsx
// Step 2: Name and Project — pick a REAL project location via browsable picker

'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';

interface NameLocationStepProps {
  serviceName: string;
  sourceName: string;
  onSourceNameChange: (name: string) => void;
  userId: string;
  onLocationChange?: (location: LocationSelection) => void;
  selectedLocation?: LocationSelection | null;
}

export default function NameLocationStep({
  serviceName,
  sourceName,
  onSourceNameChange,
  userId,
  onLocationChange,
  selectedLocation,
}: NameLocationStepProps) {
  const [showPicker, setShowPicker] = useState(false);

  return (
    <div className={styles.wizStepContent}>
      <h2 className={styles.wizStepTitle}>Nombre y Proyecto</h2>

      {/* ── Source name card ── */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Nombre del source</h4>
        <div className={styles.wizFieldGroup}>
          <label className={styles.wizFieldLabel}>Nombre</label>
          <input
            type="text"
            value={sourceName}
            onChange={e => onSourceNameChange(e.target.value)}
            className={styles.wizFieldInput}
            placeholder={`${serviceName} - ${new Date().toISOString().slice(0, 19)}Z`}
          />
          <span className={styles.wizFieldHint}>
            Proporciona un nombre único y distinguible que difiera de otros recursos en esta ubicación.
          </span>
        </div>
      </div>

      {/* ── Project location card ── */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Proyecto donde guardar el Source</h4>
        <div className={styles.wizFieldGroup}>
          <label className={styles.wizFieldLabel}>Ubicación</label>
          <div className={styles.wizLocationPicker}>
            <div className={styles.wizLocationValue}>
              <span className={styles.wizLocationFolder}>📁</span>
              <span className={styles.wizLocationPath}>
                {selectedLocation ? selectedLocation.folderPath : 'Sin proyecto seleccionado'}
              </span>
            </div>
            <button className={styles.wizLocationBrowse} onClick={() => setShowPicker(true)}>
              Explorar ▾
            </button>
          </div>
          <span className={styles.wizFieldHint}>
            Cualquier persona con rol de Editor o Propietario en el proyecto seleccionado podrá leer o escribir en el data source.
          </span>
        </div>

        <div className={styles.wizInfoBanner}>
          <span className={styles.wizInfoBannerIcon}>ℹ</span>
          <span className={styles.wizInfoBannerText}>
            Selecciona un proyecto existente o crea uno nuevo desde la pestaña Files.
          </span>
        </div>
      </div>

      {/* Portal: render picker at document.body so it escapes overflow:hidden */}
      {showPicker && typeof document !== 'undefined' && createPortal(
        <ProjectLocationPicker
          userId={userId}
          title="Seleccionar proyecto para el Source"
          onSelect={(loc) => { onLocationChange?.(loc); setShowPicker(false); }}
          onClose={() => setShowPicker(false)}
        />,
        document.body
      )}
    </div>
  );
}