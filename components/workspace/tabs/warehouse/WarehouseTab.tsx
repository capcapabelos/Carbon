'use client';
// ============================================================================
// Warehouse — la interfaz Unity-Catalog-style sobre el TRIDENTE del cliente.
//   Árbol (izq)  = Catalog → Schema → Dataset/Volume (modelo W0/W1) + shares EDC
//   Detalle (der)= metadata/gobernanza de PG + sample data (bytes R2/Iceberg)
// Consume la facade vía /api/dataspace/* → es el PRIMER puerto real del router.
// ============================================================================
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';
import CreateSchemaModal from '@/components/workspace/tabs/warehouse/CreateSchemaModal';
import UploadFilesModal from '@/components/workspace/tabs/projects/UploadFilesModal';
import CreateMediaSetModal, { type MediaSetCreatePayload } from '@/components/workspace/tabs/projects/CreateMediaSetModal';
import WarehouseDestinationCard, { type WarehouseDestination } from '@/components/sources/newsource/WarehouseDestinationCard';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { warehouseKind, warehouseKindToAssetKind } from '@/lib/datasets/warehouse-kind';
import { tierOrNull, nextTier, TIER_META, type DatasetTier } from '@/lib/datasets/tier';
import TierBadge from '@/components/workspace/shared/TierBadge';
import { toast } from 'sonner';

const ACCENT = '#a0522d';
const VOLUME_COLOR = '#a371f7';
const DATASET_COLOR = '#2D8659'; // verde reglamentario del dataset (mismo que la app Datasets)
const UNSTRUCTURED_COLOR = '#8A9BA8'; // gris intermedio (mismo que Lineage/Files para unstructured)

// Perfilado hairline — misma fórmula que la vista detallada del dataset
// (DataAssetView.tsx) y AppTopBar.module.css .barStrong: un gris definido
// derivado de --ws-text-tertiary, en vez del --ws-border por defecto (demasiado
// tenue) — para los cortes de sección (sidebar/main, header/body, rail, grid).
const HAIRLINE = 'color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)';
const LINE = `1px solid ${HAIRLINE}`;

// ── Tipos (espejo de las rutas) ──────────────────────────────────────────────
interface DsItem {
  id: string; name: string; display_name?: string; service?: string; status?: string;
  content_type?: string | null; tier?: DatasetTier | string | null;
  row_count?: number; column_count?: number; size_bytes?: number; schema_id?: string;
  file_id?: string; updated_at?: string; created_at?: string; created_by?: string;
  description?: string | null;
}
interface SchemaNode { id: string; name: string; comment?: string | null; created_at?: string | null; owner?: string | null; datasets: DsItem[]; volumes: DsItem[]; unstructuredDatasets: DsItem[] }
interface CatalogNode { id: string; name: string; comment?: string | null; created_at?: string | null; owner?: string | null; schemas: SchemaNode[] }
interface Share { id: string; counterparty?: string; asset_id?: string; state?: string; target_dataset_id?: string | null; created_at?: string }
interface Catalog { catalogs: CatalogNode[]; shares: Share[] }
interface SchemaCol { name: string; type?: string; nullable?: boolean; isPrimaryKey?: boolean }
interface Descriptor {
  datasetId: string; name?: string; kind?: string; namespace: string; schema: SchemaCol[];
  freshness: { source: string; policy: string; caughtUp: boolean; hasSnapshot: boolean; identityReady: boolean; snapshotId: number | null; reason: string };
  governance: { service?: string; tags?: string[]; classification?: string; provenance?: any; schemaVersionId?: string };
}
interface Txn { id: string; type: string; status: string; row_count?: number; size_bytes?: number; created_at?: string; committed_at?: string }
type SelPath = { catalog: string; schema: string } | null;
type CreateState = { type: 'catalog' } | { type: 'schema'; catalogId: string } | null;

const TABS = ['Overview', 'Sample Data', 'Permissions', 'Details', 'History', 'Lineage', 'Insights', 'Quality'] as const;
type Tab = typeof TABS[number];

// Menú "Create" (estilo Unity Catalog). Solo 'catalog' está cableado; el resto
// son placeholders hasta su fase (volume=W2, credential/connection=W3, …).
type CreateMenuItem = { key: string; label: string; icon: string; soon?: boolean };
const CREATE_MENU: CreateMenuItem[] = [
  // Push volumes into the Warehouse (moved here from Project & Files): a media set
  // or an unstructured dataset, both Warehouse-native (no Files satellite).
  { key: 'upload-files', label: 'Upload files', icon: 'cloud-upload' },
  { key: 'create-media-set', label: 'Create a media set', icon: 'media' },
  { key: 'catalog', label: 'Create a catalog', icon: 'cubes' },
  { key: 'external-location', label: 'Create an external location', icon: 'globe-network', soon: true },
  { key: 'volume', label: 'Create a volume', icon: 'box', soon: true },
  { key: 'credential', label: 'Create a credential', icon: 'key', soon: true },
  { key: 'connection', label: 'Create a connection', icon: 'data-connection', soon: true },
  { key: 'service', label: 'Create a service', icon: 'application', soon: true },
];

function Bp({ name, size = 16, color = 'currentColor' }: { name: string; size?: number; color?: string }) {
  return renderIconByName(name, size, color) ?? <span style={{ width: size, height: size, display: 'inline-block' }} />;
}
const fmtNum = (n?: number) => (n == null ? '—' : n.toLocaleString('en-US'));
const fmtBytes = (n?: number) => {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};
const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleString() : '—');
const sourceLabel = (src?: string) => (src === 'iceberg' ? 'Iceberg · Lakekeeper → R2' : src === 'postgres' ? 'Postgres' : '—');

// ── Descripción editable (Catalog / Schema / Item) — click para editar, blur
// o Cmd/Ctrl+Enter para guardar, Escape para descartar. Reemplaza el
// placeholder hardcodeado "Sin descripción." de las 3 vistas de detalle.
function EditableDescription({ value, onSave }: { value?: string | null; onSave: (v: string | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!editing) setDraft(value ?? ''); }, [value, editing]);

  const commit = async () => {
    if (busy) return;
    const next = draft.trim() || null;
    if (next === (value ?? null)) { setEditing(false); return; }
    setBusy(true);
    try { await onSave(next); setEditing(false); } finally { setBusy(false); }
  };
  const cancel = () => { setDraft(value ?? ''); setEditing(false); };

  if (!editing) {
    return (
      <p
        className="ds-desc-edit"
        style={{ ...S.desc, ...(value ? {} : { color: 'var(--ws-text-tertiary, #8b949e)', fontStyle: 'italic' }) }}
        onClick={() => setEditing(true)}
        title="Click para editar"
      >
        {value || 'Sin descripción. Click para añadir una.'}
      </p>
    );
  }
  return (
    <textarea
      autoFocus
      rows={3}
      value={draft}
      disabled={busy}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel();
        else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); }
      }}
      placeholder="Añade una descripción…"
      style={S.descInput}
    />
  );
}

