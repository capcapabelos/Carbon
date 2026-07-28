'use client';
// ============================================================================
// Warehouse — la interfaz Unity-Catalog-style sobre el TRIDENTE del cliente.
//   Árbol (izq)  = Catalog → Schema → Dataset/Volume (modelo W0/W1) + shares EDC
//   Detalle (der)= metadata/gobernanza de PG + sample data (bytes R2/Iceberg)
// Consume la facade vía /api/dataspace/* → es el PRIMER puerto real del router.
// ============================================================================
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName, renderDataTypeIcon } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { getTypeMeta, getTypeLabel, normalizeDbType } from '@/lib/types/base-types';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';
import CreateSchemaModal from '@/components/workspace/tabs/warehouse/CreateSchemaModal';
import UploadFilesModal from '@/components/workspace/tabs/projects/UploadFilesModal';
import CreateMediaSetModal, { type MediaSetCreatePayload } from '@/components/workspace/tabs/projects/CreateMediaSetModal';
import WarehouseDestinationCard, { type WarehouseDestination } from '@/components/sources/newsource/WarehouseDestinationCard';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { useOrganization } from '@clerk/nextjs';
import { warehouseKind, warehouseKindToAssetKind } from '@/lib/datasets/warehouse-kind';
import { tierOrNull, TIER_META, type DatasetTier } from '@/lib/datasets/tier';
import type { Substrate } from '@/lib/compute/contract';
import TierBadge from '@/components/workspace/shared/TierBadge';
import { PK_GOLD } from '@/components/workspace/tabs/modelmanager/objecttype/PropertyRoleBadges';
import { toast } from 'sonner';
import {
  TreeGuides, TreeChevron, TreeChevronSpacer, TreeIcon, buildGuides, ancestorGuides, selectionStyle,
  TREE_ROW_H,
} from '@/components/workspace/shared/warehouseTree';
import PipelineNodeContextMenu, { type PipelineContextMenuItem } from '@/components/workspace/tabs/pipelines/PipelineNodeContextMenu';
import { createAnalysisNotebook } from '@/components/workspace/tabs/pipelines/analyzeInJupyter';
import { downloadDatasetCsv } from '@/components/workspace/tabs/pipelines/downloadDatasetCsv';

const ACCENT = '#a0522d';
const VOLUME_COLOR = '#a371f7';
const DATASET_COLOR = '#2D8659'; // verde reglamentario del dataset (mismo que la app Datasets)
const UNSTRUCTURED_COLOR = '#8A9BA8'; // gris intermedio (mismo que Lineage/Files para unstructured)
const VIEW_COLOR = '#58a6ff'; // vista (objeto del catálogo · SELECT almacenada)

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
interface SchemaNode { id: string; name: string; comment?: string | null; created_at?: string | null; owner?: string | null; datasets: DsItem[]; volumes: DsItem[]; unstructuredDatasets: DsItem[]; views?: DsItem[] }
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
// Objetivo del menú contextual / hover preview del árbol — lo bastante para
// construir el path cualificado y renderizar la card sin volver a buscar en
// `catalog`. `itemKind` es la variante de hoja (view/table/volume/unstructured)
// — el propio DsItem no la lleva; viene de en qué array del schema vivía.
type LeafKind = 'view' | 'table' | 'volume' | 'unstructured';
type CtxTarget =
  | { kind: 'catalog'; cat: CatalogNode }
  | { kind: 'schema'; cat: CatalogNode; schema: SchemaNode }
  | { kind: 'item'; cat: CatalogNode; schema: SchemaNode; item: DsItem; itemKind: LeafKind };

const TABS = ['Overview', 'Sample Data', 'Permissions', 'Details', 'History', 'Lineage', 'Insights', 'Quality'] as const;
type Tab = typeof TABS[number];

// Menú "Create" (estilo Unity Catalog). Solo 'catalog' está cableado; el resto
// son placeholders hasta su fase (volume=W2, credential/connection=W3, …).
type CreateMenuItem = { key: string; label: string; icon: string; soon?: boolean };
const CREATE_MENU: CreateMenuItem[] = [
  // Push volumes into the Warehouse (moved here from Project & Files): a media set
  // or an unstructured dataset, both Warehouse-native (no Files satellite).
  { key: 'upload-files', label: 'Upload files', icon: 'cloud-upload' },
  { key: 'catalog', label: 'Create a catalog', icon: 'cubes' },
  { key: 'schema', label: 'Create a schema', icon: 'curly-braces' },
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
// Etiqueta del SUBSTRATO resuelto por la puerta (Junction `Substrate`). El valor
// llega por el wire como string, pero el mapa es EXHAUSTIVO sobre el enum: si
// `Substrate` gana/renombra un miembro en lib/compute/contract.ts, esto rompe en
// tsc en vez de degradar en silencio a '—' (que es lo que pasó con 'postgres').
const SUBSTRATE_LABEL: Record<Substrate, string> = {
  iceberg: 'Iceberg · Lakekeeper → R2',
  pg: 'Postgres',
};
const sourceLabel = (src?: string) =>
  src && src in SUBSTRATE_LABEL ? SUBSTRATE_LABEL[src as Substrate] : '—';

// Icono/color/etiqueta de una hoja (view/table/volume/unstructured) — misma
// regla que las filas del árbol (icon/color/label inline en el map de
// `combined`), factorizada para que el hover preview no la duplique.
function leafKindMeta(kind: LeafKind, tier: DatasetTier | null) {
  return {
    icon: kind === 'view' ? 'eye-open' : kind === 'volume' ? 'box' : 'th',
    color: kind === 'view' ? VIEW_COLOR : kind === 'volume' ? VOLUME_COLOR
      : kind === 'unstructured' ? UNSTRUCTURED_COLOR
      : (tier ? TIER_META[tier].color : DATASET_COLOR),
    label: kind === 'view' ? 'View' : kind === 'volume' ? 'Volume'
      : kind === 'unstructured' ? 'Unstructured dataset'
      : (tier ? `Dataset · ${TIER_META[tier].label}` : 'Dataset'),
  };
}

// Aplana los 4 arrays de hojas de un schema (views/datasets/volumes/
// unstructured) preservando su LeafKind — mismo shape que `combined` en el
// árbol de la sidebar, reutilizado por el Home (favorites/recent items).
function taggedLeaves(sc: SchemaNode): { d: DsItem; kind: LeafKind }[] {
  return [
    ...(sc.views ?? []).map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'view' })),
    ...sc.datasets.map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'table' })),
    ...sc.volumes.map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'volume' })),
    ...sc.unstructuredDatasets.map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'unstructured' })),
  ];
}

// ── Breadcrumb de las 3 vistas de detalle (catalog/schema/item) ─────────────
// Un solo componente para las 3 — cada segmento salvo el último es un botón
// (subraya + se pinta de azul en hover); el último (la página actual) es
// texto plano. Raíz siempre "Warehouse Explorer" → goHome.
type BreadcrumbItem = { label: string; onClick?: () => void };
function Breadcrumb({ items }: { items: BreadcrumbItem[] }) {
  return (
    <div style={S.breadcrumb}>
      {items.map((it, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span style={S.breadcrumbSep}>›</span>}
          {it.onClick ? (
            <button type="button" className="ds-crumb" style={S.breadcrumbBtn} onClick={it.onClick}>{it.label}</button>
          ) : (
            <span style={S.breadcrumbCurrent}>{it.label}</span>
          )}
        </React.Fragment>
      ))}
    </div>
  );
}

