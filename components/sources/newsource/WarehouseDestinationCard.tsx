// components/sources/newsource/WarehouseDestinationCard.tsx
//
// Step 2 · Warehouse destination card (sits BELOW the Source location card).
//
// Post data/Files decoupling: the Source ITEM lives in Project & Files, but the
// actual data (tables synced/streamed from the source) lands in the Warehouse,
// addressed UC-style as `catalog.schema.<table>`. This card captures that
// default destination — a Catalog + a Schema — driven by /api/dataspace/catalog
// (the same facade the Warehouse app consumes).
//
// Databricks note: this is the DATA destination (the pipeline "target"), NOT the
// "Event log location" (that's a separate, optional operational-log target for
// audits / data-quality / errors — deferred as an Advanced option).
//
// Emits a WarehouseDestination up to the wizard; the connect endpoint receives
// it in its payload. Inline "create schema" reuses CreateSchemaModal.

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import CreateSchemaModal from '@/components/workspace/tabs/warehouse/CreateSchemaModal';

// ── Types (mirror of /api/dataspace/catalog) ──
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
}

const CATALOG_ICON = 'cubes';
const SCHEMA_ICON = 'curly-braces';

export default function WarehouseDestinationCard({ value, onChange }: Props) {
  const [catalogs, setCatalogs] = useState<CatalogNode[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [catalogId, setCatalogId] = useState<string | null>(value?.catalogId ?? null);
  const [open, setOpen] = useState<'catalog' | 'schema' | null>(null);

  // Create-schema modal state (reuses the Warehouse modal).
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

  // Reflect an externally-restored value (e.g. OAuth round-trip).
  useEffect(() => {
    if (value?.catalogId && value.catalogId !== catalogId) setCatalogId(value.catalogId);
  }, [value?.catalogId]); // eslint-disable-line

  const selectedCatalog = catalogs?.find((c) => c.id === catalogId) ?? null;
  const schemas = selectedCatalog?.schemas ?? [];

  const pickCatalog = (c: CatalogNode) => {
    setOpen(null);
    setCatalogId(c.id);
    // Changing catalog invalidates any schema chosen under the previous one.
    if (value && value.catalogId !== c.id) onChange(null);
  };
  const pickSchema = (s: SchemaNode) => {
    setOpen(null);
    if (!selectedCatalog) return;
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
      // Auto-select the freshly created schema as the destination.
      const cat = list?.find((c) => c.id === selectedCatalog.id) ?? selectedCatalog;
      if (created?.id) onChange({ catalogId: cat.id, catalogName: cat.name, schemaId: created.id, schemaName: created.name ?? name });
    } finally { setModalBusy(false); }
  };

  const fqnPreview = value ? `${value.catalogName}.${value.schemaName}.<tabla>` : null;

  return (
    <div className={styles.wizCard}>
      <div className={styles.wizCardHeaderRow}>
        <span className={styles.wizCardHeaderIcon}>{renderIconByName('cloud-server', 18, '#a0522d')}</span>
        <h4 className={styles.wizCardHeading}>Destino en el Warehouse</h4>
      </div>

      <p style={D.intro}>
        Aquí aterrizan las <b style={{ color: 'var(--ws-text-secondary, #5c7080)' }}>tablas</b> que se sincronicen o streameen desde el source
        — no en Project & Files. Elige el <b>Catalog</b> y el <b>Schema</b> destino; cada tabla se direccionará como <code style={D.code}>catalog.schema.tabla</code>.
      </p>

      {/* ── Loading / empty states ── */}
      {catalogs === null ? (
        <div style={D.stateHint}>Cargando catálogos…</div>
      ) : loadError ? (
        <div style={D.stateHint}>No se pudieron cargar los catálogos del Warehouse.</div>
      ) : catalogs.length === 0 ? (
        <div style={D.stateHint}>
          No hay catálogos todavía. Crea uno en la app <b>Warehouse</b> para poder elegir un destino.
        </div>
      ) : (
        <>
          <div style={D.row}>
            {/* Catalog dropdown */}
            <Dropdown
              icon={CATALOG_ICON}
              placeholder="Select catalog"
              valueLabel={selectedCatalog?.name ?? null}
              isOpen={open === 'catalog'}
              onToggle={() => setOpen(open === 'catalog' ? null : 'catalog')}
              onClose={() => setOpen(null)}
            >
              {catalogs.map((c) => (
                <button key={c.id} type="button" className="whd-opt" style={D.opt} onClick={() => pickCatalog(c)}>
                  <span style={D.optIcon}>{renderIconByName(CATALOG_ICON, 14, 'var(--ws-text-secondary,#8b949e)')}</span>
                  <span style={D.optLabel}>{c.name}</span>
                  {c.id === catalogId && <span style={D.optCheck}>{renderIconByName('tick', 13, '#3fb950')}</span>}
                </button>
              ))}
            </Dropdown>

            {/* Schema dropdown */}
            <Dropdown
              icon={SCHEMA_ICON}
              placeholder="Select schema"
              valueLabel={value?.schemaName ?? null}
              disabled={!selectedCatalog}
              isOpen={open === 'schema'}
              onToggle={() => setOpen(open === 'schema' ? null : 'schema')}
              onClose={() => setOpen(null)}
            >
              {schemas.map((s) => (
                <button key={s.id} type="button" className="whd-opt" style={D.opt} onClick={() => pickSchema(s)}>
                  <span style={D.optIcon}>{renderIconByName(SCHEMA_ICON, 14, 'var(--ws-text-secondary,#8b949e)')}</span>
                  <span style={D.optLabel}>{s.name}</span>
                  {s.id === value?.schemaId && <span style={D.optCheck}>{renderIconByName('tick', 13, '#3fb950')}</span>}
                </button>
              ))}
              {schemas.length === 0 && <div style={D.optEmpty}>Este catalog no tiene schemas.</div>}
              <button type="button" className="whd-opt" style={{ ...D.opt, ...D.optCreate }} onClick={() => { setOpen(null); setModalError(null); setSchemaModalOpen(true); }}>
                <span style={D.optIcon}>{renderIconByName('plus', 13, '#238551')}</span>
                <span style={{ ...D.optLabel, color: '#238551', fontWeight: 600 }}>Crear nuevo schema</span>
              </button>
            </Dropdown>
          </div>

          {fqnPreview && (
            <div style={D.fqnRow}>
              {renderIconByName('tick-circle', 14, '#3fb950')}
              <span>Destino: <code style={D.code}>{fqnPreview}</code></span>
            </div>
          )}
        </>
      )}

      <style>{WHD_CSS}</style>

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
    </div>
  );
}