export default function WarehouseTab({ deepState }: { deepState?: Record<string, any> }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [selected, setSelected] = useState<DsItem | null>(null);
  const [selPath, setSelPath] = useState<SelPath>(null);
  const [selectedCatalog, setSelectedCatalog] = useState<CatalogNode | null>(null);
  const [selectedSchema, setSelectedSchema] = useState<{ catalog: CatalogNode; schema: SchemaNode } | null>(null);
  const [tab, setTab] = useState<Tab>('Overview');
  const [descriptor, setDescriptor] = useState<Descriptor | null>(null);
  const [history, setHistory] = useState<Txn[]>([]);
  const [sample, setSample] = useState<{ rows: any[]; source: string; schema: SchemaCol[] } | null>(null);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [openShares, setOpenShares] = useState(false);
  const [openOrg, setOpenOrg] = useState(true);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState<CreateState>(null);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  // Modal "Create a new schema" (Unity-Catalog-style). Reemplaza al input inline
  // para el schema; el catalog sigue creándose inline en el árbol.
  const [schemaModal, setSchemaModal] = useState<{ catalogId: string; catalogName: string; ownerEmail?: string | null; existingNames: string[] } | null>(null);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const plusRef = useRef<HTMLButtonElement>(null);
  // ── Warehouse-native "Upload files" / "Create a media set" (moved from Files) ──
  // The Create menu sits at the org root, so the destination is NOT implied by
  // where the user clicked. A destination picker (catalog.schema) gates both
  // flows so the user always knows where the files land — pre-seeded from the
  // selected schema when there is one.
  const [uploadOpen, setUploadOpen] = useState(false);
  const [mediaSetOpen, setMediaSetOpen] = useState(false);
  const [destPickerFor, setDestPickerFor] = useState<'upload' | 'media-set' | null>(null);
  const [warehouseDest, setWarehouseDest] = useState<WarehouseDestination | null>(null);

  const load = useCallback((initial = false) => {
    return fetch('/api/dataspace/catalog').then((r) => r.json()).then((c: Catalog) => {
      setCatalog(c);
      if (initial) {
        const ex = new Set<string>();
        // Deep-links desde el breadcrumb del Preview: abrir el detalle de un
        // catálogo / schema (resueltos por nombre) o re-seleccionar un item.
        if (deepState?.openSchema) {
          const cat = (c.catalogs || []).find((x) => x.name === deepState.openSchema.catalog);
          const sc = cat?.schemas.find((x) => x.name === deepState.openSchema.schema);
          if (cat && sc) { setSelectedSchema({ catalog: cat, schema: sc }); ex.add(cat.id); ex.add(sc.id); }
        } else if (deepState?.openCatalog) {
          const cat = (c.catalogs || []).find((x) => x.name === deepState.openCatalog);
          if (cat) { setSelectedCatalog(cat); ex.add(cat.id); }
        } else if (deepState?.selectedItemId) {
          for (const cat of c.catalogs || []) {
            for (const s of cat.schemas) {
              const hit = [...s.datasets, ...s.volumes, ...s.unstructuredDatasets].find((d) => d.id === deepState.selectedItemId);
              if (hit) { setSelected(hit); setSelPath({ catalog: cat.name, schema: s.name }); ex.add(cat.id); ex.add(s.id); }
            }
          }
        }
        setExpanded(ex);
      }
    }).catch(() => setCatalog({ catalogs: [], shares: [] }));
  }, [deepState]);

  useEffect(() => { load(true); }, []); // eslint-disable-line

  // Re-fetch cuando algo muta el Warehouse desde otra vista (p.ej. un RENAME
  // en el SQL editor) — sin recargar la página y sin colapsar el árbol.
  useEffect(() => {
    const onChange = () => { load(false); };
    window.addEventListener('warehouse:changed', onChange);
    return () => window.removeEventListener('warehouse:changed', onChange);
  }, [load]);

  // Al seleccionar → descriptor + historial (facade schemaOnly + ledger).
  useEffect(() => {
    if (!selected) return;
    setDescriptor(null); setHistory([]); setSample(null); setTab('Overview');
    fetch(`/api/dataspace/item?datasetId=${selected.id}`)
      .then((r) => r.json())
      .then((d) => { setDescriptor(d.descriptor ?? null); setHistory(d.history ?? []); })
      .catch(() => {});
  }, [selected?.id]); // eslint-disable-line

  // Sample data perezoso (facade read → R2/Iceberg).
  useEffect(() => {
    if (tab !== 'Sample Data' || !selected || sample) return;
    setSampleLoading(true);
    fetch(`/api/dataspace/item/sample?datasetId=${selected.id}&limit=50`)
      .then((r) => r.json())
      .then((s) => setSample({ rows: s.rows ?? [], source: s.source ?? '', schema: s.schema ?? [] }))
      .catch(() => setSample({ rows: [], source: '', schema: [] }))
      .finally(() => setSampleLoading(false));
  }, [tab, selected?.id]); // eslint-disable-line

  const toggle = (id: string) => setExpanded((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const q = search.trim().toLowerCase();
  const matchDs = (d: DsItem) => !q || (d.display_name || d.name).toLowerCase().includes(q);
  const selectLeaf = (d: DsItem, catName: string, schemaName: string) => { setSelected(d); setSelectedCatalog(null); setSelectedSchema(null); setSelPath({ catalog: catName, schema: schemaName }); };
  const allLeaves = (): DsItem[] => (catalog?.catalogs || []).flatMap((c) => c.schemas.flatMap((s) => [...s.datasets, ...s.volumes, ...s.unstructuredDatasets]));

  // ── Create catalog / schema (inline) ──
  const startCreate = (c: NonNullable<CreateState>) => {
    setNewName(''); setCreating(c);
    if (c.type === 'schema') { setOpenOrg(true); setExpanded((p) => new Set(p).add(c.catalogId)); }
  };
  const cancelCreate = () => { setCreating(null); setNewName(''); };
  const submitCreate = async () => {
    const name = newName.trim();
    if (!name || !creating || busy) return;
    setBusy(true);
    try {
      const res = creating.type === 'catalog'
        ? await fetch('/api/dataspace/catalogs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
        : await fetch('/api/dataspace/schemas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ catalogId: creating.catalogId, name }) });
      if (res.ok) { await load(false); cancelCreate(); }
      else { const e = await res.json().catch(() => ({})); alert(e?.message || 'No se pudo crear'); }
    } finally { setBusy(false); }
  };
  const onCreateKey = (e: React.KeyboardEvent) => { if (e.key === 'Enter') submitCreate(); if (e.key === 'Escape') cancelCreate(); };

  // ── Create schema (modal Unity-Catalog-style) ──
  const openSchemaModal = (catalogId: string) => {
    const cat = (catalog?.catalogs || []).find((c) => c.id === catalogId);
    setSchemaError(null);
    setSchemaModal({ catalogId, catalogName: cat?.name || '', ownerEmail: cat?.owner ?? null, existingNames: (cat?.schemas || []).map((s) => s.name) });
  };
  const submitSchema = async (name: string, comment: string) => {
    if (!schemaModal || busy) return;
    setBusy(true); setSchemaError(null);
    try {
      const res = await fetch('/api/dataspace/schemas', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId: schemaModal.catalogId, name, comment: comment || undefined }),
      });
      if (res.ok) { await load(false); setSchemaModal(null); }
      else { const e = await res.json().catch(() => ({})); setSchemaError(e?.message || 'No se pudo crear el schema'); }
    } finally { setBusy(false); }
  };

  // ── Menú Create (dropdown fixed, para no recortarlo el overflow del árbol) ──
  const openCreateMenu = () => {
    const r = plusRef.current?.getBoundingClientRect();
    if (r) setMenuPos({ top: r.bottom + 4, left: Math.max(8, r.right - 214) });
    setMenuOpen(true);
  };
  // Pre-seed the destination from the selected schema (if any) so the picker
  // opens on the user's current location; otherwise they pick one.
  const openDestPicker = (kind: 'upload' | 'media-set') => {
    setWarehouseDest(selectedSchema
      ? { catalogId: selectedSchema.catalog.id, catalogName: selectedSchema.catalog.name, schemaId: selectedSchema.schema.id, schemaName: selectedSchema.schema.name }
      : null);
    setDestPickerFor(kind);
  };

  const menuAction = (key: string) => {
    setMenuOpen(false);
    if (key === 'catalog') startCreate({ type: 'catalog' });
    else if (key === 'upload-files') openDestPicker('upload');
    else if (key === 'create-media-set') openDestPicker('media-set');
    // los demás items son placeholders ("soon") hasta su fase — no-op por ahora.
  };

  // ── Warehouse-native upload handlers ──
  // Destination = the picked catalog.schema (its schema_id). No projectId sent:
  // the backing dataset has file_id NULL (no Files satellite) and the server
  // resolves the NOT-NULL project_id FK.
  const destLabel = warehouseDest ? `${warehouseDest.catalogName}.${warehouseDest.schemaName}` : 'main.default';

  const uploadToWarehouse = useCallback(async (p: { files: File[]; kind: 'media-set' | 'unstructured'; schemaLabel?: string; multimodal?: boolean }) => {
    if (!p.files.length) return;
    const sid = warehouseDest?.schemaId ?? null;
    try {
      const fd = new FormData();
      fd.append('warehouseNative', 'true');
      if (sid) fd.append('schemaId', sid);
      if (p.schemaLabel) fd.append('schemaLabel', p.schemaLabel);
      fd.append('multimodal', String(!!p.multimodal));
      p.files.forEach((f) => fd.append('file', f));
      const url = p.kind === 'media-set' ? '/api/projects/media-set' : '/api/projects/unstructured-dataset';
      const resp = await fetch(url, { method: 'POST', body: fd });
      if (!resp.ok) throw new Error('upload failed');
      toast.success(p.kind === 'media-set' ? 'Media set created' : 'Unstructured dataset created');
      await load(false);
    } catch {
      toast.error('Upload failed');
    }
  }, [warehouseDest, load]);

  const createMediaSetWarehouse = useCallback(async (payload: MediaSetCreatePayload) => {
    const sid = warehouseDest?.schemaId ?? null;
    const resp = await fetch('/api/projects/media-set', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ warehouseNative: true, schemaId: sid, ...payload }),
    });
    if (!resp.ok) {
      const e = await resp.json().catch(() => ({}));
      toast.error(e.message || e.error || 'Failed to create media set');
      throw new Error('create_failed');
    }
    toast.success('Media set created');
    setMediaSetOpen(false);
    await load(false);
  }, [warehouseDest, load]);

  // ── Descripciones editables (Catalog / Schema / Item) ──
  // Actualiza el estado local en vez de recargar el árbol entero: más rápido
  // y evita que selectedCatalog/selectedSchema/selected queden con la
  // referencia vieja (setCatalog no los toca).
  const saveCatalogComment = useCallback(async (catalogId: string, comment: string | null) => {
    const res = await fetch(`/api/dataspace/catalogs/${catalogId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ comment }),
    });
    if (!res.ok) { toast.error('No se pudo guardar la descripción'); throw new Error('patch_failed'); }
    setCatalog((c) => c ? { ...c, catalogs: c.catalogs.map((cat) => cat.id === catalogId ? { ...cat, comment } : cat) } : c);
    setSelectedCatalog((sc) => sc && sc.id === catalogId ? { ...sc, comment } : sc);
  }, []);

  const saveSchemaComment = useCallback(async (catalogId: string, schemaId: string, comment: string | null) => {
    const res = await fetch(`/api/dataspace/schemas/${schemaId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ comment }),
    });
    if (!res.ok) { toast.error('No se pudo guardar la descripción'); throw new Error('patch_failed'); }
    setCatalog((c) => c ? {
      ...c,
      catalogs: c.catalogs.map((cat) => cat.id !== catalogId ? cat : {
        ...cat, schemas: cat.schemas.map((s) => s.id === schemaId ? { ...s, comment } : s),
      }),
    } : c);
    setSelectedSchema((sel) => sel && sel.schema.id === schemaId ? { ...sel, schema: { ...sel.schema, comment } } : sel);
  }, []);

  const saveItemDescription = useCallback(async (itemId: string, description: string | null) => {
    const res = await fetch(`/api/dataspace/datasets/${itemId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ description }),
    });
    if (!res.ok) { toast.error('No se pudo guardar la descripción'); throw new Error('patch_failed'); }
    setSelected((s) => s && s.id === itemId ? { ...s, description } : s);
    const patchList = (arr: DsItem[]) => arr.map((d) => d.id === itemId ? { ...d, description } : d);
    setCatalog((c) => c ? {
      ...c,
      catalogs: c.catalogs.map((cat) => ({
        ...cat,
        schemas: cat.schemas.map((s) => ({
          ...s, datasets: patchList(s.datasets), volumes: patchList(s.volumes), unstructuredDatasets: patchList(s.unstructuredDatasets),
        })),
      })),
    } : c);
  }, []);

  // Medallion — promociona el item al siguiente tier (bronze→silver→gold). El
  // endpoint valida el salto (solo +1 escalón); aquí solo pintamos el resultado.
  const promoteItem = useCallback(async (itemId: string, to: DatasetTier) => {
    const res = await fetch(`/api/dataspace/datasets/${itemId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tier: to }),
    });
    if (!res.ok) { toast.error('No se pudo promocionar el dataset'); throw new Error('promote_failed'); }
    toast.success(`Promocionado a ${TIER_META[to].label}`);
    setSelected((s) => s && s.id === itemId ? { ...s, tier: to } : s);
    const patchList = (arr: DsItem[]) => arr.map((d) => d.id === itemId ? { ...d, tier: to } : d);
    setCatalog((c) => c ? {
      ...c,
      catalogs: c.catalogs.map((cat) => ({
        ...cat,
        schemas: cat.schemas.map((s) => ({
          ...s, datasets: patchList(s.datasets), volumes: patchList(s.volumes), unstructuredDatasets: patchList(s.unstructuredDatasets),
        })),
      })),
    } : c);
  }, []);

  return (
    <div style={S.root}>
      <style>{DS_CSS}</style>
      <AppTopBar icon="cloud-server" iconColor={ACCENT} title="Data Warehouse" strongBorder />
      <div style={S.container}>
        {/* ── ÁRBOL DEL CATÁLOGO ── */}
        <aside style={S.sidebar}>
          <div style={S.searchWrap}>
            <Bp name="search" size={12} color="var(--ws-text-tertiary, #8b949e)" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tables…" style={S.search} />
          </div>
          <div style={S.tree}>
            {/* My organization */}
            <div style={S.rowFlex}>
              <button className="ds-node" style={{ ...S.section, flex: 1 }} onClick={() => setOpenOrg((v) => !v)}>
                <Bp name={openOrg ? 'chevron-down' : 'chevron-right'} size={12} color="var(--ws-text-tertiary,#8b949e)" />
                <DarkTooltip label="Organization" style={{ cursor: 'inherit' }}><Bp name="office" size={14} color="var(--ws-text-secondary,#c9d1d9)" /></DarkTooltip>
                <span>My organization</span>
              </button>
              <button ref={plusRef} className="ds-icon-btn" title="Create" style={S.iconBtn} onClick={openCreateMenu}>
                <Bp name="plus" size={13} color="var(--ws-text-tertiary,#8b949e)" />
              </button>
            </div>

            {openOrg && creating?.type === 'catalog' && (
              <div style={{ ...S.node, paddingLeft: 24 }}>
                <Bp name="cubes" size={14} color="var(--ws-text-secondary, #c9d1d9)" />
                <input autoFocus value={newName} disabled={busy} onChange={(e) => setNewName(e.target.value)} onKeyDown={onCreateKey} onBlur={cancelCreate} placeholder="catalog name…" style={S.inlineInput} />
              </div>
            )}

            {openOrg && (catalog?.catalogs || []).map((cat) => (
              <div key={cat.id}>
                <div style={S.rowFlex}>
                  <button className="ds-node" style={{ ...S.node, flex: 1, paddingLeft: 24, ...(selectedCatalog?.id === cat.id ? S.leafActive : {}) }} onClick={() => { setSelectedCatalog(cat); setSelectedSchema(null); setSelected(null); setSelPath(null); toggle(cat.id); }}>
                    <Bp name={expanded.has(cat.id) ? 'chevron-down' : 'chevron-right'} size={12} color="var(--ws-text-tertiary,#8b949e)" />
                    <DarkTooltip label="Catalog" style={{ cursor: 'inherit' }}><Bp name="cubes" size={14} color="var(--ws-text-secondary, #c9d1d9)" /></DarkTooltip>
                    <span style={S.nodeLabel}>{cat.name}</span>
                    <span style={S.count}>{cat.schemas.length}</span>
                  </button>
                  <button className="ds-icon-btn" title="Create schema" style={S.iconBtn} onClick={() => openSchemaModal(cat.id)}>
                    <Bp name="plus" size={12} color="var(--ws-text-tertiary,#8b949e)" />
                  </button>
                </div>

                {expanded.has(cat.id) && cat.schemas.map((s) => {
                  const ds = s.datasets.filter(matchDs);
                  const vols = s.volumes.filter(matchDs);
                  const unstruct = s.unstructuredDatasets.filter(matchDs);
                  return (
                    <div key={s.id}>
                      <button className="ds-node" style={{ ...S.node, paddingLeft: 42, ...(selectedSchema?.schema.id === s.id ? S.leafActive : {}) }} onClick={() => { setSelectedSchema({ catalog: cat, schema: s }); setSelectedCatalog(null); setSelected(null); setSelPath(null); toggle(s.id); }}>
                        <Bp name={expanded.has(s.id) ? 'chevron-down' : 'chevron-right'} size={12} color="var(--ws-text-tertiary,#8b949e)" />
                        <DarkTooltip label="Schema" style={{ cursor: 'inherit' }}><Bp name="curly-braces" size={14} color="var(--ws-text-secondary, #c9d1d9)" /></DarkTooltip>
                        <span style={S.nodeLabel}>{s.name}</span>
                        <span style={S.count}>{ds.length + vols.length + unstruct.length}</span>
                      </button>
                      {expanded.has(s.id) && ds.map((d) => {
                        // El TIER colorea el icono de tabla (bronce/plata/oro). Sin tier
                        // (normal) → verde por defecto. SSOT: TIER_META / tierOrNull.
                        const tier = tierOrNull(d.tier);
                        return (
                        <button key={d.id} className="ds-node" style={{ ...S.leaf, paddingLeft: 62, ...(selected?.id === d.id ? S.leafActive : {}) }} onClick={() => selectLeaf(d, cat.name, s.name)}>
                          <DarkTooltip label={tier ? `Dataset · ${TIER_META[tier].label}` : 'Dataset'} style={{ cursor: 'inherit' }}><Bp name="th" size={14} color={tier ? TIER_META[tier].color : DATASET_COLOR} /></DarkTooltip>
                          <span style={S.nodeLabel}>{d.display_name || d.name}</span>
                        </button>
                        );
                      })}
                      {expanded.has(s.id) && vols.map((d) => (
                        <button key={d.id} className="ds-node" style={{ ...S.leaf, paddingLeft: 62, ...(selected?.id === d.id ? S.leafActive : {}) }} onClick={() => selectLeaf(d, cat.name, s.name)}>
                          <DarkTooltip label="Volume" style={{ cursor: 'inherit' }}><Bp name="box" size={14} color={selected?.id === d.id ? ACCENT : VOLUME_COLOR} /></DarkTooltip>
                          <span style={S.nodeLabel}>{d.display_name || d.name}</span>
                        </button>
                      ))}
                      {expanded.has(s.id) && unstruct.map((d) => (
                        <button key={d.id} className="ds-node" style={{ ...S.leaf, paddingLeft: 62, ...(selected?.id === d.id ? S.leafActive : {}) }} onClick={() => selectLeaf(d, cat.name, s.name)}>
                          <DarkTooltip label="Unstructured dataset" style={{ cursor: 'inherit' }}><Bp name="th" size={14} color={UNSTRUCTURED_COLOR} /></DarkTooltip>
                          <span style={S.nodeLabel}>{d.display_name || d.name}</span>
                        </button>
                      ))}
                      {expanded.has(s.id) && !ds.length && !vols.length && !unstruct.length && (
                        <div style={{ ...S.emptyHint, paddingLeft: 62 }}>Vacío</div>
                      )}
                    </div>
                  );
                })}
                {expanded.has(cat.id) && !cat.schemas.length && (
                  <div style={{ ...S.emptyHint, paddingLeft: 42 }}>Sin schemas</div>
                )}
              </div>
            ))}

            {/* Shares received (EDC) */}
            <button className="ds-node" style={{ ...S.section, marginTop: 6 }} onClick={() => setOpenShares((v) => !v)}>
              <Bp name={openShares ? 'chevron-down' : 'chevron-right'} size={12} color="var(--ws-text-tertiary,#8b949e)" />
              <DarkTooltip label="Shares" style={{ cursor: 'inherit' }}><Bp name="import" size={14} color={ACCENT} /></DarkTooltip>
              <span>Shares received</span>
              <span style={S.count}>{catalog?.shares?.length ?? 0}</span>
            </button>
            {openShares && (catalog?.shares || []).map((s) => (
              <button key={s.id} className="ds-node" style={{ ...S.leaf, paddingLeft: 24 }}
                onClick={() => { const t = s.target_dataset_id; if (t) { setSelectedCatalog(null); setSelectedSchema(null); setSelected(allLeaves().find((d) => d.id === t) || { id: t, name: s.asset_id || 'shared' }); setSelPath({ catalog: 'Shares received', schema: s.counterparty || 'partner' }); } }}
                title={s.counterparty || ''}>
                <DarkTooltip label="Shared table" style={{ cursor: 'inherit' }}><Bp name="th" size={14} color="var(--ws-text-tertiary,#8b949e)" /></DarkTooltip>
                <span style={S.nodeLabel}>{s.asset_id || s.id.slice(0, 8)}</span>
                <span style={{ ...S.stateDot, background: s.state === 'COMPLETED' || s.state === 'LANDED' ? '#3fb950' : '#d29922' }} />
              </button>
            ))}
            {openShares && !(catalog?.shares?.length) && (
              <div style={S.emptyHint}>Sin assets consumidos todavía</div>
            )}
          </div>
        </aside>

        {/* ── DETALLE DEL ITEM ── */}
        <main style={S.main}>
          {selectedSchema ? (
            <SchemaDetail catalog={selectedSchema.catalog} schema={selectedSchema.schema} onSelectItem={selectLeaf} onSaveComment={saveSchemaComment} />
          ) : selectedCatalog ? (
            <CatalogDetail
              catalog={selectedCatalog}
              onCreateSchema={(cid) => openSchemaModal(cid)}
              onOpenSchema={(cat, sc) => { setSelectedSchema({ catalog: cat, schema: sc }); setSelectedCatalog(null); }}
              onSaveComment={saveCatalogComment}
            />
          ) : !selected ? (
            <div style={S.emptyMain}>
              <Bp name="cloud-server" size={40} color="var(--ws-text-tertiary,#8b949e)" />
              <div style={{ fontSize: 15, fontWeight: 600, marginTop: 14 }}>Data Warehouse</div>
              <div style={{ fontSize: 12.5, color: 'var(--ws-text-tertiary,#8b949e)', marginTop: 6, maxWidth: 420, textAlign: 'center' }}>
                Select a item to start exploring.
              </div>
            </div>
          ) : (
            <ItemDetail selected={selected} path={selPath} descriptor={descriptor} history={history} sample={sample} sampleLoading={sampleLoading} tab={tab} setTab={setTab} onSaveDescription={saveItemDescription} onPromote={promoteItem} />
          )}
        </main>
      </div>

      {/* ── Menú "Create" (Add data + los 6 Create a…) ── */}
      {menuOpen && menuPos && (
        <>
          <div style={S.menuBackdrop} onClick={() => setMenuOpen(false)} />
          <div style={{ ...S.menu, top: menuPos.top, left: menuPos.left }}>
            <button className="ds-menu-item" style={S.menuItem} onClick={() => menuAction('add-data')}>
              <Bp name="cloud-upload" size={14} color="var(--ws-text-secondary,#c9d1d9)" />
              <span style={{ flex: 1 }}>Add data</span>
              <span style={S.soonTag}>soon</span>
            </button>
            <div style={S.menuDivider} />
            {CREATE_MENU.map((it) => (
              <button key={it.key} className="ds-menu-item" style={S.menuItem} onClick={() => menuAction(it.key)}>
                <Bp name={it.icon} size={14} color="var(--ws-text-secondary,#c9d1d9)" />
                <span style={{ flex: 1 }}>{it.label}</span>
                {it.soon && <span style={S.soonTag}>soon</span>}
              </button>
            ))}
          </div>
        </>
      )}

      {/* ── Modal "Create a new schema" (Unity-Catalog-style) ── */}
      {schemaModal && (
        <CreateSchemaModal
          catalogName={schemaModal.catalogName}
          existingNames={schemaModal.existingNames}
          ownerEmail={schemaModal.ownerEmail}
          busy={busy}
          error={schemaError}
          onCancel={() => { if (!busy) { setSchemaModal(null); setSchemaError(null); } }}
          onSubmit={submitSchema}
        />
      )}

      {/* ── Destination picker (catalog.schema) — gates both upload flows so the
             user always knows WHERE the files land (the Create menu is org-level,
             so the destination isn't implied by where they clicked). ── */}
      {destPickerFor && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) setDestPickerFor(null); }}
        >
          {/* Rectangular (wide + low), near-square corners inside and out. */}
          <div style={{ width: 640, maxWidth: '94vw', background: 'var(--ws-chrome, #252d38)', border: LINE, borderRadius: 2, boxShadow: '0 16px 48px rgba(0,0,0,0.5)', padding: '16px 18px' }}>
            <div style={{ fontSize: 14.5, fontWeight: 700, marginBottom: 4 }}>Where should these files live?</div>
            <p style={{ fontSize: 12.5, lineHeight: 1.45, color: 'var(--ws-text-tertiary,#8b949e)', margin: '0 0 10px' }}>
              Pick the Warehouse catalog and schema. The upload lands at <code style={S.code}>{destLabel}</code>.
            </p>
            <WarehouseDestinationCard value={warehouseDest} onChange={setWarehouseDest} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button
                style={{
                  background: '#238551', border: '1px solid #238551',
                  borderRadius: 2, color: '#fff', fontSize: 13, fontWeight: 600, padding: '7px 16px',
                  cursor: warehouseDest ? 'pointer' : 'not-allowed', opacity: warehouseDest ? 1 : 0.5, fontFamily: 'inherit',
                }}
                disabled={!warehouseDest}
                onClick={() => { const k = destPickerFor; setDestPickerFor(null); if (k === 'upload') setUploadOpen(true); else setMediaSetOpen(true); }}
              >
                Continue
              </button>
              <button
                style={{ background: 'transparent', border: LINE, borderRadius: 2, color: 'var(--ws-text-secondary,#c9d1d9)', fontSize: 13, fontWeight: 600, padding: '7px 16px', cursor: 'pointer', fontFamily: 'inherit' }}
                onClick={() => setDestPickerFor(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── "Upload files" → a Warehouse-native media set / unstructured dataset ── */}
      {uploadOpen && (
        <UploadFilesModal
          staged
          onCancel={() => setUploadOpen(false)}
          onFiles={() => setUploadOpen(false)}
          onStagedUpload={(p) => {
            setUploadOpen(false);
            uploadToWarehouse({ files: p.files, kind: p.kind, schemaLabel: p.schemaLabel, multimodal: p.multimodal });
          }}
        />
      )}

      {/* ── "Create a media set" wizard (empty + configured), Warehouse-native ── */}
      {mediaSetOpen && (
        <CreateMediaSetModal
          locationName={destLabel}
          onCancel={() => setMediaSetOpen(false)}
          onCreate={createMediaSetWarehouse}
        />
      )}
    </div>
  );
}

