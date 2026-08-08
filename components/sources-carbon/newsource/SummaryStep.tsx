// components/sources-carbon/newsource/SummaryStep.tsx
// Versión Carbon de components/sources/newsource/SummaryStep.tsx — mismo
// contrato de props, misma grilla de resumen + CTA de exploración.
'use client';

import Image from 'next/image';
import { Tile, Button } from '@carbon/react';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { WarehouseDestination } from './WarehouseDestinationCard';
import styles from './wizard.module.css';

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
    <div className={styles.stepContent}>
      <h2 className={styles.stepTitle}>Summary</h2>

      <Tile className={styles.card}>
        <h4 className={styles.cardHeading}>Configuración del Source</h4>

        <div className={styles.summaryGrid}>
          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Source</span>
            <div className={styles.summaryValueLogo}>
              <div className={styles.summaryLogo}>
                <Image src={serviceLogo} alt={serviceName} fill style={{ objectFit: 'contain' }} />
              </div>
              <span>{serviceName}</span>
            </div>
          </div>

          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Nombre</span>
            <span className={styles.summaryValue}>{sourceName || <em className={styles.summaryEmpty}>Sin nombre</em>}</span>
          </div>

          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Ubicación (Files)</span>
            <span className={styles.summaryValue}>
              {projectLocation?.folderPath || projectLocation?.projectName || <em className={styles.summaryEmpty}>No seleccionada</em>}
            </span>
          </div>

          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Destino (Warehouse)</span>
            <span className={styles.summaryValue}>
              {warehouseDestination
                ? <code className={styles.summaryCode}>{warehouseDestination.catalogName}.{warehouseDestination.schemaName}</code>
                : <em className={styles.summaryEmpty}>No seleccionado</em>}
            </span>
          </div>

          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Compute</span>
            <span className={styles.summaryValue}>Trino Worker</span>
          </div>

          <div className={styles.summaryRow}>
            <span className={styles.summaryLabel}>Política de red</span>
            <span className={styles.summaryValue}><em className={styles.summaryEmpty}>Pendiente de configuración</em></span>
          </div>
        </div>
      </Tile>

      <Tile className={styles.card}>
        <div className={styles.summaryCta}>
          <div className={styles.summaryCtaText}>
            <h4 className={styles.cardHeading}>Explorar e importar datos</h4>
            <p className={styles.summaryCtaDesc}>
              Explora e importa los datos del Source en un dataset. Podrás configurar syncs, transformaciones
              y pipelines desde la vista de exploración.
            </p>
          </div>
          <Button kind="primary" onClick={onExplore} disabled={isConnecting}>
            {isConnecting ? 'Conectando…' : 'Explorar'}
          </Button>
        </div>
      </Tile>
    </div>
  );
}