// ── Hover preview card (Databricks/Foundry-style) ───────────────────────────
// Header icono+nombre+stat, lista de los primeros hijos (catalog→schemas,
// schema→items) o el detalle de stats (item, es hoja). Portal a <body> +
// position:fixed. Pico apuntando al centro vertical de la fila que disparó
// el hover — mismo mecanismo que el caret del RecentsFlyout (WorkspaceShell):
// cuadrado de 18px rotado 45°, con solo left+bottom border, cuyo fill tapa el
// borde de la card en la unión para leerse como una sola pestaña continua.
function HoverPreviewCard({ x, y, target, isFavorite, onToggleFavorite, onCopyPath, onMouseEnter, onMouseLeave }: {
  x: number; y: number; target: CtxTarget;
  isFavorite: boolean; onToggleFavorite: () => void; onCopyPath: () => void;
  onMouseEnter: () => void; onMouseLeave: () => void;
}) {
  const CARD_W = 300;
  const CARD_MAX_H = 340;
  const CARET_INSET = 20;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.min(x + 10, vw - CARD_W - 8);
  const top = Math.max(8, Math.min(y - CARET_INSET, vh - CARD_MAX_H - 8));
  const caretTop = Math.max(CARET_INSET, Math.min(y - top, CARD_MAX_H - CARET_INSET));
  const cardBg = 'var(--ws-bg, #0d1120)';
  const outlineC = 'var(--border-color-light, rgba(255,255,255,0.08))';

  let icon: string, color: string, title: string, subtitle: string;
  let rows: { icon: string; color: string; label: string; meta: string }[] = [];
  let moreCount = 0;
  let stats: { k: string; v: string }[] | null = null;

  if (target.kind === 'catalog') {
    const { cat } = target;
    icon = 'cubes'; color = ACCENT; title = cat.name;
    subtitle = `Catalog · ${cat.schemas.length} schema${cat.schemas.length === 1 ? '' : 's'}`;
    rows = cat.schemas.slice(0, 5).map((s) => {
      const count = s.datasets.length + s.volumes.length + s.unstructuredDatasets.length + (s.views?.length ?? 0);
      return { icon: 'curly-braces', color: ACCENT, label: s.name, meta: `${count} item${count === 1 ? '' : 's'}` };
    });
    moreCount = Math.max(0, cat.schemas.length - 5);
  } else if (target.kind === 'schema') {
    const { schema } = target;
    const combined: { d: DsItem; kind: LeafKind }[] = [
      ...(schema.views ?? []).map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'view' })),
      ...schema.datasets.map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'table' })),
      ...schema.volumes.map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'volume' })),
      ...schema.unstructuredDatasets.map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'unstructured' })),
    ];
    icon = 'curly-braces'; color = ACCENT; title = schema.name;
    subtitle = `Schema · ${combined.length} item${combined.length === 1 ? '' : 's'}`;
    rows = combined.slice(0, 5).map(({ d, kind }) => {
      const m = leafKindMeta(kind, kind === 'table' ? tierOrNull(d.tier) : null);
      return { icon: m.icon, color: m.color, label: d.display_name || d.name, meta: m.label };
    });
    moreCount = Math.max(0, combined.length - 5);
  } else {
    const { item, itemKind } = target;
    const tier = itemKind === 'table' ? tierOrNull(item.tier) : null;
    const m = leafKindMeta(itemKind, tier);
    icon = m.icon; color = m.color; title = item.display_name || item.name;
    subtitle = m.label;
    stats = [
      { k: 'Rows', v: fmtNum(item.row_count) },
      { k: 'Columns', v: fmtNum(item.column_count) },
      { k: 'Size', v: fmtBytes(item.size_bytes) },
      { k: 'Updated', v: fmtDate(item.updated_at) },
    ];
  }

  return createPortal(
    <div style={{ position: 'fixed', left, top, width: CARD_W, zIndex: 1400, pointerEvents: 'none' }}>
      {/* Pico — sólido, encima de la card (z-index 3), su fill tapa el borde
          izquierdo de la card en la unión para leer como una sola pestaña. */}
      <div style={{
        position: 'absolute', left: -7, top: caretTop - 9, width: 18, height: 18,
        background: cardBg, borderLeft: `1px solid ${outlineC}`, borderBottom: `1px solid ${outlineC}`,
        borderBottomLeftRadius: 1, transform: 'rotate(45deg)', zIndex: 3,
      }} />
      <div style={{ ...S.hoverCard, position: 'relative', zIndex: 2, pointerEvents: 'auto' }} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
        <div style={S.hoverHeader}>
          <span style={{ ...S.hoverIconBlock, background: `${color}22` }}><TreeIcon name={icon} size={16} color={color} /></span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={S.hoverTitle}>{title}</div>
            <div style={S.hoverSubtitle}>{subtitle}</div>
          </div>
          <div style={S.hoverHeaderActions}>
            <button type="button" className="ds-icon-btn" style={S.hoverIconBtn} title="Copy path" onClick={onCopyPath}>
              <TreeIcon name="duplicate" size={13} color="var(--ws-text-tertiary, #8b949e)" />
            </button>
            <button type="button" className="ds-icon-btn" style={S.hoverIconBtn} title={isFavorite ? 'Remove from favorites' : 'Add to favorites'} onClick={onToggleFavorite}>
              <TreeIcon name={isFavorite ? 'star' : 'star-empty'} size={14} color={isFavorite ? '#f0b429' : 'var(--ws-text-tertiary, #8b949e)'} />
            </button>
          </div>
        </div>
        {stats && (
          <div style={S.hoverStats}>
            {stats.map((st) => (
              <div key={st.k} style={S.hoverStatRow}>
                <span style={S.hoverStatK}>{st.k}</span>
                <span style={S.hoverStatV}>{st.v}</span>
              </div>
            ))}
          </div>
        )}
        {!stats && rows.length > 0 && (
          <>
            <div style={S.hoverDivider} />
            {rows.map((r, i) => (
              <div key={i} style={S.hoverRow}>
                <TreeIcon name={r.icon} size={13} color={r.color} />
                <span style={S.hoverRowLabel}>{r.label}</span>
                <span style={S.hoverRowMeta}>{r.meta}</span>
              </div>
            ))}
            {moreCount > 0 && <div style={S.hoverMore}>+{moreCount} more</div>}
          </>
        )}
        {!stats && rows.length === 0 && <div style={S.hoverEmpty}>Vacío</div>}
      </div>
    </div>,
    document.body,
  );
}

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
  const { organization: activeOrg } = useOrganization();
  const orgLabel = activeOrg?.name || 'Personal';
  const { navigateTo } = useWorkspace();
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
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; caretX: number } | null>(null);
  // ── Menú contextual del árbol (click derecho en catalog/schema/item) ──
  // Mismo renderer que el right-click del Pipeline Builder (PipelineNodeContextMenu):
  // portal a <body>, posicionado en el cursor, flip automático de borde.
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; target: CtxTarget } | null>(null);
  const openCtxMenu = (e: React.MouseEvent, target: CtxTarget) => {
    e.preventDefault(); e.stopPropagation();
    setHoverPreview(null);
    setCtxMenu({ x: e.clientX, y: e.clientY, target });
  };
  const ctxPath = (t: CtxTarget) => t.kind === 'catalog' ? t.cat.name
    : t.kind === 'schema' ? `${t.cat.name}.${t.schema.name}`
    : `${t.cat.name}.${t.schema.name}.${t.item.name}`;
  const ctxKindLabel = (t: CtxTarget) => t.kind === 'catalog' ? 'catalog' : t.kind === 'schema' ? 'schema' : 'item';

  // ── Favoritos (warehouse_favorites, 20261244) — per-user-per-workspace,
  // persistido server-side vía /api/dataspace/favorites. `favKey` es la clave
  // local `${resource_type}:${resource_id}` usada para el Set en memoria.
  const targetResource = (t: CtxTarget): { type: 'catalog' | 'schema' | 'dataset'; id: string } =>
    t.kind === 'catalog' ? { type: 'catalog', id: t.cat.id }
    : t.kind === 'schema' ? { type: 'schema', id: t.schema.id }
    : { type: 'dataset', id: t.item.id };
  const favKey = (r: { type: string; id: string }) => `${r.type}:${r.id}`;
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  useEffect(() => {
    fetch('/api/dataspace/favorites').then((r) => r.json()).then((d) => {
      const favs = Array.isArray(d?.favorites) ? d.favorites : [];
      setFavorites(new Set(favs.map((f: any) => `${f.resource_type}:${f.resource_id}`)));
    }).catch(() => {});
  }, []);
  const toggleFavorite = (t: CtxTarget) => {
    const r = targetResource(t);
    const key = favKey(r);
    const wasFav = favorites.has(key);
    setFavorites((prev) => { const n = new Set(prev); wasFav ? n.delete(key) : n.add(key); return n; });
    fetch('/api/dataspace/favorites', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resourceType: r.type, resourceId: r.id }),
    }).then((res) => res.json()).then((d) => {
      if (typeof d?.favorited === 'boolean' && d.favorited === wasFav) {
        // El servidor discrepa del optimista (carrera/estado previo) — corrige.
        setFavorites((prev) => { const n = new Set(prev); d.favorited ? n.add(key) : n.delete(key); return n; });
      }
    }).catch(() => {
      setFavorites((prev) => { const n = new Set(prev); wasFav ? n.add(key) : n.delete(key); return n; });
      toast.error('No se pudo actualizar favoritos');
    });
  };

  // ── Rename inline (catalog/schema/item) — mismo patrón visual que el input
  // de "crear catalog" (S.inlineInput), persistido vía PATCH { name } contra
  // el mismo endpoint que ya usa comment/description/tier. `renameKey` evita
  // que una fila se confunda con otra: combina kind+id, no solo id (ids son
  // uuid así que la colisión cross-kind es en la práctica imposible, pero es
  // gratis ser explícito).
  const renameKey = (t: CtxTarget) => `${t.kind}:${t.kind === 'catalog' ? t.cat.id : t.kind === 'schema' ? t.schema.id : t.item.id}`;
  const renameOriginal = (t: CtxTarget) => t.kind === 'catalog' ? t.cat.name : t.kind === 'schema' ? t.schema.name : (t.item.display_name || t.item.name);
  const renameUrl = (t: CtxTarget) => t.kind === 'catalog' ? `/api/dataspace/catalogs/${t.cat.id}`
    : t.kind === 'schema' ? `/api/dataspace/schemas/${t.schema.id}`
    : `/api/dataspace/datasets/${t.item.id}`;
  const [renaming, setRenaming] = useState<{ target: CtxTarget; value: string; busy: boolean } | null>(null);
  const startRename = (t: CtxTarget) => setRenaming({ target: t, value: renameOriginal(t), busy: false });
  const cancelRename = () => setRenaming(null);
  const commitRename = async () => {
    if (!renaming || renaming.busy) return;
    const { target: t, value } = renaming;
    const name = value.trim();
    if (!name || name === renameOriginal(t)) { setRenaming(null); return; }
    setRenaming((r) => r ? { ...r, busy: true } : r);
    try {
      const res = await fetch(renameUrl(t), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        toast.error(e?.message || 'No se pudo renombrar');
        setRenaming((r) => r ? { ...r, busy: false } : r);
        return;
      }
      setRenaming(null);
      toast.success('Renombrado');
      await load(false);
    } catch {
      toast.error('No se pudo renombrar');
      setRenaming((r) => r ? { ...r, busy: false } : r);
    }
  };

  const ctxMenuItems: PipelineContextMenuItem[] = ctxMenu ? [
    // Solo catalog/schema son renombrables — un dataset/volume/unstructured
    // vive de su coordenada (workspace_id, schema_id, name) referenciada
    // desde fuera (SQL, pipelines, notebooks); su rename es la migración
    // "cambiar el direccionamiento", no un simple UPDATE — fuera de alcance.
    { id: 'rename', label: 'Rename', iconName: 'text-highlight', disabled: ctxMenu.target.kind === 'item' },
    { id: 'copy-path', label: `Copy ${ctxKindLabel(ctxMenu.target)} path`, iconName: 'clipboard' },
    {
      id: 'favorite',
      label: favorites.has(favKey(targetResource(ctxMenu.target))) ? 'Remove from favorites' : 'Add to favorites',
      iconName: favorites.has(favKey(targetResource(ctxMenu.target))) ? 'star' : 'star-empty',
    },
  ] : [];
  const onCtxAction = (id: string) => {
    if (!ctxMenu) return;
    const t = ctxMenu.target;
    if (id === 'copy-path') {
      navigator.clipboard.writeText(ctxPath(t)).then(() => toast.success('Path copiado')).catch(() => toast.error('No se pudo copiar el path'));
    } else if (id === 'favorite') {
      toggleFavorite(t);
    } else if (id === 'rename') {
      startRename(t);
    }
    setCtxMenu(null);
  };

  // ── Hover preview (Databricks/Foundry-style) — pasar el cursor sobre una fila
  // del árbol muestra sus stats + primeros hijos, sin necesidad de seleccionarla.
  // Delay de entrada (evita parpadeo al recorrer el árbol rápido) + delay corto
  // de salida (evita parpadeo al cruzar el hueco entre la fila y la card).
  const [hoverPreview, setHoverPreview] = useState<{ x: number; y: number; target: CtxTarget } | null>(null);
  const hoverInTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverOutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleHoverPreview = (e: React.MouseEvent, target: CtxTarget) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
    if (hoverInTimer.current) clearTimeout(hoverInTimer.current);
    // y = centro vertical de la fila — el pico de la card apunta justo ahí,
    // igual que el caret del RecentsFlyout apunta al icono del rail.
    hoverInTimer.current = setTimeout(() => setHoverPreview({ x: rect.right, y: rect.top + rect.height / 2, target }), 350);
  };
  const cancelHoverPreview = () => {
    if (hoverInTimer.current) clearTimeout(hoverInTimer.current);
    hoverOutTimer.current = setTimeout(() => setHoverPreview(null), 120);
  };
  useEffect(() => () => {
    if (hoverInTimer.current) clearTimeout(hoverInTimer.current);
    if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
  }, []);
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
  // "Reveal in tree" — cualquier navegación que abra un catalog/schema/item
  // (desde el Home, el breadcrumb, o un deep-link) debe además abrir sus
  // ancestros en el árbol de la sidebar; si no, la vista de detalle cambia
  // pero el árbol se queda ciego a lo que hay seleccionado.
  const revealInTree = (catalogId?: string, schemaId?: string) => {
    setOpenOrg(true);
    if (!catalogId && !schemaId) return;
    setExpanded((p) => {
      const n = new Set(p);
      if (catalogId) n.add(catalogId);
      if (schemaId) n.add(schemaId);
      return n;
    });
  };
  const selectLeaf = (d: DsItem, catName: string, schemaName: string) => {
    setSelected(d); setSelectedCatalog(null); setSelectedSchema(null); setSelPath({ catalog: catName, schema: schemaName });
    const cat = catalog?.catalogs.find((c) => c.name === catName);
    const sc = cat?.schemas.find((s) => s.name === schemaName);
    revealInTree(cat?.id, sc?.id);
  };
  const allLeaves = (): DsItem[] => (catalog?.catalogs || []).flatMap((c) => c.schemas.flatMap((s) => [...s.datasets, ...s.volumes, ...s.unstructuredDatasets]));

  // ── Navegación del breadcrumb (compartida por las 3 vistas de detalle) ──
  const goHome = () => { setSelectedCatalog(null); setSelectedSchema(null); setSelected(null); setSelPath(null); };
  const openCatalogByName = (name: string) => {
    const cat = catalog?.catalogs.find((c) => c.name === name);
    if (cat) { setSelectedCatalog(cat); setSelectedSchema(null); setSelected(null); setSelPath(null); revealInTree(cat.id); }
  };
  const openSchemaByName = (catName: string, schemaName: string) => {
    const cat = catalog?.catalogs.find((c) => c.name === catName);
    const sc = cat?.schemas.find((s) => s.name === schemaName);
    if (cat && sc) { setSelectedSchema({ catalog: cat, schema: sc }); setSelectedCatalog(null); setSelected(null); setSelPath(null); revealInTree(cat.id, sc.id); }
  };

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
  // Toma el rect del propio disparador (currentTarget) — así el mismo handler
  // sirve para el botón "New" de la app top bar Y el "+New" del Home, sin
  // necesitar un ref fijo por cada uno.
  const openCreateMenu = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setMenuPos({ top: r.bottom + 4, left: Math.max(8, r.right - 214), caretX: r.left + r.width / 2 });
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
    else if (key === 'schema') {
      // El menú vive ahora en la app top bar (fuera del árbol), sin contexto de
      // fila — usa el catálogo seleccionado o, si no hay ninguno, el primero.
      const cat = selectedCatalog || catalog?.catalogs?.[0];
      if (cat) openSchemaModal(cat.id);
      else toast.error('Crea un catálogo primero');
    }
    else if (key === 'upload-files') openDestPicker('upload');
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
      <AppTopBar
        icon="cloud-server" iconColor={ACCENT} title="Data Warehouse" strongBorder
        onIconClick={goHome}
        right={
          <button type="button" className="ds-share-btn" style={S.shareBtn} onClick={openCreateMenu}>
            <Bp name="add" size={14} color="var(--ws-text-secondary, #c9d1d9)" />
            <span>New</span>
          </button>
        }
      />
      <div style={S.container}>
        {/* ── ÁRBOL DEL CATÁLOGO ── */}
        <aside style={S.sidebar}>
          <div style={S.searchWrap}>
            <Bp name="search" size={12} color="var(--ws-text-tertiary, #8b949e)" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tables…" style={S.search} />
          </div>
          <div style={S.tree}>
            {/* Organización activa (Clerk) */}
            <button className="ds-node" style={S.section} onClick={() => setOpenOrg((v) => !v)}>
              <TreeChevron open={openOrg} />
              <DarkTooltip label="Organization" style={{ cursor: 'inherit' }}><TreeIcon name="office" size={14} color="var(--ws-text-secondary,#c9d1d9)" /></DarkTooltip>
              <span style={S.nodeLabel}>{orgLabel}</span>
            </button>

            {openOrg && creating?.type === 'catalog' && (
              <div style={S.node}>
                <TreeGuides guides={buildGuides([], true)} />
                <TreeChevronSpacer />
                <TreeIcon name="cubes" size={14} color={ACCENT} />
                <input autoFocus value={newName} disabled={busy} onChange={(e) => setNewName(e.target.value)} onKeyDown={onCreateKey} onBlur={cancelCreate} placeholder="catalog name…" style={S.inlineInput} />
              </div>
            )}

            {openOrg && (catalog?.catalogs || []).map((cat, ci) => {
              const isLastCat = ci === (catalog?.catalogs.length ?? 1) - 1;
              const catGuides = buildGuides([], isLastCat);
              return (
              <div key={cat.id}>
                <button className="ds-node" style={{ ...S.node, ...(selectedCatalog?.id === cat.id ? selectionStyle(ACCENT) : {}) }} onClick={() => { setSelectedCatalog(cat); setSelectedSchema(null); setSelected(null); setSelPath(null); toggle(cat.id); }} onContextMenu={(e) => openCtxMenu(e, { kind: 'catalog', cat })} onMouseEnter={(e) => scheduleHoverPreview(e, { kind: 'catalog', cat })} onMouseLeave={cancelHoverPreview}>
                  <TreeGuides guides={catGuides} />
                  <TreeChevron open={expanded.has(cat.id)} />
                  <DarkTooltip label="Catalog" style={{ cursor: 'inherit' }}><TreeIcon name="cubes" color={ACCENT} /></DarkTooltip>
                  {renaming && renameKey(renaming.target) === `catalog:${cat.id}` ? (
                    <input autoFocus value={renaming.value} disabled={renaming.busy}
                      onChange={(e) => setRenaming((r) => r ? { ...r, value: e.target.value } : r)}
                      onKeyDown={(e) => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') cancelRename(); }}
                      onBlur={commitRename} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.target.select()}
                      style={S.inlineInput} />
                  ) : (
                    <span style={S.nodeLabel}>{cat.name}</span>
                  )}
                </button>

                {expanded.has(cat.id) && cat.schemas.map((s, si) => {
                  const isLastSchema = si === cat.schemas.length - 1;
                  const schemaGuides = buildGuides([!isLastCat], isLastSchema);
                  const ds = s.datasets.filter(matchDs);
                  const vols = s.volumes.filter(matchDs);
                  const unstruct = s.unstructuredDatasets.filter(matchDs);
                  const views = (s.views ?? []).filter(matchDs);
                  const combined: { d: DsItem; kind: LeafKind }[] = [
                    ...views.map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'view' })),
                    ...ds.map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'table' })),
                    ...vols.map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'volume' })),
                    ...unstruct.map((d): { d: DsItem; kind: LeafKind } => ({ d, kind: 'unstructured' })),
                  ];
                  return (
                    <div key={s.id}>
                      <button className="ds-node" style={{ ...S.node, ...(selectedSchema?.schema.id === s.id ? selectionStyle(ACCENT) : {}) }} onClick={() => { setSelectedSchema({ catalog: cat, schema: s }); setSelectedCatalog(null); setSelected(null); setSelPath(null); toggle(s.id); }} onContextMenu={(e) => openCtxMenu(e, { kind: 'schema', cat, schema: s })} onMouseEnter={(e) => scheduleHoverPreview(e, { kind: 'schema', cat, schema: s })} onMouseLeave={cancelHoverPreview}>
                        <TreeGuides guides={schemaGuides} />
                        <TreeChevron open={expanded.has(s.id)} />
                        <DarkTooltip label="Schema" style={{ cursor: 'inherit' }}><TreeIcon name="curly-braces" color="var(--ws-text-secondary, #c9d1d9)" /></DarkTooltip>
                        {renaming && renameKey(renaming.target) === `schema:${s.id}` ? (
                          <input autoFocus value={renaming.value} disabled={renaming.busy}
                            onChange={(e) => setRenaming((r) => r ? { ...r, value: e.target.value } : r)}
                            onKeyDown={(e) => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') cancelRename(); }}
                            onBlur={commitRename} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.target.select()}
                            style={S.inlineInput} />
                        ) : (
                          <span style={S.nodeLabel}>{s.name}</span>
                        )}
                      </button>
                      {expanded.has(s.id) && combined.map(({ d, kind }, li) => {
                        const isLastLeaf = li === combined.length - 1;
                        const leafGuides = buildGuides([!isLastCat, !isLastSchema], isLastLeaf);
                        const isSel = selected?.id === d.id;
                        // El TIER colorea el icono de tabla (bronce/plata/oro). Sin tier
                        // (normal) → verde por defecto. SSOT: TIER_META / tierOrNull.
                        const tier = kind === 'table' ? tierOrNull(d.tier) : null;
                        const icon = kind === 'view' ? 'eye-open' : kind === 'volume' ? 'box' : 'th';
                        const color = kind === 'view' ? (isSel ? ACCENT : VIEW_COLOR)
                          : kind === 'volume' ? (isSel ? ACCENT : VOLUME_COLOR)
                          : kind === 'unstructured' ? UNSTRUCTURED_COLOR
                          : (tier ? TIER_META[tier].color : DATASET_COLOR);
                        const label = kind === 'view' ? 'View' : kind === 'volume' ? 'Volume'
                          : kind === 'unstructured' ? 'Unstructured dataset'
                          : (tier ? `Dataset · ${TIER_META[tier].label}` : 'Dataset');
                        return (
                          <button key={d.id} className="ds-node" style={{ ...S.leaf, ...(isSel ? selectionStyle(ACCENT) : {}) }} onClick={() => selectLeaf(d, cat.name, s.name)} onContextMenu={(e) => openCtxMenu(e, { kind: 'item', cat, schema: s, item: d, itemKind: kind })} onMouseEnter={(e) => scheduleHoverPreview(e, { kind: 'item', cat, schema: s, item: d, itemKind: kind })} onMouseLeave={cancelHoverPreview}>
                            <TreeGuides guides={leafGuides} />
                            <TreeChevronSpacer />
                            <DarkTooltip label={label} style={{ cursor: 'inherit' }}><TreeIcon name={icon} color={color} /></DarkTooltip>
                            <span style={S.nodeLabel}>{d.display_name || d.name}</span>
                          </button>
                        );
                      })}
                      {expanded.has(s.id) && combined.length === 0 && (
                        <div style={S.emptyRow}>
                          <TreeGuides guides={ancestorGuides([!isLastCat, !isLastSchema])} />
                          <TreeChevronSpacer />
                          <span style={S.emptyHintInline}>Vacío</span>
                        </div>
                      )}
                    </div>
                  );
                })}
                {expanded.has(cat.id) && !cat.schemas.length && (
                  <div style={S.emptyRow}>
                    <TreeGuides guides={ancestorGuides([!isLastCat])} />
                    <TreeChevronSpacer />
                    <span style={S.emptyHintInline}>Sin schemas</span>
                  </div>
                )}
              </div>
              );
            })}

            {/* Shares received (EDC) */}
            <button className="ds-node" style={{ ...S.section, marginTop: 6 }} onClick={() => setOpenShares((v) => !v)}>
              <TreeChevron open={openShares} />
              <DarkTooltip label="Shares" style={{ cursor: 'inherit' }}><TreeIcon name="import" size={14} color="var(--ws-text-secondary,#c9d1d9)" /></DarkTooltip>
              <span>Shares received</span>
            </button>
            {openShares && (catalog?.shares || []).map((s, si) => {
              const isLastShare = si === (catalog?.shares?.length ?? 1) - 1;
              const shareGuides = buildGuides([], isLastShare);
              return (
                <button key={s.id} className="ds-node" style={S.leaf}
                  onClick={() => { const t = s.target_dataset_id; if (t) { setSelectedCatalog(null); setSelectedSchema(null); setSelected(allLeaves().find((d) => d.id === t) || { id: t, name: s.asset_id || 'shared' }); setSelPath({ catalog: 'Shares received', schema: s.counterparty || 'partner' }); } }}
                  title={s.counterparty || ''}>
                  <TreeGuides guides={shareGuides} />
                  <TreeChevronSpacer />
                  <DarkTooltip label="Shared table" style={{ cursor: 'inherit' }}><TreeIcon name="th" color="var(--ws-text-tertiary,#8b949e)" /></DarkTooltip>
                  <span style={S.nodeLabel}>{s.asset_id || s.id.slice(0, 8)}</span>
                  <span style={{ ...S.stateDot, background: s.state === 'COMPLETED' || s.state === 'LANDED' ? '#3fb950' : '#d29922' }} />
                </button>
              );
            })}
            {openShares && !(catalog?.shares?.length) && (
              <div style={S.emptyHint}>Sin assets consumidos todavía</div>
            )}
          </div>
        </aside>

        {/* ── DETALLE DEL ITEM ── */}
        <main style={S.main}>
          {selectedSchema ? (
            <SchemaDetail catalog={selectedSchema.catalog} schema={selectedSchema.schema} onSelectItem={selectLeaf} onSaveComment={saveSchemaComment} onGoHome={goHome} onOpenCatalog={openCatalogByName} />
          ) : selectedCatalog ? (
            <CatalogDetail
              catalog={selectedCatalog}
              onCreateSchema={(cid) => openSchemaModal(cid)}
              onOpenSchema={(cat, sc) => { setSelectedSchema({ catalog: cat, schema: sc }); setSelectedCatalog(null); revealInTree(cat.id, sc.id); }}
              onSaveComment={saveCatalogComment}
              onGoHome={goHome}
            />
          ) : !selected ? (
            <WarehouseHome
              catalog={catalog}
              favorites={favorites}
              onOpenCatalog={(cat) => { setSelectedCatalog(cat); setSelectedSchema(null); setSelected(null); setSelPath(null); revealInTree(cat.id); }}
              onOpenSchema={(cat, sc) => { setSelectedSchema({ catalog: cat, schema: sc }); setSelectedCatalog(null); setSelected(null); setSelPath(null); revealInTree(cat.id, sc.id); }}
              onOpenItem={selectLeaf}
              onNewCatalog={() => startCreate({ type: 'catalog' })}
              onNewSchema={() => {
                const cat = selectedCatalog || catalog?.catalogs?.[0];
                if (cat) openSchemaModal(cat.id); else toast.error('Crea un catálogo primero');
              }}
              onUpload={() => openDestPicker('upload')}
              onNewMediaSet={() => openDestPicker('media-set')}
              onOpenSqlEditor={() => navigateTo({ id: 'sql-editor', type: 'sql-editor', label: 'SQL Editor' })}
              onOpenCreateMenu={openCreateMenu}
            />
          ) : (
            <ItemDetail selected={selected} path={selPath} descriptor={descriptor} history={history} sample={sample} sampleLoading={sampleLoading} tab={tab} setTab={setTab} onSaveDescription={saveItemDescription} onPromote={promoteItem} onGoHome={goHome} onOpenCatalog={openCatalogByName} onOpenSchema={openSchemaByName} />
          )}
        </main>
      </div>

      {/* ── Menú "Create" (Add data + los 6 Create a…) ── */}
      {menuOpen && menuPos && (
        <>
          <div style={S.menuBackdrop} onClick={() => setMenuOpen(false)} />
          <div style={{ ...S.menuCaret, top: menuPos.top - 7, left: Math.max(10, Math.min(menuPos.caretX - menuPos.left - 7, 214 - 10)) }} />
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

      {/* ── Menú contextual (click derecho en catalog/schema/item) ── */}
      <PipelineNodeContextMenu
        open={!!ctxMenu}
        position={ctxMenu ? { x: ctxMenu.x, y: ctxMenu.y } : { x: 0, y: 0 }}
        items={ctxMenuItems}
        onAction={onCtxAction}
        onClose={() => setCtxMenu(null)}
      />

      {/* ── Hover preview (pasar el cursor sobre catalog/schema/item) ── */}
      {hoverPreview && !ctxMenu && (
        <HoverPreviewCard
          x={hoverPreview.x} y={hoverPreview.y} target={hoverPreview.target}
          isFavorite={favorites.has(favKey(targetResource(hoverPreview.target)))}
          onToggleFavorite={() => toggleFavorite(hoverPreview.target)}
          onCopyPath={() => navigator.clipboard.writeText(ctxPath(hoverPreview.target)).then(() => toast.success('Path copiado')).catch(() => toast.error('No se pudo copiar el path'))}
          onMouseEnter={() => { if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current); }}
          onMouseLeave={cancelHoverPreview}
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

// ── Home del Warehouse (VS Code/Microsoft Start-page style) ─────────────────
// Reemplaza el empty-state genérico cuando no hay nada seleccionado: barra
// de búsqueda grande con dropdown propio (Chrome-omnibox style — NO filtra
// la sidebar, tiene su propio índice plano de catalog/schema/item), task bar
// de acciones rápidas, y dos columnas (Favorites / Recent items) resueltas
// desde el árbol ya cargado — sin pedir nada nuevo al servidor.
const TASKBAR_ITEMS = (h: {
  onNewCatalog: () => void; onNewSchema: () => void; onUpload: () => void; onNewMediaSet: () => void; onOpenSqlEditor: () => void;
}) => [
  { key: 'catalog', label: 'New catalog', icon: 'cubes', onClick: h.onNewCatalog },
  { key: 'schema', label: 'New schema', icon: 'curly-braces', onClick: h.onNewSchema },
  { key: 'upload', label: 'Upload files', icon: 'cloud-upload', onClick: h.onUpload },
  { key: 'media-set', label: 'Create a media set', icon: 'media', onClick: h.onNewMediaSet },
  { key: 'sql', label: 'SQL Editor', icon: 'console', onClick: h.onOpenSqlEditor },
];

function WarehouseHome({ catalog, favorites, onOpenCatalog, onOpenSchema, onOpenItem, onNewCatalog, onNewSchema, onUpload, onNewMediaSet, onOpenSqlEditor, onOpenCreateMenu }: {
  catalog: Catalog | null;
  favorites: Set<string>;
  onOpenCatalog: (cat: CatalogNode) => void;
  onOpenSchema: (cat: CatalogNode, schema: SchemaNode) => void;
  onOpenItem: (d: DsItem, catName: string, schemaName: string) => void;
  onNewCatalog: () => void; onNewSchema: () => void; onUpload: () => void; onNewMediaSet: () => void; onOpenSqlEditor: () => void;
  onOpenCreateMenu: (e: React.MouseEvent<HTMLElement>) => void;
}) {
  type HomeRow = { key: string; icon: string; color: string; label: string; meta: string; onClick: () => void };

  // ── Búsqueda propia del Home (Chrome-omnibox style) — YA NO reutiliza el
  // `search` de la sidebar (esa mezcla era la "imprecisión": tipear en el
  // Home filtraba un árbol que ni siquiera se ve desde aquí). Autocompleta
  // en un dropdown propio, sobre un índice plano de catalog+schema+item.
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!searchOpen) return;
    const onDown = (e: MouseEvent) => { if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) setSearchOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSearchOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [searchOpen]);

  const searchIndex = useMemo(() => {
    const idx: (HomeRow & { kindLabel: string })[] = [];
    for (const cat of catalog?.catalogs ?? []) {
      idx.push({ key: `c:${cat.id}`, icon: 'cubes', color: ACCENT, label: cat.name, meta: 'Catalog', kindLabel: 'Catalog', onClick: () => onOpenCatalog(cat) });
      for (const sc of cat.schemas) {
        idx.push({ key: `s:${sc.id}`, icon: 'curly-braces', color: 'var(--ws-text-secondary, #c9d1d9)', label: sc.name, meta: cat.name, kindLabel: 'Schema', onClick: () => onOpenSchema(cat, sc) });
        for (const { d, kind } of taggedLeaves(sc)) {
          const m = leafKindMeta(kind, kind === 'table' ? tierOrNull(d.tier) : null);
          idx.push({ key: `i:${d.id}`, icon: m.icon, color: m.color, label: d.display_name || d.name, meta: `${cat.name}.${sc.name}`, kindLabel: m.label, onClick: () => onOpenItem(d, cat.name, sc.name) });
        }
      }
    }
    return idx;
  }, [catalog, onOpenCatalog, onOpenSchema, onOpenItem]);

  const q = query.trim().toLowerCase();
  const searchResults = q ? searchIndex.filter((r) => r.label.toLowerCase().includes(q)).slice(0, 8) : [];

  const favoriteRows: HomeRow[] = [];
  for (const key of favorites) {
    const [type, id] = key.split(':');
    if (type === 'catalog') {
      const cat = catalog?.catalogs.find((c) => c.id === id);
      if (cat) favoriteRows.push({ key, icon: 'cubes', color: ACCENT, label: cat.name, meta: 'Catalog', onClick: () => onOpenCatalog(cat) });
    } else if (type === 'schema') {
      outer: for (const cat of catalog?.catalogs ?? []) {
        for (const sc of cat.schemas) {
          // Schema es "chrome" neutro — el color se reserva para la hoja
          // (tier/volume/unstructured), igual que en el árbol de la sidebar.
          if (sc.id === id) { favoriteRows.push({ key, icon: 'curly-braces', color: 'var(--ws-text-secondary, #c9d1d9)', label: sc.name, meta: cat.name, onClick: () => onOpenSchema(cat, sc) }); break outer; }
        }
      }
    } else {
      outer2: for (const cat of catalog?.catalogs ?? []) {
        for (const sc of cat.schemas) {
          const found = taggedLeaves(sc).find((x) => x.d.id === id);
          if (found) {
            const { d, kind } = found;
            const m = leafKindMeta(kind, kind === 'table' ? tierOrNull(d.tier) : null);
            favoriteRows.push({ key, icon: m.icon, color: m.color, label: d.display_name || d.name, meta: `${cat.name}.${sc.name}`, onClick: () => onOpenItem(d, cat.name, sc.name) });
            break outer2;
          }
        }
      }
    }
  }

  // "Relevant items" = most recently updated across the whole tree — sort by
  // a real timestamp (not the formatted label), then take the top 8. Icon/
  // color propagan por kind real (view/volume/unstructured/tier), igual que
  // el árbol — no todo es "th" verde.
  const recentRanked: { ts: number; row: HomeRow }[] = [];
  for (const cat of catalog?.catalogs ?? []) {
    for (const sc of cat.schemas) {
      for (const { d, kind } of taggedLeaves(sc)) {
        const tier = kind === 'table' ? tierOrNull(d.tier) : null;
        const m = leafKindMeta(kind, tier);
        const stamp = d.updated_at || d.created_at;
        recentRanked.push({
          ts: stamp ? new Date(stamp).getTime() : 0,
          row: {
            key: d.id, icon: m.icon, color: m.color,
            label: d.display_name || d.name, meta: `${cat.name}.${sc.name} · ${fmtDate(stamp)}`,
            onClick: () => onOpenItem(d, cat.name, sc.name),
          },
        });
      }
    }
  }
  const topRecent = recentRanked.sort((a, b) => b.ts - a.ts).slice(0, 8).map((x) => x.row);

  return (
    <div style={S.home}>
      <div style={S.homeHeader}>
        <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em' }}>Data Warehouse</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" className="ds-topbar-new-btn" style={S.topBarNewBtn} title="Coming soon">
            <Bp name="shield" size={13} color="var(--ws-text-secondary, #c9d1d9)" />
            Índex
          </button>
          <button type="button" className="ds-topbar-new-btn" style={S.topBarNewBtn} title="Coming soon">
            <Bp name="people" size={13} color="var(--ws-text-secondary, #c9d1d9)" />
            Share
          </button>
          <button type="button" className="ds-create-schema-btn" style={S.createSchemaBtn} onClick={onOpenCreateMenu}>
            <Bp name="plus" size={13} color="#fff" />
            New
          </button>
        </div>
      </div>

      <div ref={searchBoxRef} style={S.homeSearchBox}>
        <div style={S.homeSearchWrap}>
          <Bp name="search" size={14} color="var(--ws-text-tertiary, #8b949e)" />
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setSearchOpen(true); }}
            onFocus={() => setSearchOpen(true)}
            placeholder="Search catalogs, schemas, tables…"
            style={S.homeSearchInput}
          />
        </div>
        {searchOpen && q && (
          <div style={S.homeSearchDropdown}>
            {searchResults.length === 0 ? (
              <div style={S.homeEmpty}>Sin resultados para “{query}”.</div>
            ) : searchResults.map((r) => (
              <button key={r.key} className="ds-home-row" style={S.homeSearchRow} onClick={() => { r.onClick(); setSearchOpen(false); setQuery(''); }}>
                <Bp name={r.icon} size={14} color={r.color} />
                <span style={S.homeCardLabel}>{r.label}</span>
                <span style={S.homeSearchKind}>{r.kindLabel}</span>
                <span style={S.homeCardMeta}>{r.meta}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div style={S.homeTaskbar}>
        {TASKBAR_ITEMS({ onNewCatalog, onNewSchema, onUpload, onNewMediaSet, onOpenSqlEditor }).map((it) => (
          <button key={it.key} className="ds-home-task" style={S.homeTaskBtn} onClick={it.onClick}>
            <Bp name={it.icon} size={13} color="var(--ws-text-secondary,#c9d1d9)" />
            {it.label}
          </button>
        ))}
      </div>

      <div style={S.homeGrid}>
        <div style={S.homeCol}>
          <div style={S.homeColTitle}><Bp name="star" size={12} color="#f0b429" /> Favorites</div>
          <div style={S.homeCard}>
            {favoriteRows.length === 0 ? (
              <div style={S.homeEmpty}>No favorites.</div>
            ) : favoriteRows.map((r) => (
              <button key={r.key} className="ds-home-row" style={S.homeCardRow} onClick={r.onClick}>
                <Bp name={r.icon} size={14} color={r.color} />
                <span style={S.homeCardLabel}>{r.label}</span>
                <span style={S.homeCardMeta}>{r.meta}</span>
              </button>
            ))}
          </div>
        </div>
        <div style={S.homeCol}>
          <div style={S.homeColTitle}><Bp name="history" size={12} color="var(--ws-text-tertiary,#8b949e)" /> Recent items</div>
          <div style={S.homeCard}>
            {topRecent.length === 0 ? (
              <div style={S.homeEmpty}>Sin datos todavía — crea un catalog para empezar.</div>
            ) : topRecent.map((r) => (
              <button key={r.key} className="ds-home-row" style={S.homeCardRow} onClick={r.onClick}>
                <Bp name={r.icon} size={14} color={r.color} />
                <span style={S.homeCardLabel}>{r.label}</span>
                <span style={S.homeCardMeta}>{r.meta}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Vista detalle del SCHEMA (Databricks-style: header + object-type pills + tabla) ──
const SCHEMA_OBJ_TYPES = ['Tables', 'Volumes', 'Unstructured', 'Models', 'Functions', 'Services', 'Connections'] as const;
function SchemaDetail({ catalog, schema, onSelectItem, onSaveComment, onGoHome, onOpenCatalog }: {
  catalog: CatalogNode;
  schema: SchemaNode;
  onSelectItem: (d: DsItem, catName: string, schemaName: string) => void;
  onSaveComment: (catalogId: string, schemaId: string, comment: string | null) => Promise<void>;
  onGoHome: () => void;
  onOpenCatalog: (catalogName: string) => void;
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
        <Breadcrumb items={[
          { label: 'Warehouse Explorer', onClick: onGoHome },
          { label: catalog.name, onClick: () => onOpenCatalog(catalog.name) },
          { label: schema.name },
        ]} />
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
function CatalogDetail({ catalog, onCreateSchema, onOpenSchema, onSaveComment, onGoHome }: {
  catalog: CatalogNode;
  onCreateSchema: (catalogId: string) => void;
  onOpenSchema: (catalog: CatalogNode, schema: SchemaNode) => void;
  onSaveComment: (catalogId: string, comment: string | null) => Promise<void>;
  onGoHome: () => void;
}) {
  const CTABS = ['Overview', 'Permissions', 'Details'] as const;
  const [ctab, setCtab] = useState<typeof CTABS[number]>('Overview');
  const schemas = catalog.schemas;
  return (
    <div style={S.detail}>
      <div style={S.detailHead}>
        <Breadcrumb items={[
          { label: 'Warehouse Explorer', onClick: onGoHome },
          { label: catalog.name },
        ]} />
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
function ItemDetail({ selected, path, descriptor, history, sample, sampleLoading, tab, setTab, onSaveDescription, onPromote, onGoHome, onOpenCatalog, onOpenSchema }: {
  selected: DsItem; path: SelPath; descriptor: Descriptor | null; history: Txn[];
  sample: { rows: any[]; source: string; schema: SchemaCol[] } | null; sampleLoading: boolean;
  tab: Tab; setTab: (t: Tab) => void;
  onSaveDescription: (itemId: string, description: string | null) => Promise<void>;
  onPromote: (itemId: string, to: DatasetTier) => Promise<void>;
  onGoHome: () => void;
  onOpenCatalog: (catalogName: string) => void;
  onOpenSchema: (catalogName: string, schemaName: string) => void;
}) {
  const { organization: activeOrg } = useOrganization();
  const orgLabel = activeOrg?.name || 'Personal';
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
      warehouseCrumb: path ? [orgLabel, path.catalog, path.schema, tableName] : undefined,
    },
  });
  const [actionsOpen, setActionsOpen] = useState(false);
  const [actionsPos, setActionsPos] = useState<{ top: number; left: number; caretX: number }>({ top: 0, left: 0, caretX: 0 });

  // ── "Actions" — MISMAS entradas que el Actions de la vista Preview
  // (DataAssetView ▸ handleActionMenu), 1:1, gateadas por el mismo assetKind.
  // Reemplaza los botones sueltos Preview/Promote — Preview y Promote pasan
  // a vivir aquí como entradas más, junto al resto.
  const assetKind = warehouseKindToAssetKind(whKind);
  const actionItems: PipelineContextMenuItem[] = [
    { id: 'preview', label: 'Preview', iconName: 'eye-open' },
    { id: 'sql-console', label: 'SQL Console', iconName: 'console' },
    { id: 'analyze-jupyter', label: 'Analyze in Jupyter', iconName: 'chart' },
    { id: 'download-csv', label: 'Download as CSV', iconName: 'download' },
    // Promover un dataset estructurado a un object type — solo datasets; un
    // volume/unstructured no tiene schema que modelar.
    ...(assetKind === 'dataset' ? [{ id: 'create-object-type', label: 'Create object type', iconName: 'new-object' }] : []),
    { id: 'new-pipeline', label: 'Create new pipeline', iconName: 'flow-branch' },
    // Ver en el canvas de lineage — kinds tabulares únicamente (un volume no
    // tiene artefacto schema-shaped con el que sembrar el nodo).
    ...(assetKind === 'dataset' || assetKind === 'unstructured_dataset'
      ? [{ id: 'see-in-lineage', label: 'See in lineage', iconName: 'data-lineage' }]
      : []),
  ];
  const handleAction = async (id: string) => {
    setActionsOpen(false);
    switch (id) {
      case 'preview':
        openPreview();
        break;
      case 'sql-console':
        navigateTo({ id: 'sql-editor', type: 'sql-editor', label: 'SQL Editor' });
        break;
      case 'analyze-jupyter': {
        const target = await createAnalysisNotebook(selected.id, tableName);
        if (target) navigateTo({ type: 'jupyter', label: target.label, deepState: { notebookId: target.notebookId, defaultTabPath: target.defaultTabPath } });
        break;
      }
      case 'download-csv':
        void downloadDatasetCsv(selected.id, tableName);
        break;
      case 'create-object-type':
        navigateTo({
          type: 'model', label: 'Ontology Manager',
          deepState: {
            createObjectTypeSource: {
              sourceId: selected.id, sourceName: tableName, sourceIcon: whKind === 'volume' ? 'box' : 'th',
              sourceService: selected.service || 'dataset', datasetId: selected.id, datasetName: tableName,
            },
          },
        });
        break;
      case 'new-pipeline': {
        const seedDatasetNode = whKind === 'unstructured'
          ? { id: selected.file_id ?? selected.id, type: 'media_set', position: { x: 120, y: 120 }, data: { name: tableName, kind: 'unstructured', imported: true, producedDatasetId: selected.id, schema: schema.map((c) => ({ name: c.name, type: c.type, nullable: c.nullable ?? true })), createdAt: selected.created_at } }
          : { id: selected.file_id ?? selected.id, type: 'dataset', position: { x: 120, y: 120 }, data: { schema: path?.schema, table: path ? tableName : tableName, columnCount: schema.length || selected.column_count || undefined, datasetId: selected.id } };
        navigateTo({ type: 'pipelines', label: 'Pipeline', deepState: { create: 'pipeline', seedDatasetNode } });
        break;
      }
      case 'see-in-lineage': {
        const display = path ? `"${path.schema}"."${tableName}"` : tableName;
        navigateTo({
          type: 'graph', label: 'Lineage',
          deepState: {
            graphData: {
              name: `Explore: ${display}`,
              nodes: [{
                id: `node-${selected.id}-${Date.now()}`,
                objectId: selected.id, objectTypeId: '', objectTypeName: display,
                color: whKind === 'unstructured' ? UNSTRUCTURED_COLOR : DATASET_COLOR,
                icon: whKind === 'unstructured' ? 'th' : 'th',
                label: display,
                properties: { datasetId: selected.id, table: tableName, schema: path?.schema, columnCount: schema.length || selected.column_count },
                x: 0, y: 0, isLineageMode: true,
              }],
              edges: [], viewport: { x: 0, y: 0, zoom: 1 },
            },
          },
        });
        break;
      }
    }
  };

  return (
    <div style={S.detail}>
      {/* Header + tabs */}
      <div style={S.detailHead}>
        <Breadcrumb items={[
          { label: 'Warehouse Explorer', onClick: onGoHome },
          ...(path ? [
            { label: path.catalog, onClick: () => onOpenCatalog(path.catalog) },
            { label: path.schema, onClick: () => onOpenSchema(path.catalog, path.schema) },
          ] : []),
          { label: selected.display_name || selected.name },
        ]} />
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
            <button
              type="button" className="ds-share-btn" style={S.shareBtn}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setActionsPos({ top: r.bottom + 4, left: Math.max(8, r.right - 214), caretX: r.left + r.width / 2 }); setActionsOpen((v) => !v); }}
            >
              <Bp name="take-action" size={14} color="var(--ws-text-secondary, #c9d1d9)" />
              <span>Actions</span>
              <Bp name="chevron-down" size={12} color="var(--ws-text-secondary, #c9d1d9)" />
            </button>
          </div>
        </div>

        {/* Actions dropdown — mismas entradas 1:1 que el Actions de la vista
            Preview (DataAssetView), mismo patrón que el "New" del Home/topbar
            (S.menu, position:fixed, sin portal). */}
        {actionsOpen && (
          <>
            <div style={S.menuBackdrop} onClick={() => setActionsOpen(false)} />
            <div style={{ ...S.menuCaret, top: actionsPos.top - 7, left: Math.max(10, Math.min(actionsPos.caretX - actionsPos.left - 7, 214 - 10)) }} />
            <div style={{ ...S.menu, top: actionsPos.top, left: actionsPos.left }}>
              {actionItems.map((it) => (
                <button key={it.id} className="ds-menu-item" style={S.menuItem} onClick={() => handleAction(it.id)}>
                  <Bp name={it.iconName!} size={14} color="var(--ws-text-secondary,#c9d1d9)" />
                  <span style={{ flex: 1 }}>{it.label}</span>
                </button>
              ))}
            </div>
          </>
        )}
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
        <thead><tr><th style={S.th}>Column</th><th style={S.th}>Type</th><th style={S.th}>Tags</th><th style={S.th}>Key</th><th style={S.th}>Nullable</th></tr></thead>
        <tbody>
          {schema.map((c) => (
            <tr key={c.name} className="ds-tr">
              <td style={{ ...S.td, fontWeight: 500 }}>{c.name}</td>
              <td style={{ ...S.td, color: 'var(--ws-text-secondary,#c9d1d9)' }}>
                {(() => {
                  // El tooltip cuelga SOLO del icono (no del texto) — así su
                  // flechita queda centrada con el icono, no con todo el ancho
                  // de "icono + nombre" (que es lo que hace TypeBadge por defecto).
                  const canonical = normalizeDbType(c.type || 'string');
                  const meta = getTypeMeta(canonical);
                  return (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <DarkTooltip label={getTypeLabel(canonical)}>{renderDataTypeIcon(canonical, 13, meta.color)}</DarkTooltip>
                      <span>{c.type || 'string'}</span>
                    </span>
                  );
                })()}
              </td>
              <td style={{ ...S.td, color: 'var(--ws-text-tertiary,#8b949e)' }}>—</td>
              <td style={S.td}>{c.isPrimaryKey && <DarkTooltip label="Primary key"><Bp name="key" size={13} color={PK_GOLD} /></DarkTooltip>}</td>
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
  tree: { flex: 1, overflowY: 'auto', padding: '4px 0 12px' },
  // Estilo "rename-in-place" de VS Code/Explorer: caja recta (sin radius),
  // borde azul de foco de 1px, fondo casi idéntico al de la fila (no una
  // caja oscura aparte) — se lee como "este texto se volvió editable", no
  // como un input nuevo insertado en la fila.
  inlineInput: { flex: 1, background: 'var(--ws-bg, rgba(0,0,0,0.35))', border: `1px solid ${VIEW_COLOR}`, borderRadius: 0, color: 'inherit', fontSize: 12.5, padding: '1px 4px', outline: 'none', margin: '0 8px 0 2px' },
  // Botón "New" de la app top bar — mismo tratamiento ghost/bordered que
  // .mmTopBarNewBtn del Model Manager (Ontology Manager), reemplaza los "+"
  // que antes vivían hardcodeados dentro del árbol.
  topBarNewBtn: { display: 'flex', alignItems: 'center', gap: 5, height: 30, padding: '0 12px', border: '1px solid var(--ws-border, rgba(255,255,255,0.12))', borderRadius: 4, background: 'var(--ws-bg, rgba(0,0,0,0.2))', fontSize: 12, fontWeight: 500, color: 'var(--ws-text, #f5f5f7)', cursor: 'pointer' },
  section: { display: 'flex', alignItems: 'center', gap: 4, width: '100%', height: TREE_ROW_H, background: 'transparent', border: 'none', color: 'var(--ws-text, #f5f5f7)', fontSize: 12, fontWeight: 700, padding: '0 8px', cursor: 'pointer', textAlign: 'left', letterSpacing: '-0.01em' },
  node: { display: 'flex', alignItems: 'center', gap: 4, width: '100%', height: TREE_ROW_H, background: 'transparent', border: 'none', color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12.5, padding: '0 8px', cursor: 'pointer', textAlign: 'left' },
  leaf: { display: 'flex', alignItems: 'center', gap: 4, width: '100%', height: TREE_ROW_H, background: 'transparent', border: 'none', color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12.5, padding: '0 8px', cursor: 'pointer', textAlign: 'left' },
  nodeLabel: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1, marginLeft: 2 },
  count: { fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)', fontWeight: 600 },
  stateDot: { width: 7, height: 7, borderRadius: '50%', flexShrink: 0 },
  emptyHint: { fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', padding: '10px 14px' },
  emptyRow: { display: 'flex', alignItems: 'center', height: TREE_ROW_H, width: '100%', padding: '0 8px' },
  emptyHintInline: { fontSize: 11.5, fontStyle: 'italic', color: 'var(--ws-text-tertiary, #8b949e)', marginLeft: 2 },
  // Hover preview card — misma superficie/hairline/radius que el menú
  // contextual (pipelineNodeContextMenu.module.css .menu), sin interacción
  // (pointerEvents:'none' en el wrapper — es solo lectura, no roba el hover
  // de la fila que la disparó).
  hoverCard: { background: 'var(--ws-bg, #0d1120)', border: '1px solid var(--border-color-light, rgba(255,255,255,0.08))', borderRadius: 2, boxShadow: '0 4px 8px rgba(0,0,0,0.16), 0 12px 24px rgba(0,0,0,0.24)', padding: '12px 12px 8px', backdropFilter: 'blur(12px)' },
  hoverHeader: { display: 'flex', alignItems: 'flex-start', gap: 9 },
  hoverHeaderActions: { display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 },
  hoverIconBtn: { background: 'transparent', border: 'none', cursor: 'pointer', padding: 5, display: 'flex', alignItems: 'center', borderRadius: 2 },
  hoverIconBlock: { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, borderRadius: 2, flexShrink: 0 },
  hoverTitle: { fontSize: 13, fontWeight: 700, color: 'var(--ws-text, #f5f5f7)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  hoverSubtitle: { fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 2 },
  hoverDivider: { height: 1, background: 'var(--border-color-light, rgba(255,255,255,0.08))', margin: '10px 0 4px' },
  hoverRow: { display: 'flex', alignItems: 'center', gap: 7, padding: '8px 0' },
  hoverRowLabel: { fontSize: 12, color: 'var(--ws-text-secondary, #c9d1d9)', flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  hoverRowMeta: { fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)', flexShrink: 0 },
  hoverMore: { fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)', fontStyle: 'italic', padding: '8px 0' },
  hoverEmpty: { fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)', fontStyle: 'italic', padding: '10px 0 4px' },
  hoverStats: { marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--border-color-light, rgba(255,255,255,0.08))' },
  hoverStatRow: { display: 'flex', justifyContent: 'space-between', padding: '6px 0' },
  hoverStatK: { fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' },
  hoverStatV: { fontSize: 11.5, color: 'var(--ws-text-secondary, #c9d1d9)', fontWeight: 500 },
  main: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: 'var(--ws-canvas, #0d1120)' },
  // ── Home del Warehouse (VS Code/Microsoft Start-page style) ──
  home: { flex: 1, overflow: 'auto', padding: '48px 40px', maxWidth: 1120, margin: '0 auto', width: '100%' },
  homeHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', textAlign: 'left', marginTop: 10 },
  // Wrapper con position:relative — ancla el dropdown (position:absolute)
  // justo debajo, sin portal: vive dentro del Home, así que un click fuera
  // de este bloque (o Escape) lo cierra sin pelearse con el z-index de otros
  // overlays (context menu / hover preview) que sí son portales a <body>.
  homeSearchBox: { position: 'relative', margin: '24px 0 0' },
  homeSearchWrap: { display: 'flex', alignItems: 'center', gap: 8, background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.08))', borderRadius: 2, padding: '9px 12px' },
  homeSearchInput: { flex: 1, background: 'transparent', border: 'none', outline: 'none', color: 'inherit', fontSize: 13 },
  // Dropdown estilo Chrome-omnibox/Microsoft: card flotante, misma superficie
  // que el context menu (blur + sombra en capas), resultados con icono real
  // por kind + etiqueta de tipo + ruta — no un filtro ciego del árbol.
  homeSearchDropdown: { position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, zIndex: 50, background: 'var(--ws-bg, #0d1120)', border: '1px solid var(--border-color-light, rgba(255,255,255,0.08))', borderRadius: 2, boxShadow: '0 4px 8px rgba(0,0,0,0.16), 0 12px 24px rgba(0,0,0,0.24)', backdropFilter: 'blur(12px)', maxHeight: 360, overflowY: 'auto', padding: 4 },
  homeSearchRow: { display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '8px 10px', background: 'transparent', border: 'none', borderRadius: 2, color: 'var(--ws-text, #f5f5f7)', fontSize: 12.5, cursor: 'pointer', textAlign: 'left' },
  homeSearchKind: { fontSize: 10, color: 'var(--ws-text-tertiary, #8b949e)', border: '1px solid var(--ws-border, rgba(255,255,255,0.1))', borderRadius: 4, padding: '1px 6px', flexShrink: 0, whiteSpace: 'nowrap' },
  homeTaskbar: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 18 },
  homeTaskBtn: { display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', border: '1px solid var(--ws-border, rgba(255,255,255,0.1))', borderRadius: 2, background: 'transparent', color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12, fontWeight: 500, cursor: 'pointer' },
  homeGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, marginTop: 36 },
  homeCol: { minWidth: 0 },
  homeColTitle: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 },
  homeCard: { border: LINE, borderRadius: 2, overflow: 'hidden' },
  homeCardRow: { display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '8px 12px', background: 'transparent', border: 'none', borderBottom: LINE, color: 'var(--ws-text, #f5f5f7)', fontSize: 12.5, cursor: 'pointer', textAlign: 'left' },
  homeCardLabel: { flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  homeCardMeta: { fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', flexShrink: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 160 },
  homeEmpty: { fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)', fontStyle: 'italic', padding: '12px 14px', lineHeight: 1.5 },
  detail: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  detailHead: { padding: '16px 24px 0', background: 'var(--ws-chrome, #252d38)', borderBottom: LINE, flexShrink: 0 },
  // Un poco más grande que el resto de metadata (13 vs ~11.5) — es
  // navegación, no un dato secundario; jerarquía: root apagado → hoja actual
  // en texto pleno. Segmentos clicables (ds-crumb) suben a azul + underline
  // en hover (DS_CSS), calcando el patrón de la vista del dataset.
  breadcrumb: { display: 'flex', alignItems: 'center', fontSize: 13, color: 'var(--ws-text-tertiary, #8b949e)' },
  breadcrumbSep: { margin: '0 6px', color: 'var(--ws-text-tertiary, #8b949e)', opacity: 0.6 },
  breadcrumbBtn: { background: 'transparent', border: 'none', padding: 0, margin: 0, font: 'inherit', color: 'inherit', cursor: 'pointer' },
  breadcrumbCurrent: { color: 'var(--ws-text, #f5f5f7)', fontWeight: 500 },
  titleRow: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 },
  title: { fontSize: 20, fontWeight: 700, margin: 0, letterSpacing: '-0.02em' },
  contractPill: { display: 'inline-flex', alignItems: 'center', fontSize: 10.5, fontWeight: 600, color: '#3fb950', border: '1px solid #3fb95055', borderRadius: 6, padding: '2px 7px' },
  tabs: { display: 'flex', gap: 2, marginTop: 14 },
  tab: { background: 'transparent', border: 'none', borderBottom: '2px solid transparent', color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 12.5, fontWeight: 500, padding: '7px 11px', cursor: 'pointer' },
  tabActive: { color: 'var(--ws-text, #f5f5f7)', borderBottom: `2px solid ${ACCENT}` },
  primaryBtn: { background: ACCENT, color: '#fff', border: 'none', borderRadius: 7, fontSize: 12, fontWeight: 600, padding: '7px 14px', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 },
  // More actions — kebab (tres puntitos verticales), mismo tratamiento ghost
  // que los iconBtn del árbol (fondo transparente, hairline hover vía ds-icon-btn).
  moreBtn: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 30, height: 30, background: 'transparent', border: 'none', borderRadius: 6, cursor: 'pointer', flexShrink: 0 },
  // Share — misma forma "fantasma" que .btnShare del top bar del artefacto de
  // pipeline (Pipeline Builder / PipelineCanvas.tsx): sin borde/fondo, icono
  // people + label, texto secundario que se aclara en hover.
  shareBtn: { display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: 'none', padding: '0 4px', height: 30, cursor: 'pointer', fontSize: 13, fontWeight: 500, color: 'var(--ws-text-secondary, #c9d1d9)', fontFamily: 'inherit', transition: 'color 0.12s' },
  // Create schema — misma forma/color que el CTA "New source" de Data Gateway
  // (.newSourceBtn en integrations.module.css): verde sólido, radius 3, denso.
  createSchemaBtn: { display: 'inline-flex', alignItems: 'center', gap: 5, height: 30, padding: '0 14px', borderRadius: 3, border: 'none', background: '#238551', color: '#fff', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap', transition: 'background 0.15s ease', flexShrink: 0 },
  pillRow: { display: 'flex', gap: 6, marginTop: 16, flexWrap: 'wrap' },
  pill: { display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.08))', borderRadius: 7, color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12, fontWeight: 500, padding: '5px 10px', cursor: 'pointer' },
  pillActive: { background: `${ACCENT}22`, borderColor: `${ACCENT}66`, color: 'var(--ws-text, #f5f5f7)' },
  pillCount: { fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)', fontWeight: 700 },
  searchWrap2: { display: 'flex', alignItems: 'center', gap: 7, background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.06))', borderRadius: 8, padding: '6px 9px', margin: '12px 0 0', maxWidth: 340 },
  detailBody: { flex: 1, minHeight: 0, display: 'flex' },
  content: { flex: 1, minWidth: 0, overflow: 'auto', padding: '18px 24px' },
  sectionLabel: { fontSize: 12, fontWeight: 700, color: 'var(--ws-text, #f5f5f7)', letterSpacing: '-0.01em' },
  desc: { fontSize: 13, lineHeight: 1.6, color: 'var(--ws-text-secondary, #c9d1d9)', margin: '8px 0 0', maxWidth: 720, cursor: 'text', borderRadius: 6, padding: '2px 6px', marginLeft: -6 },
  // Mismo tratamiento "rename-in-place" de VS Code que S.inlineInput (recto,
  // borde azul de foco, sin caja oscura de más) — la descripción se edita
  // con el mismo lenguaje visual que renombrar catalog/schema.
  descInput: { fontSize: 13, lineHeight: 1.6, color: 'var(--ws-text, #f5f5f7)', fontFamily: 'inherit', margin: '8px 0 0', width: '100%', maxWidth: 720, background: 'var(--ws-bg, rgba(0,0,0,0.35))', border: `1px solid ${VIEW_COLOR}`, borderRadius: 0, padding: '6px 8px', outline: 'none', resize: 'vertical' },
  code: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5, background: 'var(--ws-bg, rgba(0,0,0,0.2))', padding: '1px 5px', borderRadius: 4 },
  sqlBox: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12.5, color: 'var(--ws-text, #f5f5f7)', background: 'var(--ws-bg, rgba(0,0,0,0.25))', border: '1px solid var(--ws-border, rgba(255,255,255,0.08))', borderRadius: 8, padding: '10px 12px', marginBottom: 12, overflowX: 'auto', whiteSpace: 'nowrap' },
  sqlKw: { color: ACCENT, fontWeight: 700 },
  // Compartida por CatalogDetail (tabla de schemas) y SchemaTable (columnas
  // del dataset, junto al botón Preview) — mismo componente visual en las
  // 3 vistas de detalle del namespacing. Bordes casi cuadrados.
  tableWrap: { marginTop: 10, border: LINE, borderRadius: 2, overflow: 'auto', maxHeight: '100%' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 },
  th: { textAlign: 'left', padding: '9px 12px', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', borderBottom: LINE, background: 'var(--ws-chrome, #252d38)', position: 'sticky', top: 0, whiteSpace: 'nowrap' },
  td: { padding: '8px 12px', borderBottom: LINE, whiteSpace: 'nowrap' },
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
  // Calcado de pipelineNodeContextMenu.module.css .menu/.item — el mismo
  // right-click menu del Pipeline Builder, para que "New" y "Actions" (ambos
  // comparten este mismo estilo) dejen de leerse como un dropdown aparte.
  menu: { position: 'fixed', minWidth: 214, background: 'var(--ws-bg, #0d1120)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 6, boxShadow: '0 0 0 1px rgba(255,255,255,0.03), 0 4px 8px rgba(0,0,0,0.3), 0 12px 24px rgba(0,0,0,0.4)', backdropFilter: 'blur(12px)', padding: 5, zIndex: 1000 },
  menuBackdrop: { position: 'fixed', inset: 0, zIndex: 999 },
  menuItem: { display: 'flex', alignItems: 'center', gap: 9, width: '100%', background: 'transparent', border: 'none', color: 'var(--ws-text, #f5f5f7)', fontSize: 13, fontWeight: 500, padding: '6px 11px', cursor: 'pointer', textAlign: 'left', borderRadius: 4, whiteSpace: 'nowrap', transition: 'all 0.15s ease' },
  menuDivider: { height: 1, background: 'var(--border-color-light, rgba(255,255,255,0.08))', margin: '5px 4px' },
  // Pico — mismo mecanismo que el caret del RecentsFlyout/HoverPreviewCard,
  // pero apuntando HACIA ARRIBA (el trigger está encima del menú, no al
  // lado): cuadrado rotado 45° con solo top+left border visibles.
  menuCaret: { position: 'absolute', width: 14, height: 14, background: 'var(--ws-bg, #0d1120)', borderTop: '1px solid var(--border-color-light, rgba(255,255,255,0.08))', borderLeft: '1px solid var(--border-color-light, rgba(255,255,255,0.08))', transform: 'rotate(45deg)', zIndex: 1001 },
  soonTag: { fontSize: 8.5, fontWeight: 700, letterSpacing: '0.03em', textTransform: 'uppercase', color: 'var(--ws-text-tertiary, #8b949e)', border: '1px solid var(--ws-border, rgba(255,255,255,0.12))', borderRadius: 4, padding: '1px 4px' },
};

const DS_CSS = `
.ds-node:hover { background: rgba(255,255,255,0.06) !important; }
.ds-desc-edit:hover { background: rgba(255,255,255,0.06) !important; }
.ds-icon-btn:hover { background: rgba(255,255,255,0.08) !important; }
.ds-topbar-new-btn:hover { background: rgba(255,255,255,0.08) !important; }
.ds-home-task:hover { background: rgba(255,255,255,0.06) !important; border-color: var(--ws-text-tertiary, rgba(255,255,255,0.2)) !important; }
.ds-home-row:hover { background: rgba(255,255,255,0.05) !important; }
.ds-crumb:hover { color: ${VIEW_COLOR} !important; text-decoration: underline; }
.ds-menu-item:hover { background: rgba(255,255,255,0.08) !important; }
.ds-tab:hover { color: var(--ws-text, #f5f5f7) !important; }
/* Zebra — mismo token que el grid de Preview (DataAssetView.tsx): filas
   pares con --ws-canvas-stripe, impares con el --ws-canvas base. Un solo
   selector cubre las 3 tablas compartidas (SchemaTable / CatalogDetail /
   SchemaDetail, todas className="ds-tr"). El hover gana por especificidad
   de orden (declarado después). */
.ds-tr td { background: var(--ws-canvas, #0d1120); }
.ds-tr:nth-child(even) td { background: var(--ws-canvas-stripe, #12182a); }
.ds-tr:hover td { background: rgba(255,255,255,0.03); }
.ds-share-btn:hover { color: var(--ws-text, #f5f5f7) !important; }
.ds-create-schema-btn:hover { background: #1c6e42 !important; }
.dark .ds-create-schema-btn { background: #2b9a5e; }
.dark .ds-create-schema-btn:hover { background: #238551 !important; }
`;