// ── Vista detalle del SCHEMA (Databricks-style: header + object-type pills + tabla) ──
const SCHEMA_OBJ_TYPES = ['Tables', 'Volumes', 'Unstructured', 'Models', 'Functions', 'Services', 'Connections'] as const;
function SchemaDetail({ catalog, schema, onSelectItem, onSaveComment }: {
  catalog: CatalogNode;
  schema: SchemaNode;
  onSelectItem: (d: DsItem, catName: string, schemaName: string) => void;
  onSaveComment: (catalogId: string, schemaId: string, comment: string | null) => Promise<void>;
}) {
  const [stab, setStab] = useState<'Overview' | 'Permissions' | 'Details'>('Overview');
  const [obj, setObj] = useState<string>('Tables');
  const [flt, setFlt] = useState('');
  const counts: Record<string, number> = {
    Tables: schema.datasets.length, Volumes: schema.volumes.length,
    Unstructured: schema.unstructuredDatasets.length,
    Models: 0, Functions: 0, Services: 0, Connections: 0,
  };
  const isVol = obj === 'Volumes';
  const isUnstruct = obj === 'Unstructured';
  const base = obj === 'Tables' ? schema.datasets
    : obj === 'Volumes' ? schema.volumes
    : obj === 'Unstructured' ? schema.unstructuredDatasets
    : [];
  const rows = base.filter((d) => !flt || (d.display_name || d.name).toLowerCase().includes(flt.toLowerCase()));
  return (
    <div style={S.detail}>
      <div style={S.detailHead}>
        <div style={S.breadcrumb}>Catalog Explorer&nbsp;›&nbsp;{catalog.name}&nbsp;›&nbsp;<span style={{ color: 'var(--ws-text,#f5f5f7)' }}>{schema.name}</span></div>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginTop: 8 }}>
          <div style={{ ...S.titleRow, marginTop: 0 }}>
            <Bp name="curly-braces" size={22} color="var(--ws-text-secondary, #c9d1d9)" />
            <h1 style={S.title}>{schema.name}</h1>
          </div>
          <button style={{ ...S.primaryBtn, opacity: 0.55, cursor: 'default' }} title="Coming soon">Create</button>
        </div>
        <div style={S.tabs}>
          {(['Overview', 'Permissions', 'Details'] as const).map((t) => (
            <button key={t} onClick={() => setStab(t)} className="ds-tab" style={{ ...S.tab, ...(stab === t ? S.tabActive : {}) }}>{t}</button>
          ))}
        </div>
      </div>
      <div style={S.detailBody}>
        <div style={S.content}>
          {stab === 'Overview' && (
            <>
              <div style={S.sectionLabel}>Description</div>
              <EditableDescription value={schema.comment} onSave={(v) => onSaveComment(catalog.id, schema.id, v)} />
              <div style={S.pillRow}>
                {SCHEMA_OBJ_TYPES.map((o) => {
                  const soon = o !== 'Tables' && o !== 'Volumes' && o !== 'Unstructured';
                  return (
                    <button key={o} className="ds-pill" disabled={soon}
                      onClick={() => !soon && setObj(o)}
                      style={{ ...S.pill, ...(obj === o ? S.pillActive : {}), ...(soon ? { opacity: 0.5, cursor: 'default' } : {}) }}>
                      {o} <span style={S.pillCount}>{counts[o]}</span>
                    </button>
                  );
                })}
              </div>
              <div style={S.searchWrap2}>
                <Bp name="search" size={12} color="var(--ws-text-tertiary, #8b949e)" />
                <input value={flt} onChange={(e) => setFlt(e.target.value)} placeholder={`Filter ${obj.toLowerCase()}…`} style={S.search} />
              </div>
              {rows.length === 0 ? (
                <div style={{ ...S.emptyHint, paddingLeft: 0, marginTop: 8 }}>No {obj.toLowerCase()}.</div>
              ) : (
                <div style={S.tableWrap}>
                  <table style={S.table}>
                    <thead><tr><th style={S.th}>Name</th><th style={S.th}>Owner</th><th style={S.th}>Created</th><th style={S.th}>Comment</th></tr></thead>
                    <tbody>
                      {rows.map((d) => (
                        <tr key={d.id} className="ds-tr" style={{ cursor: 'pointer' }} onClick={() => onSelectItem(d, catalog.name, schema.name)}>
                          <td style={S.td}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                              <Bp name={isVol ? 'box' : 'th'} size={14} color={isVol ? VOLUME_COLOR : isUnstruct ? UNSTRUCTURED_COLOR : DATASET_COLOR} />
                              <span style={{ fontWeight: 500 }}>{d.display_name || d.name}</span>
                            </span>
                          </td>
                          <td style={{ ...S.td, color: 'var(--ws-text-secondary,#c9d1d9)' }}>{d.created_by || '—'}</td>
                          <td style={{ ...S.td, color: 'var(--ws-text-tertiary,#8b949e)' }}>{fmtDate(d.created_at || d.updated_at)}</td>
                          <td style={{ ...S.td, color: 'var(--ws-text-tertiary,#8b949e)' }}>—</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
          {(stab === 'Permissions' || stab === 'Details') && (
            <div style={S.stub}>
              <Bp name={stab === 'Permissions' ? 'shield' : 'cog'} size={28} color="var(--ws-text-tertiary,#8b949e)" />
              <div style={{ marginTop: 10, fontSize: 13 }}>{stab}</div>
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary,#8b949e)', marginTop: 4 }}>Coming soon</div>
            </div>
          )}
        </div>
        <aside style={S.about}>
          <div style={S.aboutTitle}>About this schema</div>
          <AboutRow k="Owner" v={schema.owner || '—'} />
          <AboutRow k="Type" v="Schema" />
          <AboutRow k="Tables" v={String(schema.datasets.length)} />
          <AboutRow k="Volumes" v={String(schema.volumes.length)} />
          <AboutRow k="Unstructured" v={String(schema.unstructuredDatasets.length)} />
          {schema.created_at && <AboutRow k="Created" v={fmtDate(schema.created_at)} />}
          <div style={{ ...S.aboutTitle, marginTop: 16 }}>Tags</div>
          <div style={S.aboutVal}>—</div>
        </aside>
      </div>
    </div>
  );
}

// ── Vista detalle del CATÁLOGO (Databricks-style: header + tabs + schemas + rail) ──
function CatalogDetail({ catalog, onCreateSchema, onOpenSchema, onSaveComment }: {
  catalog: CatalogNode;
  onCreateSchema: (catalogId: string) => void;
  onOpenSchema: (catalog: CatalogNode, schema: SchemaNode) => void;
  onSaveComment: (catalogId: string, comment: string | null) => Promise<void>;
}) {
  const CTABS = ['Overview', 'Permissions', 'Details'] as const;
  const [ctab, setCtab] = useState<typeof CTABS[number]>('Overview');
  const schemas = catalog.schemas;
  return (
    <div style={S.detail}>
      <div style={S.detailHead}>
        <div style={S.breadcrumb}>Catalog Explorer&nbsp;›&nbsp;<span style={{ color: 'var(--ws-text,#f5f5f7)' }}>{catalog.name}</span></div>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginTop: 8 }}>
          <div style={{ ...S.titleRow, marginTop: 0 }}>
            <Bp name="cubes" size={22} color="var(--ws-text-secondary, #c9d1d9)" />
            <h1 style={S.title}>{catalog.name}</h1>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            <button type="button" className="ds-icon-btn" style={S.moreBtn} title="Coming soon" aria-label="More actions">
              <Bp name="more" size={16} color="var(--ws-text-secondary, #c9d1d9)" />
            </button>
            <button type="button" className="ds-share-btn" style={S.shareBtn} title="Coming soon">
              <Bp name="people" size={14} color="var(--ws-text-secondary, #c9d1d9)" />
              <span>Share</span>
            </button>
            <button type="button" className="ds-create-schema-btn" style={S.createSchemaBtn} onClick={() => onCreateSchema(catalog.id)}>
              <Bp name="plus" size={13} color="#fff" />
              Create schema
            </button>
          </div>
        </div>
        <div style={S.tabs}>
          {CTABS.map((t) => (
            <button key={t} onClick={() => setCtab(t)} className="ds-tab" style={{ ...S.tab, ...(ctab === t ? S.tabActive : {}) }}>{t}</button>
          ))}
        </div>
      </div>
      <div style={S.detailBody}>
        <div style={S.content}>
          {ctab === 'Overview' && (
            <>
              <div style={S.sectionLabel}>Description</div>
              <EditableDescription value={catalog.comment} onSave={(v) => onSaveComment(catalog.id, v)} />
              <div style={{ ...S.sectionLabel, marginTop: 18, display: 'flex', alignItems: 'center', gap: 8 }}>
                Schemas <span style={S.count}>{schemas.length}</span>
              </div>
              {schemas.length === 0 ? (
                <div style={S.emptyHint}>Sin schemas. Crea uno con “Create schema”.</div>
              ) : (
                <div style={S.tableWrap}>
                  <table style={S.table}>
                    <thead><tr><th style={S.th}>Name</th><th style={S.th}>Owner</th><th style={S.th}>Created</th></tr></thead>
                    <tbody>
                      {schemas.map((s) => (
                        <tr key={s.id} className="ds-tr" style={{ cursor: 'pointer' }} onClick={() => onOpenSchema(catalog, s)}>
                          <td style={S.td}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                              <Bp name="curly-braces" size={14} color="var(--ws-text-secondary, #c9d1d9)" />
                              <span style={{ fontWeight: 500 }}>{s.name}</span>
                              <span style={S.count}>{s.datasets.length + s.volumes.length + s.unstructuredDatasets.length}</span>
                            </span>
                          </td>
                          <td style={{ ...S.td, color: 'var(--ws-text-secondary,#c9d1d9)' }}>{s.owner || '—'}</td>
                          <td style={{ ...S.td, color: 'var(--ws-text-tertiary,#8b949e)' }}>{fmtDate(s.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
          {(ctab === 'Permissions' || ctab === 'Details') && (
            <div style={S.stub}>
              <Bp name={ctab === 'Permissions' ? 'shield' : 'cog'} size={28} color="var(--ws-text-tertiary,#8b949e)" />
              <div style={{ marginTop: 10, fontSize: 13 }}>{ctab}</div>
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary,#8b949e)', marginTop: 4 }}>Coming soon</div>
            </div>
          )}
        </div>
        <aside style={S.about}>
          <div style={S.aboutTitle}>About this catalog</div>
          <AboutRow k="Owner" v={catalog.owner || '—'} />
          <AboutRow k="Type" v="Catalog" />
          <AboutRow k="Schemas" v={String(schemas.length)} />
          {catalog.created_at && <AboutRow k="Created" v={fmtDate(catalog.created_at)} />}
          <div style={{ ...S.aboutTitle, marginTop: 16 }}>Tags</div>
          <div style={S.aboutVal}>—</div>
          <div style={{ ...S.aboutTitle, marginTop: 16 }}>Data Classification</div>
          <div style={S.aboutVal}>Disabled</div>
        </aside>
      </div>
    </div>
  );
}

// ── Vista detalle ────────────────────────────────────────────────────────────
function ItemDetail({ selected, path, descriptor, history, sample, sampleLoading, tab, setTab, onSaveDescription, onPromote }: {
  selected: DsItem; path: SelPath; descriptor: Descriptor | null; history: Txn[];
  sample: { rows: any[]; source: string; schema: SchemaCol[] } | null; sampleLoading: boolean;
  tab: Tab; setTab: (t: Tab) => void;
  onSaveDescription: (itemId: string, description: string | null) => Promise<void>;
  onPromote: (itemId: string, to: DatasetTier) => Promise<void>;
}) {
  const gov = descriptor?.governance;
  const prov = gov?.provenance;
  const counterparty = prov?.counterparty;
  const schema = descriptor?.schema ?? [];
  const tableName = selected.display_name || selected.name;
  // Nombre cualificado del Warehouse (catalog.schema.tabla) — el identificador por el
  // que TODO building block (SQL, pipelines, notebooks, modelos) direcciona el dato.
  const fqn = path ? `${path.catalog}.${path.schema}.${tableName}` : tableName;
  const { navigateTo } = useWorkspace();
  // "Preview" → abre el componente COMPLETO a pantalla completa (DataAssetView bajo
  // 'media-set': el detalle integral del artefacto — dataset o media set). NO embebido.
  // Warehouse kind (Table/Volume/Unstructured) derived from the DATA SHAPE
  // (content_type) — the SSOT shared with the catalog route. Drives the detail
  // icon/color AND the DataAssetView `kind` discriminator, so an upload/file
  // dataset (service='upload') previews as unstructured, not as a table.
  const whKind = warehouseKind(selected);
  const openPreview = () => navigateTo({
    type: 'media-set',
    label: tableName,
    deepState: {
      kind: warehouseKindToAssetKind(whKind),
      // mediaSetFileId omitted for warehouse-native artifacts (file_id NULL) — the
      // detail view resolves by datasetId; only legacy satellited sets carry it.
      ...(selected.file_id ? { mediaSetFileId: selected.file_id } : {}),
      mediaSetName: tableName, datasetId: selected.id,
      // Ruta del Warehouse (org › catalog › schema › item) — para que la vista completa
      // muestre el direccionamiento del Warehouse, no el path de Files.
      warehouseCrumb: path ? ['My organization', path.catalog, path.schema, tableName] : undefined,
    },
  });

  return (
    <div style={S.detail}>
      {/* Header + tabs */}
      <div style={S.detailHead}>
        <div style={S.breadcrumb}>
          {path ? <>{path.catalog}&nbsp;›&nbsp;{path.schema}&nbsp;›&nbsp;</> : null}
          <span style={{ color: 'var(--ws-text,#f5f5f7)' }}>{selected.display_name || selected.name}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginTop: 8 }}>
          <div style={{ ...S.titleRow, marginTop: 0 }}>
            <Bp
              name={whKind === 'volume' ? 'box' : 'th'}
              size={22}
              // Para una tabla, el icono se pinta por TIER (bronce/plata/oro); sin tier
              // (normal) → verde. Volume/unstructured mantienen su color de kind.
              color={whKind === 'volume' ? VOLUME_COLOR : whKind === 'unstructured' ? UNSTRUCTURED_COLOR : (tierOrNull(selected.tier) ? TIER_META[tierOrNull(selected.tier)!].color : DATASET_COLOR)}
            />
            <h1 style={S.title}>{selected.display_name || selected.name}</h1>
            {whKind === 'table' && <TierBadge tier={selected.tier} />}
            {counterparty && <span style={S.contractPill} title={`Importado bajo contrato de ${counterparty}`}><Bp name="lock" size={11} color="#3fb950" />&nbsp;Bajo contrato</span>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {(() => {
              // Promoción medallion: solo tablas, y solo si hay un tier superior.
              // Estampa el tier directamente (la columna es el SSOT); un dataset
              // normal → Bronze. La ruta SQL (RENAME bronze_*) es equivalente.
              if (whKind !== 'table') return null;
              const up = nextTier(tierOrNull(selected.tier));
              if (!up) return null;
              return (
                <button
                  style={S.promoteBtn}
                  title={`Promover a ${TIER_META[up].label} — ${TIER_META[up].description}`}
                  onClick={() => { onPromote(selected.id, up).catch(() => {}); }}
                >
                  <Bp name="arrow-up" size={12} color={TIER_META[up].color} />
                  &nbsp;Promover a {TIER_META[up].label}
                </button>
              );
            })()}
            <button style={S.primaryBtn} onClick={openPreview}>Preview</button>
          </div>
        </div>
        <div style={S.fqnRow}>
          <code style={S.fqnCode} title="Click para copiar el nombre cualificado" onClick={() => { try { navigator.clipboard?.writeText(fqn); } catch {} }}>{fqn}</code>
        </div>
        <div style={S.tabs}>
          {TABS.map((t) => (
            <button key={t} onClick={() => setTab(t)} className="ds-tab" style={{ ...S.tab, ...(tab === t ? S.tabActive : {}) }}>{t}</button>
          ))}
        </div>
      </div>

      {/* Body: content + about rail */}
      <div style={S.detailBody}>
        <div style={S.content}>
          {tab === 'Overview' && (
            <>
              <div style={S.sectionLabel}>Description</div>
              <EditableDescription value={selected.description} onSave={(v) => onSaveDescription(selected.id, v)} />
              <div style={{ ...S.sectionLabel, marginTop: 18 }}>Schema</div>
              <SchemaTable schema={schema} />
            </>
          )}
          {tab === 'Sample Data' && (
            <>
              <div style={S.sqlBox}><span style={S.sqlKw}>SELECT</span> * <span style={S.sqlKw}>FROM</span> {fqn} <span style={S.sqlKw}>LIMIT</span> 50</div>
              <SampleTable schema={sample?.schema ?? schema} rows={sample?.rows ?? []} source={sample?.source} loading={sampleLoading} />
            </>
          )}
          {tab === 'Details' && descriptor && (
            <div style={S.kvGrid}>
              <KV k="Full name (Warehouse)" v={fqn} mono />
              <KV k="Namespace (físico)" v={descriptor.namespace} mono />
              <KV k="Table (Lakekeeper)" v={`${descriptor.namespace}.ds_${descriptor.datasetId.replace(/-/g, '')}`} mono />
              <KV k="Dataset ID" v={descriptor.datasetId} mono />
              <KV k="Data source" v={sourceLabel(descriptor.freshness.source)} />
              <KV k="Snapshot ID" v={descriptor.freshness.snapshotId != null ? String(descriptor.freshness.snapshotId) : '—'} mono />
              <KV k="Freshness" v={`${descriptor.freshness.policy} · ${descriptor.freshness.caughtUp ? 'caught-up' : 'lagging'} · ${descriptor.freshness.reason}`} />
              <KV k="Identity ready" v={descriptor.freshness.identityReady ? 'yes (__row_index/__row_id)' : 'no'} />
              <KV k="Rows" v={fmtNum(selected.row_count)} />
              <KV k="Size" v={fmtBytes(selected.size_bytes)} />
              <KV k="Updated" v={fmtDate(selected.updated_at)} />
            </div>
          )}
          {tab === 'History' && (
            <div style={S.histList}>
              {history.length === 0 && <div style={S.emptyHint}>Sin transacciones en el ledger.</div>}
              {history.map((h) => (
                <div key={h.id} style={S.histRow}>
                  <span style={{ ...S.stateDot, background: h.status === 'committed' ? '#3fb950' : h.status === 'aborted' ? '#f85149' : '#d29922' }} />
                  <span style={S.histType}>{h.type}</span>
                  <span style={S.histMeta}>{fmtNum(h.row_count)} filas</span>
                  <span style={S.histMeta}>{fmtBytes(h.size_bytes)}</span>
                  <span style={{ ...S.histMeta, marginLeft: 'auto' }}>{fmtDate(h.committed_at || h.created_at)}</span>
                </div>
              ))}
            </div>
          )}
          {tab === 'Lineage' && (
            <div style={S.stub}>
              <Bp name="graph" size={28} color="var(--ws-text-tertiary,#8b949e)" />
              <div style={{ marginTop: 10, fontSize: 13 }}>El linaje inter-item vive en Lineage.</div>
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary,#8b949e)', marginTop: 4 }}>Próximo: grafo embebido partner → dataset → object types → modelos.</div>
            </div>
          )}
          {(tab === 'Permissions' || tab === 'Insights' || tab === 'Quality') && (
            <div style={S.stub}>
              <Bp name={tab === 'Permissions' ? 'shield' : tab === 'Quality' ? 'endorsed' : 'chart'} size={28} color="var(--ws-text-tertiary,#8b949e)" />
              <div style={{ marginTop: 10, fontSize: 13 }}>{tab}</div>
              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary,#8b949e)', marginTop: 4 }}>Coming soon</div>
            </div>
          )}
        </div>

        {/* About rail */}
        <aside style={S.about}>
          <div style={S.aboutTitle}>About this table</div>
          <AboutRow k="State" v={<span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ ...S.stateDot, background: (selected.status === 'active') ? '#3fb950' : '#d29922' }} />{selected.status || 'active'}</span>} />
          <AboutRow k="Type" v={descriptor?.kind || 'dataset'} />
          <AboutRow k="Data source" v={sourceLabel(descriptor?.freshness.source)} />
          <AboutRow k="Service" v={gov?.service || selected.service || '—'} />
          {gov?.schemaVersionId && <AboutRow k="Schema ver." v={gov.schemaVersionId.slice(0, 8)} />}
          <div style={{ ...S.aboutTitle, marginTop: 16 }}>Governance</div>
          {counterparty ? (
            <div style={S.govBadge}><Bp name="lock" size={12} color="#3fb950" /><span>Importado bajo contrato de <b>{counterparty}</b></span></div>
          ) : (
            <div style={S.aboutVal}>Interno (sin contrato de frontera)</div>
          )}
          {prov?.edcTransferId && <AboutRow k="Transfer" v={String(prov.edcTransferId).slice(0, 14)} />}
          <div style={{ ...S.aboutTitle, marginTop: 16 }}>Tags</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(gov?.tags?.length ? gov.tags : []).map((t) => <span key={t} style={S.tag}>{t}</span>)}
            {!gov?.tags?.length && <span style={S.aboutVal}>—</span>}
          </div>
        </aside>
      </div>
    </div>
  );
}

function SchemaTable({ schema }: { schema: SchemaCol[] }) {
  if (!schema.length) return <div style={S.emptyHint}>Cargando schema…</div>;
  return (
    <div style={S.tableWrap}>
      <table style={S.table}>
        <thead><tr><th style={S.th}>Column</th><th style={S.th}>Type</th><th style={S.th}>Key</th><th style={S.th}>Nullable</th></tr></thead>
        <tbody>
          {schema.map((c) => (
            <tr key={c.name} className="ds-tr">
              <td style={{ ...S.td, fontWeight: 500 }}>{c.name}</td>
              <td style={{ ...S.td, color: 'var(--ws-text-secondary,#c9d1d9)' }}>{c.type || 'string'}</td>
              <td style={S.td}>{c.isPrimaryKey ? <span style={S.pk}>PK</span> : ''}</td>
              <td style={{ ...S.td, color: 'var(--ws-text-tertiary,#8b949e)' }}>{c.nullable === false ? 'not null' : 'nullable'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SampleTable({ schema, rows, source, loading }: { schema: SchemaCol[]; rows: any[]; source?: string; loading: boolean }) {
  const cols = schema.length ? schema.map((c) => c.name) : (rows[0] ? Object.keys(rows[0]) : []);
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <span style={S.sectionLabel}>Sample data</span>
        {source && <span style={S.srcBadge}>{sourceLabel(source)}</span>}
      </div>
      {loading ? <div style={S.emptyHint}>Cargando sample desde el lago…</div>
        : !rows.length ? <div style={S.emptyHint}>Sin filas para previsualizar.</div>
        : (
          <div style={S.tableWrap}>
            <table style={S.table}>
              <thead><tr>{cols.map((c) => <th key={c} style={S.th}>{c}</th>)}</tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="ds-tr">
                    {cols.map((c) => <td key={c} style={{ ...S.td, color: 'var(--ws-text-secondary,#c9d1d9)' }}>{fmtCell(r[c])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </>
  );
}
function fmtCell(v: any) { if (v == null) return '—'; if (typeof v === 'object') return JSON.stringify(v); return String(v); }

function KV({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return <div style={S.kv}><div style={S.kvK}>{k}</div><div style={{ ...S.kvV, ...(mono ? { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5 } : {}) }}>{v}</div></div>;
}
function AboutRow({ k, v }: { k: string; v: React.ReactNode }) {
  return <div style={S.aboutRow}><span style={S.aboutK}>{k}</span><span style={S.aboutV}>{v}</span></div>;
}

// ── Estilos (tokens --ws-*) ──────────────────────────────────────────────────
const S: Record<string, React.CSSProperties> = {
  root: { height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--ws-chrome, #252d38)', color: 'var(--ws-text, #f5f5f7)', overflow: 'hidden', fontSize: 13 },
  container: { display: 'flex', flex: 1, minHeight: 0 },
  sidebar: { width: 300, flexShrink: 0, background: 'var(--ws-chrome, #252d38)', borderRight: LINE, display: 'flex', flexDirection: 'column', minHeight: 0 },
  searchWrap: { margin: '10px 12px 6px', display: 'flex', alignItems: 'center', gap: 6, background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.06))', borderRadius: 6, padding: '3px 8px', flexShrink: 0 },
  search: { flex: 1, background: 'transparent', border: 'none', outline: 'none', color: 'inherit', fontSize: 11.5, padding: '1px 0' },
  tree: { flex: 1, overflowY: 'auto', padding: '4px 6px 12px' },
  rowFlex: { display: 'flex', alignItems: 'center' },
  iconBtn: { background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px 8px', display: 'flex', alignItems: 'center', flexShrink: 0, borderRadius: 6 },
  inlineInput: { flex: 1, background: 'var(--ws-bg, rgba(0,0,0,0.25))', border: `1px solid ${ACCENT}66`, borderRadius: 5, color: 'inherit', fontSize: 12, padding: '3px 6px', outline: 'none' },
  section: { display: 'flex', alignItems: 'center', gap: 7, width: '100%', background: 'transparent', border: 'none', color: 'var(--ws-text, #f5f5f7)', fontSize: 12, fontWeight: 700, padding: '7px 8px', cursor: 'pointer', textAlign: 'left', letterSpacing: '-0.01em' },
  node: { display: 'flex', alignItems: 'center', gap: 7, width: '100%', background: 'transparent', border: 'none', color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12.5, padding: '5px 8px', cursor: 'pointer', textAlign: 'left', borderRadius: 6 },
  leaf: { display: 'flex', alignItems: 'center', gap: 7, width: '100%', background: 'transparent', border: 'none', color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12.5, padding: '5px 8px', cursor: 'pointer', textAlign: 'left', borderRadius: 6 },
  leafActive: { background: `${ACCENT}22`, color: 'var(--ws-text, #f5f5f7)', fontWeight: 600 },
  nodeLabel: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 },
  count: { fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)', fontWeight: 600 },
  stateDot: { width: 7, height: 7, borderRadius: '50%', flexShrink: 0 },
  emptyHint: { fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', padding: '10px 14px' },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: 'var(--ws-canvas, #0d1120)' },
  emptyMain: { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' },
  detail: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  detailHead: { padding: '16px 24px 0', background: 'var(--ws-chrome, #252d38)', borderBottom: LINE, flexShrink: 0 },
  breadcrumb: { fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' },
  titleRow: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 },
  title: { fontSize: 20, fontWeight: 700, margin: 0, letterSpacing: '-0.02em' },
  contractPill: { display: 'inline-flex', alignItems: 'center', fontSize: 10.5, fontWeight: 600, color: '#3fb950', border: '1px solid #3fb95055', borderRadius: 6, padding: '2px 7px' },
  tabs: { display: 'flex', gap: 2, marginTop: 14 },
  tab: { background: 'transparent', border: 'none', borderBottom: '2px solid transparent', color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 12.5, fontWeight: 500, padding: '7px 11px', cursor: 'pointer' },
  tabActive: { color: 'var(--ws-text, #f5f5f7)', borderBottom: `2px solid ${ACCENT}` },
  primaryBtn: { background: ACCENT, color: '#fff', border: 'none', borderRadius: 7, fontSize: 12, fontWeight: 600, padding: '7px 14px', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 },
  promoteBtn: { display: 'inline-flex', alignItems: 'center', background: 'transparent', color: 'var(--ws-text-secondary,#c9d1d9)', border: LINE, borderRadius: 7, fontSize: 12, fontWeight: 600, padding: '6px 12px', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 },
  // More actions — kebab (tres puntitos verticales), mismo tratamiento ghost
  // que los iconBtn del árbol (fondo transparente, hairline hover vía ds-icon-btn).
  moreBtn: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, background: 'transparent', border: 'none', borderRadius: 6, cursor: 'pointer', flexShrink: 0 },
  // Share — misma forma "fantasma" que .btnShare del top bar del artefacto de
  // pipeline (Pipeline Builder / PipelineCanvas.tsx): sin borde/fondo, icono
  // people + label, texto secundario que se aclara en hover.
  shareBtn: { display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: 'none', padding: '0 4px', height: 30, cursor: 'pointer', fontSize: 13, fontWeight: 500, color: 'var(--ws-text-secondary, #c9d1d9)', fontFamily: 'inherit', transition: 'color 0.12s' },
  // Create schema — misma forma/color que el CTA "New source" de Data Gateway
  // (.newSourceBtn en integrations.module.css): verde sólido, radius 3, denso.
  createSchemaBtn: { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 14px', borderRadius: 3, border: 'none', background: '#238551', color: '#fff', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap', transition: 'background 0.15s ease', flexShrink: 0 },
  pillRow: { display: 'flex', gap: 6, marginTop: 16, flexWrap: 'wrap' },
  pill: { display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.08))', borderRadius: 7, color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12, fontWeight: 500, padding: '5px 10px', cursor: 'pointer' },
  pillActive: { background: `${ACCENT}22`, borderColor: `${ACCENT}66`, color: 'var(--ws-text, #f5f5f7)' },
  pillCount: { fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)', fontWeight: 700 },
  searchWrap2: { display: 'flex', alignItems: 'center', gap: 7, background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.06))', borderRadius: 8, padding: '6px 9px', margin: '12px 0 0', maxWidth: 340 },
  detailBody: { flex: 1, minHeight: 0, display: 'flex' },
  content: { flex: 1, minWidth: 0, overflow: 'auto', padding: '18px 24px' },
  sectionLabel: { fontSize: 12, fontWeight: 700, color: 'var(--ws-text, #f5f5f7)', letterSpacing: '-0.01em' },
  desc: { fontSize: 13, lineHeight: 1.6, color: 'var(--ws-text-secondary, #c9d1d9)', margin: '8px 0 0', maxWidth: 720, cursor: 'text', borderRadius: 6, padding: '2px 6px', marginLeft: -6 },
  descInput: { fontSize: 13, lineHeight: 1.6, color: 'var(--ws-text, #f5f5f7)', fontFamily: 'inherit', margin: '8px 0 0', width: '100%', maxWidth: 720, background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: `1px solid ${ACCENT}66`, borderRadius: 6, padding: '6px 8px', outline: 'none', resize: 'vertical' },
  code: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, background: 'var(--ws-bg, rgba(0,0,0,0.2))', padding: '1px 5px', borderRadius: 4 },
  fqnRow: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 7 },
  fqnCode: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, color: 'var(--ws-text-secondary, #c9d1d9)', background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.06))', borderRadius: 6, padding: '3px 9px', cursor: 'pointer' },
  sqlBox: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12.5, color: 'var(--ws-text, #f5f5f7)', background: 'var(--ws-bg, rgba(0,0,0,0.25))', border: '1px solid var(--ws-border, rgba(255,255,255,0.08))', borderRadius: 8, padding: '10px 12px', marginBottom: 12, overflowX: 'auto', whiteSpace: 'nowrap' },
  sqlKw: { color: ACCENT, fontWeight: 700 },
  tableWrap: { marginTop: 10, border: LINE, borderRadius: 8, overflow: 'auto', maxHeight: '100%' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 },
  th: { textAlign: 'left', padding: '9px 12px', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', borderBottom: LINE, background: 'var(--ws-chrome, #252d38)', position: 'sticky', top: 0, whiteSpace: 'nowrap' },
  td: { padding: '8px 12px', borderBottom: LINE, whiteSpace: 'nowrap' },
  pk: { fontSize: 9.5, fontWeight: 700, color: ACCENT, border: `1px solid ${ACCENT}55`, borderRadius: 4, padding: '1px 4px' },
  srcBadge: { fontSize: 10.5, fontWeight: 600, color: ACCENT, background: `${ACCENT}18`, borderRadius: 5, padding: '2px 7px' },
  kvGrid: { display: 'grid', gridTemplateColumns: '1fr', gap: 0, maxWidth: 640 },
  kv: { display: 'flex', padding: '9px 0', borderBottom: LINE },
  kvK: { width: 170, flexShrink: 0, fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)' },
  kvV: { fontSize: 12.5, color: 'var(--ws-text, #f5f5f7)', wordBreak: 'break-all' },
  histList: { display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 720 },
  histRow: { display: 'flex', alignItems: 'center', gap: 12, padding: '9px 12px', borderRadius: 7, border: LINE },
  histType: { fontSize: 12, fontWeight: 600, width: 96 },
  histMeta: { fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' },
  stub: { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '60px 0', textAlign: 'center' },
  about: { width: 260, flexShrink: 0, background: 'var(--ws-chrome, #252d38)', borderLeft: LINE, padding: '18px 18px', overflow: 'auto' },
  aboutTitle: { fontSize: 12, fontWeight: 700, marginBottom: 8 },
  aboutRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0', gap: 10 },
  aboutK: { fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' },
  aboutV: { fontSize: 11.5, color: 'var(--ws-text, #f5f5f7)', textAlign: 'right', wordBreak: 'break-word' },
  aboutVal: { fontSize: 11.5, color: 'var(--ws-text-secondary, #c9d1d9)' },
  govBadge: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--ws-text-secondary, #c9d1d9)', background: '#3fb95012', border: '1px solid #3fb95033', borderRadius: 7, padding: '8px 10px', lineHeight: 1.4 },
  tag: { fontSize: 10.5, color: 'var(--ws-text-secondary, #c9d1d9)', background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.06))', borderRadius: 5, padding: '2px 7px' },
  menu: { position: 'fixed', minWidth: 214, background: 'var(--ws-chrome, #252d38)', border: '1px solid var(--ws-border-strong, rgba(255,255,255,0.12))', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.45)', padding: 4, zIndex: 1000 },
  menuBackdrop: { position: 'fixed', inset: 0, zIndex: 999 },
  menuItem: { display: 'flex', alignItems: 'center', gap: 9, width: '100%', background: 'transparent', border: 'none', color: 'var(--ws-text, #f5f5f7)', fontSize: 12.5, padding: '7px 9px', cursor: 'pointer', textAlign: 'left', borderRadius: 6, whiteSpace: 'nowrap' },
  menuDivider: { height: 1, background: 'var(--ws-border, rgba(255,255,255,0.08))', margin: '4px 2px' },
  soonTag: { fontSize: 8.5, fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)', border: '1px solid var(--ws-border, rgba(255,255,255,0.12))', borderRadius: 4, padding: '1px 4px' },
};

const DS_CSS = `
.ds-node:hover { background: rgba(255,255,255,0.06) !important; }
.ds-desc-edit:hover { background: rgba(255,255,255,0.06) !important; }
.ds-icon-btn:hover { background: rgba(255,255,255,0.08) !important; }
.ds-menu-item:hover { background: rgba(255,255,255,0.07) !important; }
.ds-tab:hover { color: var(--ws-text, #f5f5f7) !important; }
.ds-tr:hover td { background: rgba(255,255,255,0.03); }
.ds-share-btn:hover { color: var(--ws-text, #f5f5f7) !important; }
.ds-create-schema-btn:hover { background: #1c6e42 !important; }
.dark .ds-create-schema-btn { background: #2b9a5e; }
.dark .ds-create-schema-btn:hover { background: #238551 !important; }
`;
