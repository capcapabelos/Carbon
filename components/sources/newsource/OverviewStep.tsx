// components/sources/newsource/OverviewStep.tsx
// Step 1: Overview — explains what creating a source does, with a pipeline diagram

'use client';

import React from 'react';
import Image from 'next/image';
import styles from '@/app/dashboard/integraciones/integrations.module.css';

interface OverviewStepProps {
  serviceName: string;
  serviceLogo: string;
}

export default function OverviewStep({ serviceName, serviceLogo }: OverviewStepProps) {
  return (
    <div className={styles.wizStepContent}>
      <h2 className={styles.wizStepTitle}>Overview</h2>

      {/* ── Hero card ── */}
      <div className={styles.wizCard}>
        <div className={styles.wizOverviewHero}>
          <div className={styles.wizOverviewDiagram}>
            <div className={styles.wizDiagramNode}>
              <div className={styles.wizDiagramIconWrap}>
                <div className={styles.wizDiagramIconBox}>
                  <Image src={serviceLogo} alt={serviceName} width={32} height={32} style={{ objectFit: 'contain' }} />
                </div>
                <span className={styles.wizDiagramPlusBadge}>+</span>
              </div>
            </div>
            <span className={styles.wizDiagramDots}>·····</span>
            <div className={styles.wizDiagramNode}>
              <div className={styles.wizDiagramIconCircle}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <circle cx="12" cy="12" r="10" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </div>
            </div>
          </div>
          <h3 className={styles.wizOverviewHeading}>Creando un nuevo Source</h3>
          <p className={styles.wizOverviewDesc}>
            Un Source es cualquier sistema de datos que conectas a la plataforma. 
            Los sistemas source pueden soportar diversas capacidades incluyendo imports, streaming y webhooks.
          </p>
        </div>
      </div>

      {/* ── Pipeline explanation card ── */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Lo que vamos a hacer</h4>

        <div className={styles.wizPipeline}>
          {/* SOURCE SETUP box */}
          <div className={styles.wizPipelineGroup}>
            <div className={styles.wizPipelineGroupLabel}>
              <span>SOURCE SETUP</span>
              <span className={styles.wizPipelineCurrentBadge}>Configuración actual</span>
            </div>
            <div className={styles.wizPipelineGroupItems}>
              <div className={styles.wizPipelineItem}>
                <div className={styles.wizPipelineItemIcon}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <ellipse cx="12" cy="5" rx="9" ry="3" />
                    <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
                  </svg>
                </div>
                <span className={styles.wizPipelineItemLabel}>SOURCE</span>
              </div>
              <span className={styles.wizPipelineDots}>···</span>
              <div className={styles.wizPipelineItem}>
                <div className={styles.wizPipelineItemIcon}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <line x1="9" y1="3" x2="9" y2="21" />
                    <line x1="15" y1="3" x2="15" y2="21" />
                    <line x1="3" y1="9" x2="21" y2="9" />
                    <line x1="3" y1="15" x2="21" y2="15" />
                  </svg>
                </div>
                <span className={styles.wizPipelineItemLabel}>AGENT /<br />EGRESS POLICY</span>
              </div>
            </div>
          </div>

          <span className={styles.wizPipelineDots}>···</span>

          <div className={styles.wizPipelineItem}>
            <div className={styles.wizPipelineItemIcon}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M21.5 2v6h-6" />
                <path d="M2.5 22v-6h6" />
                <path d="M2.5 11.5a10 10 0 0 1 18.8-4.3" />
                <path d="M21.5 12.5a10 10 0 0 1-18.8 4.3" />
              </svg>
            </div>
            <span className={styles.wizPipelineItemLabel}>SYNC</span>
          </div>

          <span className={styles.wizPipelineDots}>···</span>

          <div className={styles.wizPipelineItem}>
            <div className={styles.wizPipelineItemIcon}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="12" cy="12" r="10" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            </div>
            <span className={styles.wizPipelineItemLabel}>PLATAFORMA</span>
          </div>
        </div>

        <p className={styles.wizOverviewSteps}>
          En este wizard configurarás tu Source siguiendo estos pasos:
        </p>
        <ol className={styles.wizOverviewStepsList}>
          <li>Configura los metadatos de tu source</li>
          <li>Conecta las credenciales de tu sistema</li>
          <li>Configura la carpeta de salida para los syncs</li>
          <li>Revisa y confirma la conexión</li>
        </ol>
      </div>
    </div>
  );
}