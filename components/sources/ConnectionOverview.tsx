// components/sources/ConnectionOverview.tsx
// Landing page for Data Connection — Palantir Node style
// Setup cards (Connect external, Upload static, Generate) + recent connections table

'use client';

import React from 'react';
import Image from 'next/image';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { CloudIcon, UploadIcon, InputDataIcon } from './Icons';

// ============================================================================
// TYPES
// ============================================================================

export interface ConnectedSource {
  id: string;
  integrationId: string;
  name: string;
  logo: string;
  type: string;
  syncCount: number;
  connectionType: string;
  lastEdited?: string;
  lastViewed?: string;
  isFavorite?: boolean;
  credentialId?: string;
  /**
   * True when the source's `project_files` filesystem entry has been
   * soft-deleted (moved to project trash). The credential is still alive
   * and the source is still operationally connected — only the visible
   * filesystem row has been moved to trash. SourcesList shows a small
   * "trashed" badge next to the row when this is true.
   */
  trashed?: boolean;
}

interface ConnectionOverviewProps {
  recentSources: ConnectedSource[];
  onNewSource: () => void;
  onSelectSource: (source: ConnectedSource) => void;
  onToggleFavorite?: (sourceId: string) => void;
  /** Upload-static card → opens Pipeline Builder on its create flow. Only
   *  wired when rendered inside the workspace shell (the standalone route has
   *  no Pipelines tab to navigate to), so the card stays locked without it. */
  onUploadStatic?: () => void;
  /** Generate-test-data card → opens Pipeline Builder's create flow then the
   *  Enter-data-manually editor. Shell-only, like onUploadStatic. */
  onGenerateTestData?: () => void;
}

// ============================================================================
// SETUP CARDS CONFIG
// ============================================================================

const SETUP_CARDS = [
  {
    id: 'external',
    icon: CloudIcon,
    title: 'Conectar sistema externo',
    description: 'Configura una conexión en vivo desde la plataforma a tu sistema de producción.',
    recommended: true,
    action: 'new-source',
  },
  {
    id: 'upload',
    icon: UploadIcon,
    title: 'Subir datos estáticos',
    description: 'Sube manualmente una extracción puntual de tu sistema de producción.',
    recommended: false,
    action: 'upload',
  },
  {
    id: 'generate',
    icon: InputDataIcon,
    title: 'Generar datos de prueba',
    description: 'Sintetiza una pequeña cantidad de datos para empezar a crear pipelines y workflows.',
    recommended: false,
    action: 'generate',
  },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function ConnectionOverview({
  recentSources,
  onNewSource,
  onSelectSource,
  onToggleFavorite,
  onUploadStatic,
  onGenerateTestData,
}: ConnectionOverviewProps) {
  return (
    <div className={styles.overviewContainer}>
      {/* ── HEADER ── */}
      <div className={styles.overviewHeader}>
        <h2 className={styles.overviewTitle}>Data Connection</h2>
        <p className={styles.overviewSubtitle}>
          Sincroniza y gestiona flujos de datos entre la plataforma y tus sistemas externos.
        </p>
      </div>

      {/* ── SETUP CARDS ── */}
      <div className={styles.setupSection}>
        <span className={styles.setupLabel}>Configurar nuevas conexiones</span>
        <div className={styles.setupCards}>
          {SETUP_CARDS.map(card => {
            const Icon = card.icon;
            const handler =
              card.action === 'new-source' ? onNewSource
              : card.action === 'upload' ? onUploadStatic
              : card.action === 'generate' ? onGenerateTestData
              : undefined;
            return (
              <button
                key={card.id}
                className={styles.setupCard}
                onClick={handler}
                disabled={!handler}
              >
                <div className={styles.setupCardIconArea}>
                  <Icon size={22} />
                </div>
                <div className={styles.setupCardContent}>
                  <span className={styles.setupCardTitle}>
                    {card.title}
                    {card.recommended && (
                      <span className={styles.recommendedBadge}>Recomendado</span>
                    )}
                  </span>
                  <span className={styles.setupCardDesc}>{card.description}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── RECENT CONNECTIONS ── */}
      <div className={styles.recentSection}>
        <div className={styles.recentHeader}>
          <div className={styles.recentTabs}>
            <button className={`${styles.recentTab} ${styles.recentTabActive}`}>Recientes</button>
            <button className={styles.recentTab}>Favoritos</button>
          </div>
          {recentSources.length > 5 && (
            <button className={styles.viewAllBtn}>Ver todo →</button>
          )}
        </div>

        {recentSources.length === 0 ? (
          <div className={styles.recentEmpty}>
            <p className={styles.recentEmptyText}>
              No hay conexiones recientes. Conecta tu primer source para comenzar.
            </p>
            <button className={styles.ctaBtn} onClick={onNewSource}>
              + New source
            </button>
          </div>
        ) : (
          <div className={styles.recentTable}>
            <div className={styles.recentTableHead}>
              <span className={styles.recentColFile}>Archivos</span>
              <span className={styles.recentColCreator}>Creador</span>
              <span className={styles.recentColEdited}>Última edición</span>
              <span className={styles.recentColViewed}>Último acceso</span>
            </div>
            <div className={styles.recentTableBody}>
              {recentSources.slice(0, 50).map(source => (
                <button
                  key={source.id}
                  className={styles.recentTableRow}
                  onClick={() => onSelectSource(source)}
                >
                  <div className={styles.recentColFile}>
                    <div className={styles.recentSourceLogo}>
                      <Image src={source.logo} alt={source.name} fill style={{ objectFit: 'contain', transform: source.id === 'azure' ? 'scale(2.2)' : undefined }} />
                    </div>
                    <div className={styles.recentSourceInfo}>
                      <span className={styles.recentSourceName}>{source.name}</span>
                      <span className={styles.recentSourceType}>{source.type}</span>
                    </div>
                  </div>
                  <span className={styles.recentColCreator}>—</span>
                  <span className={styles.recentColEdited}>{source.lastEdited || '—'}</span>
                  <span className={styles.recentColViewed}>{source.lastViewed || '—'}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