// ── Dropdown (theme-aware, var(--ws-*) tokens like the wizard popover) ──
function Dropdown({
  icon, placeholder, valueLabel, disabled, isOpen, onToggle, onClose, children,
}: {
  icon: string; placeholder: string; valueLabel: string | null; disabled?: boolean;
  isOpen: boolean; onToggle: () => void; onClose: () => void; children: React.ReactNode;
}) {
  return (
    <div style={D.ddWrap}>
      <button
        type="button"
        className="whd-trigger"
        style={{ ...D.trigger, ...(disabled ? D.triggerDisabled : {}) }}
        onClick={() => { if (!disabled) onToggle(); }}
        disabled={disabled}
      >
        <span style={D.triggerIcon}>{renderIconByName(icon, 15, 'var(--ws-text-tertiary,#8b949e)')}</span>
        <span style={{ ...D.triggerLabel, color: valueLabel ? 'var(--ws-text,#1c2127)' : 'var(--ws-text-tertiary,#8b949e)' }}>
          {valueLabel ?? placeholder}
        </span>
        <span style={{ ...D.triggerChevron, transform: isOpen ? 'rotate(180deg)' : 'none' }}>
          {renderIconByName('chevron-down', 14, 'var(--ws-text-tertiary,#8b949e)')}
        </span>
      </button>
      {isOpen && (
        <>
          <div style={D.backdrop} onClick={onClose} />
          <div style={D.panel}>{children}</div>
        </>
      )}
    </div>
  );
}

const D: Record<string, React.CSSProperties> = {
  intro: { fontSize: 12.5, lineHeight: 1.55, color: 'var(--ws-text-tertiary, #5c7080)', margin: '0 0 16px' },
  code: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, background: 'var(--ws-bg, rgba(127,127,127,0.12))', padding: '1px 5px', borderRadius: 3 },
  stateHint: { fontSize: 12.5, lineHeight: 1.5, color: 'var(--ws-text-tertiary, #8b949e)', padding: '10px 12px', border: '1px dashed var(--ws-border, rgba(127,127,127,0.25))', borderRadius: 4 },
  row: { display: 'flex', gap: 10, flexWrap: 'wrap' },
  ddWrap: { position: 'relative', flex: 1, minWidth: 200 },
  trigger: { display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #dce0e5)', borderRadius: 3, padding: '9px 11px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, textAlign: 'left' },
  triggerDisabled: { opacity: 0.5, cursor: 'not-allowed' },
  triggerIcon: { display: 'inline-flex', flexShrink: 0 },
  triggerLabel: { flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  triggerChevron: { display: 'inline-flex', flexShrink: 0, transition: 'transform 0.15s' },
  backdrop: { position: 'fixed', inset: 0, zIndex: 40 },
  panel: { position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, maxHeight: 240, overflowY: 'auto', background: 'var(--ws-bg-elevated, #fff)', border: '1px solid var(--ws-border, #dce0e5)', borderRadius: 4, boxShadow: '0 8px 24px rgba(0,0,0,0.18)', padding: 4, zIndex: 41 },
  opt: { display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: 'transparent', border: 'none', borderRadius: 3, padding: '7px 9px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12.5, color: 'var(--ws-text, #1c2127)', textAlign: 'left' },
  optIcon: { display: 'inline-flex', flexShrink: 0 },
  optLabel: { flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  optCheck: { display: 'inline-flex', flexShrink: 0 },
  optEmpty: { fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)', padding: '7px 9px' },
  optCreate: { borderTop: '1px solid var(--ws-border, rgba(127,127,127,0.18))', marginTop: 4, paddingTop: 9 },
  fqnRow: { display: 'flex', alignItems: 'center', gap: 7, marginTop: 14, fontSize: 12, color: 'var(--ws-text-secondary, #5c7080)' },
};

const WHD_CSS = `
.whd-trigger:hover:not(:disabled) { border-color: var(--ws-border-strong, #a0522d) !important; }
.whd-opt:hover { background: var(--ws-hover, rgba(127,127,127,0.10)) !important; }
`;
