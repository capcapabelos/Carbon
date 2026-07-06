// components/sources/newsource/OverviewStep.tsx
// Step 1: Overview — explains what creating a source does, with a pipeline diagram
// v2.0: Removed AGENT/EGRESS POLICY from pipeline, replaced PLATAFORMA with Node logo

'use client';

import React from 'react';
import Image from 'next/image';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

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
            {/* Source icon (service logo with + badge) */}
            <div className={styles.wizDiagramNode}>
              <div className={styles.wizDiagramIconWrap}>
                <div className={styles.wizDiagramIconBox}>
                  <Image src={serviceLogo} alt={serviceName} width={64} height={64} style={{ objectFit: 'contain', width: serviceLogo.includes('cosmos') ? 58 : 32, height: serviceLogo.includes('cosmos') ? 58 : 32 }} />
                </div>
                <span className={styles.wizDiagramPlusBadge}>+</span>
              </div>
            </div>

            <span className={styles.wizDiagramDots}>·····</span>

            {/* Platform logo (like Node's Palantir circle) */}
            <div className={styles.wizDiagramNode}>
              <div className={styles.wizDiagramLogoCircle}>
                <Image
                  src="/logos/logo.svg"
                  alt="Carbon"
                  width={20}
                  height={20}
                  className={styles.wizPlatformLogoImg}
                  style={{ objectFit: 'contain' }}
                />
              </div>
            </div>
          </div>
          <h3 className={styles.wizOverviewHeading}>Creando un nuevo Source</h3>
          <p className={styles.wizOverviewDesc}>
            Un Source es cualquier sistema de datos que conectas a Node.
            Los sistemas source pueden soportar diversas capacidades incluyendo imports, streaming y webhooks.
          </p>
        </div>
      </div>

      {/* ── Pipeline explanation card ── */}
      <div className={styles.wizCard}>
        <h4 className={styles.wizCardHeading}>Qué vamos a hacer</h4>

        <div className={styles.wizPipeline}>
          {/* SOURCE SETUP box */}
          <div className={styles.wizPipelineGroup}>
            <div className={styles.wizPipelineGroupLabel}>
              <span>SOURCE SETUP</span>
            </div>
            <div className={styles.wizPipelineGroupItems}>
              <div className={styles.wizPipelineItem}>
                <div className={styles.wizPipelineItemIcon}>
                  <Image
                    src={serviceLogo}
                    alt={serviceName}
                    width={40}
                    height={40}
                    style={{
                      objectFit: 'contain',
                      width: serviceLogo.includes('cosmos') ? 40 : 34,
                      height: serviceLogo.includes('cosmos') ? 40 : 34,
                    }}
                  />
                </div>
                <span className={styles.wizPipelineItemLabel}>{serviceName.toUpperCase()}</span>
              </div>
            </div>
          </div>

          <span className={styles.wizPipelineDots}>···</span>

          {/* SYNC */}
          <div className={styles.wizPipelineItem}>
            <div className={styles.wizPipelineItemIcon}>
              {renderIconByName('data-sync', 24, 'currentColor')}
            </div>
            <span className={styles.wizPipelineItemLabel}>SYNC</span>
          </div>

          <span className={styles.wizPipelineDots}>···</span>

          {/* Platform logo in circle */}
          <div className={styles.wizPipelineItem}>
            <div className={styles.wizPipelineLogoCircle}>
              <Image
                src="/logos/logo.svg"
                alt="Carbon"
                width={18}
                height={18}
                className={styles.wizPlatformLogoImg}
                style={{ objectFit: 'contain' }}
              />
            </div>
            <span className={styles.wizPipelineItemLabel}>Carbon</span>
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
