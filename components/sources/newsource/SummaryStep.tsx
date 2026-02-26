// components/sources/newsource/SummaryStep.tsx
// Step 5: Summary — review configuration and CTA to explore/import data
// v2: Accepts isConnecting prop to show loading state on Explore button

'use client';

import React from 'react';
import Image from 'next/image';
import styles from '@/app/dashboard/integraciones/integrations.module.css';

interface SummaryStepProps {
  serviceName: string;
  serviceLogo: string;
  sourceName: string;
  outputFolder: string | null;
  onExplore: () => void;
  isConnecting?: boolean; // 🆕 v2
}

export default function SummaryStep({
  serviceName,
  serviceLogo,
  sourceName,
  outputFolder,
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
                <Image src={serviceLogo} alt={serviceName} fill style={{ objectFit: 'contain' }} />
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
            <span className={styles.wizSummaryLabel}>Carpeta de salida</span>
            <span className={styles.wizSummaryValue}>
              {outputFolder || <em className={styles.wizSummaryEmpty}>No configurada</em>}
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