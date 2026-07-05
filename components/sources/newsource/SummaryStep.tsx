// components/sources/newsource/SummaryStep.tsx
// Step 4: Summary — review configuration and CTA to explore/import data
//
// v4: Added "Destino (Warehouse)" row — the catalog.schema where the source's
//     synced tables land. The "Ubicación" row is now just the Source ITEM's
//     home in Project & Files (metadata + sync pointers), post decoupling.
// v3: Replaced "Carpeta de salida" row with "Ubicación" row pointing to the
//     project_files location chosen in Step 2.
// v2: Accepts isConnecting prop to show loading state on Explore button

'use client';

import React from 'react';
import Image from 'next/image';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { WarehouseDestination } from './WarehouseDestinationCard';

interface SummaryStepProps {
  serviceName: string;
  serviceLogo: string;
  sourceName: string;
  projectLocation: LocationSelection | null;
  warehouseDestination?: WarehouseDestination | null;
  onExplore: () => void;
  isConnecting?: boolean;
}

export default function SummaryStep({
  serviceName,
  serviceLogo,
  sourceName,
  projectLocation,
  warehouseDestination,
  onExplore,
  isConnecting = false,
}: SummaryStepProps) {
  return (
    <div className={styles.wizStepContent}>
      <h2 className={styles.wizStepTitle}>Summary</h2>

      {/* ── Config summary card ── */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Configuración del Source</h4>

        <div className={styles.wizSummaryGrid}>
          <div className={styles.wizSummaryRow}>
            <span className={styles.wizSummaryLabel}>Source</span>
            <div className={styles.wizSummaryValue}>
              <div className={styles.wizSummaryLogo}>
                <Image src={serviceLogo} alt={serviceName} fill style={{ objectFit: 'contain', transform: serviceLogo.includes('cosmos') ? 'scale(1.8)' : undefined }} />
              </div>
              <span>{serviceName}</span>
            </div>
          </div>

          <div className={styles.wizSummaryRow}>
            <span className={styles.wizSummaryLabel}>Nombre</span>
            <span className={styles.wizSummaryValue}>
              {sourceName || <em className={styles.wizSummaryEmpty}>Sin nombre</em>}
            </span>
          </div>

          <div className={styles.wizSummaryRow}>
            <span className={styles.wizSummaryLabel}>Ubicación (Files)</span>
            <span className={styles.wizSummaryValue}>
              {projectLocation?.folderPath || projectLocation?.projectName ||
                <em className={styles.wizSummaryEmpty}>No seleccionada</em>}
            </span>
          </div>

          <div className={styles.wizSummaryRow}>
            <span className={styles.wizSummaryLabel}>Destino (Warehouse)</span>
            <span className={styles.wizSummaryValue}>
              {warehouseDestination
                ? <code style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12.5 }}>{warehouseDestination.catalogName}.{warehouseDestination.schemaName}</code>
                : <em className={styles.wizSummaryEmpty}>No seleccionado</em>}
            </span>
          </div>

          <div className={styles.wizSummaryRow}>
            <span className={styles.wizSummaryLabel}>Compute</span>
            <span className={styles.wizSummaryValue}>Node Worker</span>
          </div>

          <div className={styles.wizSummaryRow}>
            <span className={styles.wizSummaryLabel}>Política de red</span>
            <span className={styles.wizSummaryValue}>
              <em className={styles.wizSummaryEmpty}>Pendiente de configuración</em>
            </span>
          </div>
        </div>
      </div>

      {/* ── Explore CTA card ── */}
      <div className={styles.wizCard}>
        <div className={styles.wizSummaryCta}>
          <div className={styles.wizSummaryCtaText}>
            <h4 className={styles.wizCardHeading}>Explorar e importar datos</h4>
            <p className={styles.wizSummaryCtaDesc}>
              Explora e importa los datos del Source en un dataset tipo Node.
              Podrás configurar syncs, transformaciones y pipelines desde la vista de exploración.
            </p>
          </div>
          <button
            className={styles.wizExploreBtn}
            onClick={onExplore}
            disabled={isConnecting}
            style={isConnecting ? { opacity: 0.7, cursor: 'wait' } : undefined}
          >
            {isConnecting ? 'Conectando…' : 'Explorar'}
          </button>
        </div>
      </div>
    </div>
  );
}
