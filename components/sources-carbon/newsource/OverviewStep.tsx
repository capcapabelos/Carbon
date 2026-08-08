// components/sources-carbon/newsource/OverviewStep.tsx
// Versión Carbon de components/sources/newsource/OverviewStep.tsx — mismo
// contrato de props, mismo diagrama (source → sync → plataforma), ahora
// sobre Tile/tokens de Carbon.
'use client';

import Image from 'next/image';
import { Tile } from '@carbon/react';
import { Add, Renew } from '@carbon/icons-react';
import styles from './wizard.module.css';

interface OverviewStepProps {
  serviceName: string;
  serviceLogo: string;
}

export default function OverviewStep({ serviceName, serviceLogo }: OverviewStepProps) {
  return (
    <div className={styles.stepContent}>
      <h2 className={styles.stepTitle}>Overview</h2>

      <Tile className={styles.card}>
        <div className={styles.overviewHero}>
          <div className={styles.diagram}>
            <div className={styles.diagramNode}>
              <div className={styles.diagramIconBox}>
                <Image src={serviceLogo} alt={serviceName} width={32} height={32} style={{ objectFit: 'contain' }} />
              </div>
              <span className={styles.diagramPlusBadge}><Add size={12} /></span>
            </div>
            <span className={styles.diagramDots}>·····</span>
            <div className={styles.diagramNode}>
              <div className={styles.diagramLogoCircle}>
                <Image src="/logos/logo.svg" alt="Paladio" width={20} height={20} style={{ objectFit: 'contain' }} />
              </div>
            </div>
          </div>
          <h3 className={styles.overviewHeading}>Creando un nuevo Source</h3>
          <p className={styles.overviewDesc}>
            Un Source es cualquier sistema de datos que conectas a la plataforma. Los sistemas source
            pueden soportar diversas capacidades incluyendo imports, streaming y webhooks.
          </p>
        </div>
      </Tile>

      <Tile className={styles.card}>
        <h4 className={styles.cardHeading}>Qué vamos a hacer</h4>

        <div className={styles.pipeline}>
          <div className={styles.pipelineGroup}>
            <span className={styles.pipelineGroupLabel}>SOURCE SETUP</span>
            <div className={styles.pipelineItem}>
              <div className={styles.pipelineItemIcon}>
                <Image src={serviceLogo} alt={serviceName} width={28} height={28} style={{ objectFit: 'contain' }} />
              </div>
              <span className={styles.pipelineItemLabel}>{serviceName.toUpperCase()}</span>
            </div>
          </div>

          <span className={styles.pipelineDots}>···</span>

          <div className={styles.pipelineItem}>
            <div className={styles.pipelineItemIcon}><Renew size={20} /></div>
            <span className={styles.pipelineItemLabel}>SYNC</span>
          </div>

          <span className={styles.pipelineDots}>···</span>

          <div className={styles.pipelineItem}>
            <div className={styles.pipelineLogoCircle}>
              <Image src="/logos/logo.svg" alt="Paladio" width={18} height={18} style={{ objectFit: 'contain' }} />
            </div>
            <span className={styles.pipelineItemLabel}>Paladio</span>
          </div>
        </div>

        <p className={styles.overviewSteps}>En este wizard configurarás tu Source siguiendo estos pasos:</p>
        <ol className={styles.overviewStepsList}>
          <li>Configura los metadatos de tu source</li>
          <li>Conecta las credenciales de tu sistema</li>
          <li>Configura la carpeta de salida para los syncs</li>
          <li>Revisa y confirma la conexión</li>
        </ol>
      </Tile>
    </div>
  );
}
