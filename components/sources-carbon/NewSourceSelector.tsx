// components/sources-carbon/NewSourceSelector.tsx
// Versión Carbon de components/sources/NewSourceSelector.tsx — mismo
// contrato de props (drop-in), misma lógica de catálogo (getOfferable,
// protocol/operation tags) — sólo cambia la presentación.
'use client';

import { useState, useMemo } from 'react';
import Image from 'next/image';
import { Search, Tag, Button, ClickableTile } from '@carbon/react';
import { ArrowLeft } from '@carbon/icons-react';
import {
  IntegrationRegistry,
  IntegrationDefinition,
} from '@/app/(app)/[slug]/integraciones/lib/registry';
import { sourceSupportsCdc } from '@/lib/cdc/source-profiles';
import styles from './sources.module.css';

function getOperationTags(integration: IntegrationDefinition): string[] {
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
  const labels: Record<string, string | null> = {
    oracle: null, mysql: null, postgresql: null, sqlserver: null, jdbc: null, restapi: null,
    dynamodb: 'JDBC', hbase: 'JDBC', excel: 'JDBC', azure: 'JDBC',
    snowflake: null, s3: null, kafka: null, hubspot: null,
  };
  if (integration.id in labels) return labels[integration.id];
  if (['microsoft', 'calendar'].includes(integration.id)) return 'OAuth 2.0';
  return 'API Token';
}

interface NewSourceSelectorProps {
  onBack: () => void;
  onSelectSource: (integration: IntegrationDefinition) => void;
  hideHeader?: boolean;
}

export default function NewSourceSelector({ onBack, onSelectSource, hideHeader }: NewSourceSelectorProps) {
  const [search, setSearch] = useState('');

  // `getOfferable()`, no `getAll()` — el catálogo ofertado se acotó a lo que Trino
  // federaba nativamente. ⚠️ Trino se demolió (2026-08-09) y ese motivo ya no
  // existe; la decisión sigue en pie pendiente de revisión — ver el comentario de
  // `deprecated?` en `integraciones/lib/registry.ts`.
  // Las retiradas siguen en el registro sólo para que conexiones ya existentes
  // conserven nombre/logo.
  const allIntegrations = useMemo(() => IntegrationRegistry.getOfferable(), []);

  const filtered = useMemo(() => {
    if (!search.trim()) return allIntegrations;
    const q = search.toLowerCase();
    return allIntegrations.filter((i) =>
      i.name.toLowerCase().includes(q) || i.description.toLowerCase().includes(q) || i.category.toLowerCase().includes(q));
  }, [allIntegrations, search]);

  const sorted = useMemo(
    () => [...filtered].filter((i) => i.id !== 'microsoft').sort((a, b) => a.name.localeCompare(b.name)),
    [filtered],
  );
  // 3 categorías ofertadas: catálogos de datos, object storage, bases de
  // datos. `getOfferable()` ya deja fuera todo lo que no encaja en ninguna
  // (deprecated) — `mainSources` sólo sobrevive por los protocol sources,
  // que se filtran aparte más abajo.
  const catalogSources = useMemo(() => sorted.filter((i) => i.category === 'catalog'), [sorted]);
  const objectStorageSources = useMemo(() => sorted.filter((i) => i.category === 'object-storage'), [sorted]);
  const databaseSources = useMemo(() => sorted.filter((i) => i.category === 'database' && !i.isProtocol), [sorted]);
  const mainSources = useMemo(
    () => sorted.filter((i) => !i.isProtocol && !['catalog', 'object-storage', 'database'].includes(i.category)),
    [sorted],
  );
  const protocolSources = useMemo(() => sorted.filter((i) => i.isProtocol), [sorted]);

  const renderCard = (integration: IntegrationDefinition) => {
    const protocol = getProtocolLabel(integration);
    const operations = getOperationTags(integration);
    const isComingSoon = integration.isComingSoon;

    return (
      <ClickableTile
        key={integration.id}
        className={styles.sourceCard}
        onClick={() => onSelectSource(integration)}
        disabled={isComingSoon}
      >
        <div className={styles.sourceCardHeader}>
          <div className={styles.sourceCardLogo}>
            <Image src={integration.logo} alt={integration.name} fill style={{ objectFit: 'contain', transform: integration.id === 'azure' ? 'scale(2.2)' : undefined }} />
          </div>
          <div className={styles.sourceCardNameLine}>
            <span className={styles.sourceCardName}>{integration.name}</span>
            {!integration.isProtocol && protocol && <span className={styles.sourceCardProtocol}>({protocol})</span>}
          </div>
          {integration.isBeta && <Tag type="purple" size="sm">BETA</Tag>}
          {integration.isEnterprise && <Tag type="teal" size="sm">ENTERPRISE</Tag>}
        </div>
        {integration.isProtocol && <p className={styles.sourceCardDesc}>{integration.description}</p>}
        <div className={styles.sourceCardOps}>
          {operations.map((op) => <Tag key={op} type="gray" size="sm">{op}</Tag>)}
        </div>
      </ClickableTile>
    );
  };

  return (
    <div className={styles.selectorContainer}>
      {!hideHeader && (
        <div className={styles.selectorHeader}>
          <Button kind="ghost" size="sm" hasIconOnly iconDescription="Back" renderIcon={ArrowLeft} onClick={onBack} />
          <div className={styles.selectorBreadcrumb}>
            <span className={styles.selectorBreadcrumbParent}>Data Origins</span>
            <span className={styles.selectorBreadcrumbSep}>›</span>
            <span>New Source</span>
          </div>
          <Button kind="ghost" size="sm" onClick={onBack}>Cancelar</Button>
        </div>
      )}

      <div className={styles.selectorBody}>
        <h2 className={styles.overviewTitle}>Seleccionar tipo de source</h2>

        <Search size="lg" labelText="Buscar source" placeholder="Buscar source…" value={search} onChange={(e) => setSearch(e.target.value)} className={styles.selectorSearch} autoFocus />

        {catalogSources.length > 0 && (
          <div className={styles.protocolSection}>
            <p className={styles.sectionLabel}>Catalogs</p>
            <div className={styles.sourceGrid}>{catalogSources.map(renderCard)}</div>
          </div>
        )}

        {objectStorageSources.length > 0 && (
          <div className={styles.protocolSection}>
            <p className={styles.sectionLabel}>Object storage</p>
            <div className={styles.sourceGrid}>{objectStorageSources.map(renderCard)}</div>
          </div>
        )}

        {databaseSources.length > 0 && (
          <div className={styles.protocolSection}>
            <p className={styles.sectionLabel}>Databases</p>
            <div className={styles.sourceGrid}>{databaseSources.map(renderCard)}</div>
          </div>
        )}

        <div className={styles.sourceGrid}>{mainSources.map(renderCard)}</div>

        {protocolSources.length > 0 && (
          <div className={styles.protocolSection}>
            <p className={styles.sectionLabel}>Protocol sources</p>
            <p className={styles.overviewSubtitle}>
              Elige entre los tipos de protocol source disponibles para soportar conexiones a otros sistemas.
            </p>
            <div className={styles.sourceGrid}>{protocolSources.map(renderCard)}</div>
          </div>
        )}

        {sorted.length === 0 && (
          <p className={styles.noResults}>No se encontraron sources para &ldquo;{search}&rdquo;</p>
        )}
      </div>
    </div>
  );
}
