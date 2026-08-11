// components/sources/NewSourceSelector.tsx
// Grid of available source types — Palantir Node style
// Breadcrumb header + search + card grid with protocol labels and operation tags

'use client';

import React, { useState, useMemo } from 'react';
import Image from 'next/image';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { SearchIcon, ArrowLeftIcon } from './Icons';
import {
  IntegrationRegistry,
  IntegrationDefinition,
} from '@/app/(app)/[slug]/integraciones/lib/registry';
import { sourceSupportsCdc } from '@/lib/cdc/source-profiles';

// ============================================================================
// HELPERS
// ============================================================================

function getOperationTags(integration: IntegrationDefinition): string[] {
  // Real per-source capabilities (mirrors what the source Overview offers):
  //   • Batch syncs  — every source
  //   • Table exports — every source except HubSpot (object/CRM, no JDBC writer)
  //   • CDC syncs    — only the relational sources with a CDC engine
  //                    (PostgreSQL / SQL Server / MySQL / Oracle)
  //   • "Use in code" — generic protocol sources and streaming
  const opOverrides: Record<string, string[]> = {
    jdbc: ['Batch syncs', 'Table exports', 'Use in code'],
    restapi: ['Webhooks', 'Use in code'],
    kafka: ['Batch syncs', 'Use in code'],
  };
  if (opOverrides[integration.id]) return opOverrides[integration.id];

  const tags: string[] = ['Batch syncs'];
  if (integration.id !== 'hubspot') tags.push('Table exports');
  if (sourceSupportsCdc(integration.id)) tags.push('CDC syncs');
  return tags;
}

export function getProtocolLabel(integration: IntegrationDefinition): string | null {
  // Explicit per-source label shown in parentheses next to the name.
  // `null` → no parenthesis at all.
  const labels: Record<string, string | null> = {
    oracle: null,
    mysql: null,
    postgresql: null,
    sqlserver: null,
    jdbc: null,
    restapi: null,
    dynamodb: 'JDBC',
    hbase: 'JDBC',
    excel: 'JDBC',
    azure: 'JDBC',
    snowflake: null,
    s3: null,
    kafka: null,
    hubspot: null,
  };
  if (integration.id in labels) return labels[integration.id];

  if (['microsoft', 'calendar'].includes(integration.id)) {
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

  // `getOfferable()`, NO `getAll()`: esta rejilla es la OFERTA de fuentes nuevas, y
  // el catálogo se acotó a lo que Trino sabía federar nativamente (decisión del
  // owner 2026-08-07). ⚠️ Trino se demolió (2026-08-09) y ese criterio caducó con
  // él; sigue aplicándose pendiente de revisión — ver `deprecated?` en
  // `app/(app)/[slug]/integraciones/lib/registry.ts`.
  // Las retiradas siguen en el registro para que las conexiones YA EXISTENTES de
  // esos tipos conserven su nombre y su logo; lo que no hacen es volver a ofrecerse.
  const allIntegrations = useMemo(() => IntegrationRegistry.getOfferable(), []);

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
    return [...filtered]
      .filter(i => i.id !== 'microsoft')
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [filtered]);

  const mainSources = useMemo(() => sorted.filter(i => !i.isProtocol), [sorted]);
  const protocolSources = useMemo(() => sorted.filter(i => i.isProtocol), [sorted]);

  const renderCard = (integration: IntegrationDefinition) => {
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
              style={{
                objectFit: 'contain',
                transform: integration.id === 'azure' ? 'scale(2.2)' : undefined,
              }}
            />
          </div>
          <div className={styles.sourceCardNameLine}>
            <span className={styles.sourceCardName}>{integration.name}</span>
            {!integration.isProtocol && protocol && (
              <span className={styles.sourceCardProtocol}>({protocol})</span>
            )}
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
        {integration.isProtocol && (
          <p className={styles.sourceCardDesc}>{integration.description}</p>
        )}
        <div className={styles.sourceCardOps}>
          {operations.map(op => (
            <span key={op} className={styles.sourceCardOpTag}>{op}</span>
          ))}
        </div>
      </button>
    );
  };

  return (
    <div className={styles.selectorContainer}>
      {/* ── BREADCRUMB HEADER (hidden when parent provides nav) ── */}
      {!hideHeader && (
        <div className={styles.selectorHeader}>
          <button className={styles.selectorBackBtn} onClick={onBack}>
            <ArrowLeftIcon size={16} />
          </button>
          <div className={styles.selectorBreadcrumb}>
            <span className={styles.selectorBreadcrumbParent}>Data Gateway</span>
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
          {mainSources.map(renderCard)}
        </div>

        {/* ── PROTOCOL SOURCES ── */}
        {protocolSources.length > 0 && (
          <div className={styles.protocolSection}>
            <p className={styles.selectorSubtitle}>Protocol sources</p>
            <p className={styles.selectorDesc}>
              Elige entre los tipos de protocol source disponibles para soportar conexiones a otros sistemas.
            </p>
            <div className={styles.sourceGrid}>
              {protocolSources.map(renderCard)}
            </div>
          </div>
        )}

        {sorted.length === 0 && (
          <div className={styles.selectorEmpty}>
            No se encontraron sources para &ldquo;{search}&rdquo;
          </div>
        )}
      </div>
    </div>
  );
}
