// components/sources/NewSourceSelector.tsx
// Grid of available source types — Palantir Foundry style
// Breadcrumb header + search + card grid with protocol labels and operation tags

'use client';

import React, { useState, useMemo } from 'react';
import Image from 'next/image';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import { SearchIcon, ArrowLeftIcon } from './Icons';
import {
  IntegrationRegistry,
  IntegrationDefinition,
} from '@/app/dashboard/integraciones/lib/registry';

// ============================================================================
// HELPERS
// ============================================================================

function getOperationTags(integration: IntegrationDefinition): string[] {
  const tags: string[] = [];

  if (integration.category === 'database') {
    tags.push('Batch syncs', 'Table exports');
    if (integration.id !== 'dynamodb') tags.push('Use in code');
  } else if (integration.category === 'cloud_storage') {
    tags.push('File syncs', 'Media sets');
    if (integration.id === 'drive') tags.push('Virtual tables');
  } else if (integration.category === 'email' || integration.category === 'communication') {
    tags.push('Batch syncs', 'Webhooks');
    if (integration.type === 'webhook') tags.push('Real-time');
  } else if (integration.category === 'ecommerce') {
    tags.push('Batch syncs', 'Table exports', 'Webhooks');
  } else if (integration.category === 'crm') {
    tags.push('Batch syncs', 'Table exports', 'Use in code');
  } else if (integration.category === 'productivity') {
    tags.push('Batch syncs', 'File exports');
  } else if (integration.category === 'design') {
    tags.push('File exports', 'Use in code');
  } else if (integration.category === 'infrastructure') {
    tags.push('Batch syncs', 'Use in code');
  } else {
    tags.push('Batch syncs');
  }

  return tags;
}

function getProtocolLabel(integration: IntegrationDefinition): string {
  if (integration.category === 'database') {
    const dbProtocols: Record<string, string> = {
      oracle: 'JDBC',
      mysql: 'JDBC',
      postgresql: 'JDBC',
      supabase: 'REST API',
      sqlserver: 'JDBC',
      dynamodb: 'AWS SDK',
    };
    return dbProtocols[integration.id] || 'API';
  }
  if (['gmail', 'slack', 'microsoft', 'calendar', 'drive', 'meta', 'notion', 'box'].includes(integration.id)) {
    return 'OAuth 2.0';
  }
  return 'API Token';
}

// ============================================================================
// TYPES
// ============================================================================

interface NewSourceSelectorProps {
  onBack: () => void;
  onSelectSource: (integration: IntegrationDefinition) => void;
  hideHeader?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function NewSourceSelector({
  onBack,
  onSelectSource,
  hideHeader,
}: NewSourceSelectorProps) {
  const [search, setSearch] = useState('');

  const allIntegrations = useMemo(() => IntegrationRegistry.getAll(), []);

  const filtered = useMemo(() => {
    if (!search.trim()) return allIntegrations;
    const q = search.toLowerCase();
    return allIntegrations.filter(i =>
      i.name.toLowerCase().includes(q) ||
      i.description.toLowerCase().includes(q) ||
      i.category.toLowerCase().includes(q)
    );
  }, [allIntegrations, search]);

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => a.name.localeCompare(b.name));
  }, [filtered]);

  return (
    <div className={styles.selectorContainer}>
      {/* ── BREADCRUMB HEADER (hidden when parent provides nav) ── */}
      {!hideHeader && (
        <div className={styles.selectorHeader}>
          <button className={styles.selectorBackBtn} onClick={onBack}>
            <ArrowLeftIcon size={16} />
          </button>
          <div className={styles.selectorBreadcrumb}>
            <span className={styles.selectorBreadcrumbParent}>Data Connection</span>
            <span className={styles.selectorBreadcrumbSep}>›</span>
            <span className={styles.selectorBreadcrumbCurrent}>New Source</span>
          </div>
          <button className={styles.selectorCancelBtn} onClick={onBack}>
            Cancelar
          </button>
        </div>
      )}

      <div className={styles.selectorBody}>
        <h2 className={styles.selectorTitle}>Seleccionar tipo de source</h2>
        <p className={styles.selectorSubtitle}>Sources</p>
        <p className={styles.selectorDesc}>
          Para conectarte a datos desde Internet o un sistema on-premises, selecciona uno de los tipos de source disponibles.
        </p>

        {/* ── SEARCH ── */}
        <div className={styles.selectorSearchWrap}>
          <SearchIcon size={15} />
          <input
            type="text"
            placeholder="Buscar source…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className={styles.selectorSearchInput}
            autoFocus
          />
        </div>

        {/* ── SOURCE GRID ── */}
        <div className={styles.sourceGrid}>
          {sorted.map(integration => {
            const protocol = getProtocolLabel(integration);
            const operations = getOperationTags(integration);
            const isComingSoon = integration.isComingSoon;

            return (
              <button
                key={integration.id}
                className={`${styles.sourceCard} ${isComingSoon ? styles.sourceCardDisabled : ''}`}
                onClick={() => !isComingSoon && onSelectSource(integration)}
                disabled={isComingSoon}
              >
                <div className={styles.sourceCardHeader}>
                  <div className={styles.sourceCardLogo}>
                    <Image
                      src={integration.logo}
                      alt={integration.name}
                      fill
                      style={{ objectFit: 'contain' }}
                    />
                  </div>
                  <div className={styles.sourceCardNameLine}>
                    <span className={styles.sourceCardName}>{integration.name}</span>
                    <span className={styles.sourceCardProtocol}>({protocol})</span>
                  </div>
                  {integration.isBeta && (
                    <span className={styles.sourceCardBadgeBeta}>BETA</span>
                  )}
                  {integration.isEnterprise && (
                    <span className={styles.sourceCardBadgeExp}>ENTERPRISE</span>
                  )}
                  {isComingSoon && (
                    <span className={styles.sourceCardBadgeExp}>PRÓXIMAMENTE</span>
                  )}
                </div>
                <div className={styles.sourceCardOps}>
                  {operations.map(op => (
                    <span key={op} className={styles.sourceCardOpTag}>{op}</span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>

        {sorted.length === 0 && (
          <div className={styles.selectorEmpty}>
            No se encontraron sources para &ldquo;{search}&rdquo;
          </div>
        )}
      </div>
    </div>
  );
}