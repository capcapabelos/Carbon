// components/sources-carbon/newsource/OverviewStep.tsx
// Versión Carbon de components/sources/newsource/OverviewStep.tsx — mismo
// contrato de props, sobre Tile/tokens de Carbon.
//
// 2026-08-17: los pasos ya NO hablan de "sync" — la plataforma no sólo
// ingiere por sync (vistas sin copiar, snapshots, federación,
// metadata-only, …), así que enmarcar el wizard entero como
// "source → sync → plataforma" quedaba rancio. El wizard hace 3 cosas:
// configurar la conexión, definir los permisos, y guardar la credencial.
// Se retiró el diagrama de pipeline (source → [paso] → Paladio): meter un
// solo paso intermedio (p.ej. "permisos") lo hacía ver como el único paso,
// cuando es uno más de la lista de abajo.
'use client';

import Image from 'next/image';
import { Tile } from '@carbon/react';
import { Add } from '@carbon/icons-react';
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
          <h3 className={styles.overviewHeading}>Creando un nuevo Source</h3>
          <p className={styles.overviewDesc}>
            Un Source es cualquier sistema de datos que conectas a la plataforma. Los sistemas source
            pueden soportar diversas capacidades incluyendo imports, streaming y webhooks.
          </p>
        </div>
      </Tile>

      <Tile className={styles.card}>
        <h4 className={styles.cardHeading}>Source Setup</h4>

        <div className={styles.diagramWrap}>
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
        </div>

        <p className={styles.overviewSteps}>En este wizard configurarás tu Source siguiendo estos pasos:</p>
        <ol className={styles.overviewStepsList}>
          <li>Configura los metadatos de tu source</li>
          <li>Conecta las credenciales de tu sistema</li>
          <li>Establece los permisos de acceso a este source</li>
          <li>Revisa y confirma la conexión</li>
        </ol>
      </Tile>
    </div>
  );
}
