// components/sources-carbon/newsource/WarehouseDestinationCard.tsx
// Versión Carbon de components/sources/newsource/WarehouseDestinationCard.tsx
// — mismo contrato de props y misma lógica de fetch/selección de Catalog +
// Schema; el picker pasa a ser un Dropdown nativo de Carbon y "crear
// schema" un botón que abre CreateSchemaModal (reutilizado tal cual, es un
// modal de overlay propio que no forma parte del look del wizard).
'use client';

import { useCallback, useEffect, useState } from 'react';
import { Tile, Dropdown, Button, InlineNotification, SkeletonText } from '@carbon/react';
import { Add, CheckmarkFilled } from '@carbon/icons-react';
import CreateSchemaModal from '@/components/workspace/tabs/warehouse/CreateSchemaModal';
import styles from './wizard.module.css';

interface SchemaNode { id: string; name: string; owner?: string | null }
interface CatalogNode { id: string; name: string; owner?: string | null; schemas: SchemaNode[] }

export interface WarehouseDestination {
  catalogId: string;
  catalogName: string;
  schemaId: string;
  schemaName: string;
}

interface Props {
  value: WarehouseDestination | null;
  onChange: (v: WarehouseDestination | null) => void;
  /** Flyout direction for the Catalog/Schema dropdowns. Defaults to 'bottom'
   *  (the wizard's own placement, plenty of room below); pass 'top' for
   *  callers that sit near the bottom of their own scroll container — e.g.
   *  DataPrep's ExploreSourceStage, where this card renders right above a
   *  pinned footer. */
  direction?: 'top' | 'bottom';
}

export default function WarehouseDestinationCard({ value, onChange, direction = 'bottom' }: Props) {
  const [catalogs, setCatalogs] = useState<CatalogNode[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [catalogId, setCatalogId] = useState<string | null>(value?.catalogId ?? null);
  const [schemaModalOpen, setSchemaModalOpen] = useState(false);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadCatalogs = useCallback(async (): Promise<CatalogNode[] | null> => {
    try {
      const r = await fetch('/api/dataspace/catalog');
      const c = await r.json();
      const list: CatalogNode[] = c?.catalogs ?? [];
      setCatalogs(list);
      setLoadError(false);
      return list;
    } catch {
      setCatalogs([]);
      setLoadError(true);
      return null;
    }
  }, []);

  useEffect(() => { loadCatalogs(); }, [loadCatalogs]);

  useEffect(() => {
    if (value?.catalogId && value.catalogId !== catalogId) setCatalogId(value.catalogId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.catalogId]);

  const selectedCatalog = catalogs?.find((c) => c.id === catalogId) ?? null;
  const schemas = selectedCatalog?.schemas ?? [];
  const selectedSchema = schemas.find((s) => s.id === value?.schemaId) ?? null;

  const pickCatalog = (c: CatalogNode | null) => {
    setCatalogId(c?.id ?? null);
    if (value && (!c || value.catalogId !== c.id)) onChange(null);
  };
  const pickSchema = (s: SchemaNode | null) => {
    if (!selectedCatalog || !s) return;
    onChange({ catalogId: selectedCatalog.id, catalogName: selectedCatalog.name, schemaId: s.id, schemaName: s.name });
  };

  const submitNewSchema = async (name: string, comment: string) => {
    if (!selectedCatalog || modalBusy) return;
    setModalBusy(true); setModalError(null);
    try {
      const res = await fetch('/api/dataspace/schemas', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId: selectedCatalog.id, name, comment: comment || undefined }),
      });
      if (!res.ok) { const e = await res.json().catch(() => ({})); setModalError(e?.message || 'No se pudo crear el schema'); return; }
      const created = await res.json().catch(() => ({} as any));
      const list = await loadCatalogs();
      setSchemaModalOpen(false);
      const cat = list?.find((c) => c.id === selectedCatalog.id) ?? selectedCatalog;
      if (created?.id) onChange({ catalogId: cat.id, catalogName: cat.name, schemaId: created.id, schemaName: created.name ?? name });
    } finally { setModalBusy(false); }
  };

  const fqnPreview = value ? `${value.catalogName}.${value.schemaName}.<tabla>` : null;

  return (
    <Tile className={styles.card}>
      <h4 className={styles.cardHeading}>Warehouse location.</h4>
      <p className={styles.cardHint}>
        Choose where the data will be stored by selecting a catalog and schema.<strong></strong> {' '}
        <strong></strong>  <code className={styles.summaryCode}></code>
      </p>

      {catalogs === null ? (
        <SkeletonText width="45%" />
      ) : loadError ? (
        <InlineNotification kind="error" lowContrast hideCloseButton title="No se pudieron cargar los catálogos del Warehouse." />
      ) : catalogs.length === 0 ? (
        <InlineNotification
          kind="info"
          lowContrast
          hideCloseButton
          title="No hay catálogos todavía."
          subtitle="Crea uno en la app Warehouse para poder elegir un destino."
        />
      ) : (
        <>
          <div className={styles.warehouseDropdownRow}>
            <Dropdown
              id="warehouse-catalog"
              titleText="Catalog"
              label="Select catalog"
              direction={direction}
              items={catalogs}
              itemToString={(c: CatalogNode | null) => c?.name ?? ''}
              selectedItem={selectedCatalog}
              onChange={(d: { selectedItem: CatalogNode | null }) => pickCatalog(d.selectedItem)}
            />
            <Dropdown
              id="warehouse-schema"
              titleText="Schema"
              label="Select schema"
              direction={direction}
              items={schemas}
              itemToString={(s: SchemaNode | null) => s?.name ?? ''}
              selectedItem={selectedSchema}
              disabled={!selectedCatalog}
              onChange={(d: { selectedItem: SchemaNode | null }) => pickSchema(d.selectedItem)}
            />
            <Button
              kind="ghost"
              size="md"
              renderIcon={Add}
              disabled={!selectedCatalog}
              onClick={() => { setModalError(null); setSchemaModalOpen(true); }}
              className={styles.warehouseNewSchemaBtn}
            >
              Nuevo schema
            </Button>
          </div>

          {fqnPreview && (
            <div className={styles.warehouseFqnRow}>
              <CheckmarkFilled size={16} className={styles.warehouseFqnIcon} />
              <span>Destino: <code className={styles.summaryCode}>{fqnPreview}</code></span>
            </div>
          )}
        </>
      )}

      {schemaModalOpen && selectedCatalog && (
        <CreateSchemaModal
          catalogName={selectedCatalog.name}
          existingNames={schemas.map((s) => s.name)}
          ownerEmail={selectedCatalog.owner ?? null}
          busy={modalBusy}
          error={modalError}
          onCancel={() => { if (!modalBusy) { setSchemaModalOpen(false); setModalError(null); } }}
          onSubmit={submitNewSchema}
        />
      )}
    </Tile>
  );
}
