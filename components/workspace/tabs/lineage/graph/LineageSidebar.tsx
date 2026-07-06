// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/lineage/graph/LineageSidebar.tsx
//
// Right-side panel listing lineage-capable item categories.
// Opened from the Data Lineage button in GraphToolbar.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import styles from './graph.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import LineageIcon from '@/components/workspace/shared/LineageIcon';
import { resolveColor } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { FileTypeIcon } from '@/components/workspace/tabs/projects/FileTypeIcon';
import { SERVICE_ICON_MAP } from '@/lib/nodes/service-utils';
import { useWorkspace, RecentItemIcon, RECENT_COLORS, type RecentItem } from '@/components/workspace/WorkspaceShell';

// ─────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────

interface LineageCategory {
  id: string;
  label: string;
  icon: string;
}

interface DatasetRecord {
  id: string;
  name: string;
  display_name: string | null;
  service: string;
  row_count: number | null;
  column_count: number | null;
  created_at: string | null;
  credential_id: string | null;
}

// ── Warehouse catalog tree (mirror of GET /api/dataspace/catalog) — the
// Datasets category is sourced from the Warehouse (catalog → schema → leaf),
// not the flat /api/datasets list. A leaf's `id` IS datasets.id (facade key). ──
interface WhLeaf {
  id: string; name: string; display_name?: string | null; service?: string;
  row_count?: number | null; column_count?: number | null;
}
interface WhSchema { id: string; name: string; datasets?: WhLeaf[]; volumes?: WhLeaf[]; unstructuredDatasets?: WhLeaf[] }
interface WhCatalog { id: string; name: string; schemas: WhSchema[] }
interface WhFlatLeaf { leaf: WhLeaf; kind: 'table' | 'volume' | 'unstructured' }

interface ObjectTypeRecord {
  id: string;
  name: string;
  icon: string;
  color: string;
  objectCount: number;
}

interface CredentialRecord {
  id: string;
  service_type: string;
  credential_type: string;
  created_at: string;
}

interface ProjectRecord {
  id: string;
  name: string;
  created_at: string;
}

interface ActionTypeRecord {
  id: string;
  name: string;
  kind: string;
  operation: string;
  contract: string | null;
  status: string | null;
  icon: string | null;
  color: string | null;
  target_object_type?: { id: string; name: string; color: string | null; icon: string | null } | null;
  target_link_type?: { id: string; name: string } | null;
}

interface ProjectFileRecord {
  id: string;
  project_id: string;
  parent_id: string | null;
  name: string;
  type: string;
  source_id: string;
  created_at: string;
  metadata?: Record<string, any>;
}

// ─────────────────────────────────────────────────────────────────
// CONSTANTS
// ─────────────────────────────────────────────────────────────────

const CATEGORIES: LineageCategory[] = [
  { id: 'object_types', label: 'Object Types',    icon: 'cube' },
  { id: 'action_types', label: 'Action Types',    icon: 'take-action' },
  { id: 'data_sources', label: 'Data Sources',    icon: 'data-cloud' },
  { id: 'warehouse',    label: 'Warehouse',       icon: 'cloud-server' },
  { id: 'datasets',     label: 'Datasets',        icon: 'th' },
  { id: 'projects',     label: 'All projects',    icon: 'projects' },
  { id: 'recent_files', label: 'Recent files',    icon: 'history' },
  { id: 'favorites',    label: 'Favorites',       icon: 'star' },
  { id: 'shared',       label: 'Shared with you', icon: 'people' },
];

const DS_COLOR = '#2D8659';
const AT_COLOR = '#5c7080';

/** File types that have a meaningful data lineage and can be pushed to canvas */
const PUSHABLE_FILE_TYPES = new Set([
  'dataset', 'object_type', 'object', 'link_type',
  'training_run', 'trained_model', 'graph',
  // Camino Z: source files collapse to credential nodes on canvas; sync files
  // become first-class sync artifacts that sit between credential and dataset.
  'source', 'sync',
  // Project & Files data artifacts that also belong in the lineage DAG.
  'media_set', 'unstructured_dataset', 'table_export',
]);
const SRC_COLOR = '#8b949e';

const SOURCE_LABELS: Record<string, string> = {
  postgres: 'PostgreSQL', mysql: 'MySQL', oracle: 'Oracle DB',
  sqlserver: 'SQL Server', supabase: 'Supabase', dynamodb: 'DynamoDB',
  shopify: 'Shopify', hubspot: 'HubSpot', excel: 'Excel',
  azure: 'Azure Cosmos DB', outlook: 'Outlook', calendar: 'Calendar',
  slack: 'Slack', discord: 'Discord', jira: 'Jira',
  gmail: 'Gmail', stripe: 'Stripe', notion: 'Notion',
};

function getSourceLabel(serviceType: string): string {
  return SOURCE_LABELS[serviceType] || serviceType.charAt(0).toUpperCase() + serviceType.slice(1);
}

const FILE_TYPE_ICONS: Record<string, { bp: string; color: string }> = {
  folder: { bp: 'folder-open', color: '#E8A838' },
  dataset: { bp: 'th', color: '#2D8659' },
  page: { bp: 'page-layout', color: '#2d72d2' },
  file: { bp: 'document', color: '#78909C' },
  link: { bp: 'link', color: '#6366f1' },
  object_type: { bp: 'cube', color: '#E07B39' },
  object: { bp: 'symbol-circle', color: '#06B6D4' },
  graph: { bp: 'data-lineage', color: '#CF3F38' },
  workflow: { bp: 'flow-branch', color: '#F59E0B' },
  dashboard: { bp: 'timeline-area-chart', color: '#7c3aed' },
  notebook: { bp: 'manual', color: '#845EF7' },
  link_type: { bp: 'link', color: '#2d72d2' },
  training_run: { bp: 'learning', color: '#8B5CF6' },
  trained_model: { bp: 'model', color: '#8B5CF6' },
  // Camino Z: source/sync paleta — synced with components/workspace/tabs/projects
  source: { bp: 'database', color: '#8b949e' },
  sync: { bp: 'data-sync', color: '#E07B39' },
  // Data artifacts — icon/color mirror the canonical FileTypeIcon map.
  media_set: { bp: 'media', color: '#2d72d2' },
  unstructured_dataset: { bp: 'th', color: '#8A9BA8' },
  table_export: { bp: 'cloud-upload', color: '#8b949e' },
};

/** Resolve provider/model name to a local SVG icon path. */
function resolveModelIcon(provider?: string, baseModel?: string): string | null {
  const p = (provider || '').toLowerCase();
  const m = (baseModel || '').toLowerCase();
  // Check model name first (more specific)
  if (m.includes('llama') || m.includes('meta-llama')) return '/icons/llama.svg';
  if (m.includes('mistral')) return '/icons/mistral.svg';
  if (m.includes('deepseek')) return '/icons/deepseek.svg';
  if (m.includes('qwen')) return '/icons/qwen.svg';
  if (m.includes('gemma')) return '/icons/gemma.svg';
  if (m.includes('gemini')) return '/icons/gemini.svg';
  if (m.includes('gpt') || m.includes('openai')) return '/icons/openaidark.svg';
  // Fall back to provider
  if (p === 'openai') return '/icons/openaidark.svg';
  if (p === 'google') return '/icons/gemini.svg';
  if (p === 'meta') return '/icons/llama.svg';
  if (p === 'mistral') return '/icons/mistral.svg';
  if (p === 'deepseek') return '/icons/deepseek.svg';
  if (p === 'together') return null; // generic — Together hosts many models, icon comes from base_model
  return null;
}

function FileIcon({ type, size = 16 }: { type: string; size?: number }) {
  if (type === 'graph') return <LineageIcon size={size} />;
  const cfg = FILE_TYPE_ICONS[type] || { bp: 'document', color: '#78909C' };
  return <>{renderIconByName(cfg.bp, size, cfg.color)}</>;
}

function SourceIcon({ serviceType, size = 16 }: { serviceType: string; size?: number }) {
  const src = SERVICE_ICON_MAP[serviceType];
  if (src) {
    return <img src={src} alt="" width={size} height={size} style={{ objectFit: 'contain', borderRadius: 2 }} />;
  }
  return <>{renderIconByName('data-cloud', size, SRC_COLOR)}</>;
}

/** Warehouse leaf icon by kind — table (green th) / volume (purple box) /
 *  unstructured (grey th), matching the WarehouseTab canon. */
function leafKindIcon(kind: 'table' | 'volume' | 'unstructured', size = 16): React.ReactNode {
  if (kind === 'volume') return renderIconByName('box', size, '#a371f7');
  if (kind === 'unstructured') return renderIconByName('th', size, '#8A9BA8');
  return renderIconByName('th', size, DS_COLOR);
}

// ─────────────────────────────────────────────────────────────────
// PROPS
// ─────────────────────────────────────────────────────────────────

export interface LineageItemSelection {
  // The sidebar itself emits the first four; GraphEditor also accepts rows
  // pushed in from other surfaces (Projects browser, Training tab, Graph
  // Home) that carry these extra artefact types, so the union is wider
  // than what this sidebar's own pickers emit.
  type: 'object_type' | 'dataset' | 'data_source' | 'file'
      | 'training_run' | 'trained_model' | 'graph' | 'action_type';
  id: string;
  name: string;
  icon: string;
  color: string;
  meta?: Record<string, any>;
}

// Recents are navigation history of MANY kinds, but only those that map to a
// first-class lineage artifact can be pushed to the canvas (mirrors GraphEditor's
// ARTIFACT_TYPES). The rest return null → rendered disabled / unselectable.
function recentToLineage(r: RecentItem): LineageItemSelection | null {
  const ds = r.nav?.deepState || {};
  const name = r.label;
  switch (r.iconType) {
    case 'object_type': {
      const id = ds.objectTypeId || ds.typeId;
      return id ? { type: 'object_type', id, name, icon: r.iconName || 'cube', color: r.color || '#2d72d2' } : null;
    }
    case 'dataset': {
      const id = ds.selectedDatasetId || ds.datasetId;
      // Datasets now deep-link via the DataAssetView ('media-set') shape, so
      // the file id rides in mediaSetFileId; keep the legacy `fileId` fallback.
      return id ? { type: 'dataset', id, name, icon: 'th', color: r.color || '#2D8659', meta: { file_id: ds.mediaSetFileId || ds.fileId, project_id: ds.projectId } } : null;
    }
    case 'source': {
      const id = ds.sourceId || ds.credentialId || ds.id;
      return id ? { type: 'data_source', id, name, icon: 'data-cloud', color: r.color || '#8b949e', meta: { service_type: ds.serviceType || ds.service } } : null;
    }
    case 'action_type': {
      const id = ds.actionTypeId;
      return id ? { type: 'action_type', id, name, icon: r.iconName || 'take-action', color: r.color || '#E07B39' } : null;
    }
    // Lineage / Graphs artifacts (iconType 'lineage' / 'graph') are intentionally
    // NOT addable to a canvas, so they never become selectable recents.
    default:
      return null;
  }
}

// A project_file (browsed or favourited) → a canvas `file` selection.
// handleLineageSelect resolves the concrete artifact from meta.file_type
// (source→credential, sync→sync, …). Only call for PUSHABLE_FILE_TYPES.
function fileToLineageSelection(f: { id: string; name: string; type: string; project_id?: string; source_id?: string; metadata?: any }): LineageItemSelection {
  const cfg = FILE_TYPE_ICONS[f.type] || { bp: 'document', color: '#78909C' };
  return {
    type: 'file', id: f.id, name: f.name,
    icon: f.metadata?.icon || cfg.bp, color: f.metadata?.color || cfg.color,
    meta: {
      file_type: f.type,
      project_id: f.project_id,
      source_id: f.source_id,
      provider: f.metadata?.provider,
      base_model: f.metadata?.base_model,
      model_family: f.metadata?.model_family,
      icon: f.metadata?.icon,
      color: f.metadata?.color,
      ...((f.type === 'source' || f.type === 'sync') && f.metadata?.service ? { service_type: f.metadata.service } : {}),
      ...(f.type === 'training_run' && f.metadata?.data_sources ? { data_sources: f.metadata.data_sources } : {}),
      ...(f.type === 'trained_model' && f.metadata?.training_run_id ? { training_run_id: f.metadata.training_run_id } : {}),
    },
  };
}

interface Props {
  open: boolean;
  onClose: () => void;
  userId: string;
  onSelectItem?: (item: LineageItemSelection) => void;
}

// ─────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────

export default function LineageSidebar({ open, onClose, userId, onSelectItem }: Props) {
  const { recents } = useWorkspace();
  // Deeper DB-backed recents (beyond the main 30) so Recent files can reach up
  // to 30 artifact-eligible items the main list has already dropped. null until
  // fetched; falls back to the client store (e.g. personal / no-workspace mode).
  const [recentsDeep, setRecentsDeep] = useState<RecentItem[] | null>(null);
  // Favourites = artifact-eligible pinned project_files.
  const [favorites, setFavorites] = useState<ProjectFileRecord[]>([]);
  const [loadingFav, setLoadingFav] = useState(false);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);

  // ── Dataset state ──
  // `datasets` (flat /api/datasets) is retained ONLY for the Data Sources
  // category's per-credential dataset count; the Datasets category itself now
  // renders the Warehouse catalog tree below.
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [loadingDatasets, setLoadingDatasets] = useState(false);
  const [dsSearch, setDsSearch] = useState('');

  // ── Warehouse catalog tree (feeds the Datasets category) ──
  const [catalogTree, setCatalogTree] = useState<WhCatalog[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [treeExpanded, setTreeExpanded] = useState<Set<string>>(new Set());
  const toggleTree = useCallback((id: string) => {
    setTreeExpanded(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }, []);

  // ── Object type state ──
  const [objectTypes, setObjectTypes] = useState<ObjectTypeRecord[]>([]);
  const [loadingOT, setLoadingOT] = useState(false);
  const [otSearch, setOtSearch] = useState('');

  // ── Data source (credentials) state ──
  const [credentials, setCredentials] = useState<CredentialRecord[]>([]);
  const [loadingCreds, setLoadingCreds] = useState(false);
  const [srcSearch, setSrcSearch] = useState('');

  // ── Action type state ──
  const [actionTypes, setActionTypes] = useState<ActionTypeRecord[]>([]);
  const [loadingAT, setLoadingAT] = useState(false);
  const [atSearch, setAtSearch] = useState('');

  // ── Projects & files state ──
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [projSearch, setProjSearch] = useState('');
  // Navigation: null = project list, otherwise viewing inside a project
  const [projNav, setProjNav] = useState<{ projectId: string; projectName: string; folderStack: Array<{ id: string; name: string }> } | null>(null);
  const [projFiles, setProjFiles] = useState<ProjectFileRecord[]>([]);
  const [loadingProjFiles, setLoadingProjFiles] = useState(false);

  // ── Fetch datasets ──
  const fetchDatasets = useCallback(async () => {
    if (!userId) return;
    setLoadingDatasets(true);
    try {
      const res = await fetch(`/api/datasets?limit=500`);
      if (res.ok) {
        const json = await res.json();
        setDatasets(json.datasets || []);
      }
    } catch (err) {
      console.error('[LineageSidebar] fetch datasets:', err);
    } finally {
      setLoadingDatasets(false);
    }
  }, [userId]);

  // ── Fetch the Warehouse catalog tree (Datasets category) ──
  const fetchCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    try {
      const res = await fetch('/api/dataspace/catalog', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        const tree: WhCatalog[] = Array.isArray(json?.catalogs) ? json.catalogs : [];
        setCatalogTree(tree);
        // Open the first catalog + its first schema so the tree isn't blank.
        const ex = new Set<string>();
        const c0 = tree[0];
        if (c0) { ex.add(c0.id); if (c0.schemas[0]) ex.add(c0.schemas[0].id); }
        setTreeExpanded(ex);
      }
    } catch (err) {
      console.error('[LineageSidebar] fetch catalog:', err);
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  // ── Fetch object types ──
  const fetchObjectTypes = useCallback(async () => {
    if (!userId) return;
    setLoadingOT(true);
    try {
      const res = await fetch(`/api/model?`);
      if (!res.ok) return;
      const text = await res.text();
      if (text.startsWith('<!') || text.startsWith('<html')) return;
      const data = JSON.parse(text);
      if (data.objectTypes) {
        setObjectTypes(data.objectTypes.map((ot: any) => ({
          id: ot.id,
          name: ot.name,
          icon: ot.icon || 'cube',
          color: ot.color || '#2d72d2',
          objectCount: ot.object_count ?? ot.objectCount ?? 0,
        })));
      }
    } catch (err) {
      console.error('[LineageSidebar] fetch object types:', err);
    } finally {
      setLoadingOT(false);
    }
  }, [userId]);

  // ── Fetch credentials ──
  const fetchCredentials = useCallback(async () => {
    if (!userId) return;
    setLoadingCreds(true);
    try {
      const res = await fetch('/api/credentials', { });
      if (res.ok) {
        const json = await res.json();
        setCredentials(json.data || []);
      }
    } catch (err) {
      console.error('[LineageSidebar] fetch credentials:', err);
    } finally {
      setLoadingCreds(false);
    }
  }, [userId]);

  // ── Fetch action types ──
  const fetchActionTypes = useCallback(async () => {
    if (!userId) return;
    setLoadingAT(true);
    try {
      const res = await fetch('/api/actiontypes');
      if (res.ok) {
        const json = await res.json();
        setActionTypes(json.actionTypes || []);
      }
    } catch (err) {
      console.error('[LineageSidebar] fetch action types:', err);
    } finally {
      setLoadingAT(false);
    }
  }, [userId]);

  // ── Fetch projects ──
  const fetchProjects = useCallback(async () => {
    if (!userId) return;
    setLoadingProjects(true);
    try {
      const res = await fetch(`/api/projects?userId=${encodeURIComponent(userId)}`);
      if (res.ok) {
        const json = await res.json();
        setProjects(json.projects || []);
      }
    } catch (err) {
      console.error('[LineageSidebar] fetch projects:', err);
    } finally {
      setLoadingProjects(false);
    }
  }, [userId]);

  // ── Fetch the deeper recents history for the artifact-eligible Recent files ──
  const fetchRecentsDeep = useCallback(async () => {
    try {
      const res = await fetch('/api/recents?limit=200');
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.data)) setRecentsDeep(json.data);
      }
    } catch { /* personal / no-workspace mode — fall back to the client store */ }
  }, []);

  // ── Fetch favourites (pinned project_files) — only artifact-eligible kept ──
  const fetchFavorites = useCallback(async () => {
    if (!userId) return;
    setLoadingFav(true);
    try {
      const res = await fetch(`/api/projects?userId=${encodeURIComponent(userId)}&filter=pinned`);
      if (res.ok) {
        const json = await res.json();
        setFavorites((json.files || []).filter((f: ProjectFileRecord) => PUSHABLE_FILE_TYPES.has(f.type)));
      }
    } catch (err) {
      console.error('[LineageSidebar] fetch favorites:', err);
    } finally {
      setLoadingFav(false);
    }
  }, [userId]);

  // ── Fetch files at current level ──
  const fetchProjFiles = useCallback(async (projectId: string, parentId?: string | null) => {
    if (!userId) return;
    setLoadingProjFiles(true);
    try {
      let url = `/api/projects?userId=${encodeURIComponent(userId)}&projectId=${projectId}`;
      if (parentId) url += `&parentId=${parentId}`;
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        setProjFiles((json.files || []).filter((f: any) => f.trash_status !== 'trashed'));
      }
    } catch (err) {
      console.error('[LineageSidebar] fetch project files:', err);
    } finally {
      setLoadingProjFiles(false);
    }
  }, [userId]);

  const openProject = useCallback((proj: ProjectRecord) => {
    setProjNav({ projectId: proj.id, projectName: proj.name, folderStack: [] });
    setProjSearch('');
    fetchProjFiles(proj.id);
  }, [fetchProjFiles]);

  const openFolder = useCallback((folder: ProjectFileRecord) => {
    setProjNav(prev => {
      if (!prev) return prev;
      return { ...prev, folderStack: [...prev.folderStack, { id: folder.id, name: folder.name }] };
    });
    setProjSearch('');
    fetchProjFiles(folder.project_id, folder.id);
  }, [fetchProjFiles]);

  const projBreadcrumbClick = useCallback((index: number) => {
    // index -1 = project root, 0+ = folder at that depth
    setProjNav(prev => {
      if (!prev) return prev;
      const newStack = index < 0 ? [] : prev.folderStack.slice(0, index + 1);
      const parentId = newStack.length > 0 ? newStack[newStack.length - 1].id : null;
      fetchProjFiles(prev.projectId, parentId);
      return { ...prev, folderStack: newStack };
    });
    setProjSearch('');
  }, [fetchProjFiles]);

  const projGoBack = useCallback(() => {
    setProjNav(prev => {
      if (!prev) return null;
      if (prev.folderStack.length === 0) { setProjFiles([]); return null; }
      const newStack = prev.folderStack.slice(0, -1);
      const parentId = newStack.length > 0 ? newStack[newStack.length - 1].id : null;
      fetchProjFiles(prev.projectId, parentId);
      return { ...prev, folderStack: newStack };
    });
    setProjSearch('');
  }, [fetchProjFiles]);

  useEffect(() => {
    if (activeCategory === 'datasets') {
      if (datasets.length === 0) fetchDatasets();      // flat list → Data Sources count
      if (catalogTree.length === 0) fetchCatalog();    // Warehouse tree → the render
    }
    if (activeCategory === 'object_types' && objectTypes.length === 0) fetchObjectTypes();
    if (activeCategory === 'data_sources' && credentials.length === 0) fetchCredentials();
    if (activeCategory === 'action_types' && actionTypes.length === 0) fetchActionTypes();
    if (activeCategory === 'projects' && projects.length === 0) fetchProjects();
    if (activeCategory === 'recent_files' && recentsDeep === null) fetchRecentsDeep();
    if (activeCategory === 'favorites' && favorites.length === 0) fetchFavorites();
  }, [activeCategory, datasets.length, fetchDatasets, catalogTree.length, fetchCatalog, objectTypes.length, fetchObjectTypes, credentials.length, fetchCredentials, actionTypes.length, fetchActionTypes, projects.length, fetchProjects, recentsDeep, fetchRecentsDeep, favorites.length, fetchFavorites]);

  // Reset when closed
  useEffect(() => {
    if (!open) { setActiveCategory(null); setDsSearch(''); setOtSearch(''); setSrcSearch(''); setAtSearch(''); setProjSearch(''); setRecentsDeep(null); setFavorites([]); }
  }, [open]);

  const filteredDatasets = useMemo(() => {
    if (!dsSearch) return datasets;
    const q = dsSearch.toLowerCase();
    return datasets.filter(d =>
      (d.display_name || d.name).toLowerCase().includes(q) ||
      d.service.toLowerCase().includes(q),
    );
  }, [datasets, dsSearch]);

  // Warehouse tree filtered by the dataset search: catalogs → schemas → leaves
  // (tables + volumes + unstructured), keeping only branches with matches.
  const filteredCatalog = useMemo(() => {
    const q = dsSearch.trim().toLowerCase();
    const leavesOf = (s: WhSchema): WhFlatLeaf[] => {
      const out: WhFlatLeaf[] = [];
      for (const l of s.datasets || []) out.push({ leaf: l, kind: 'table' });
      for (const l of s.volumes || []) out.push({ leaf: l, kind: 'volume' });
      for (const l of s.unstructuredDatasets || []) out.push({ leaf: l, kind: 'unstructured' });
      return q ? out.filter(fl => (fl.leaf.display_name || fl.leaf.name).toLowerCase().includes(q)) : out;
    };
    return catalogTree
      .map(c => ({ cat: c, schemas: c.schemas.map(s => ({ sch: s, leaves: leavesOf(s) })).filter(x => (q ? x.leaves.length > 0 : true)) }))
      .filter(x => (q ? x.schemas.length > 0 : true));
  }, [catalogTree, dsSearch]);

  const filteredObjectTypes = useMemo(() => {
    if (!otSearch) return objectTypes;
    const q = otSearch.toLowerCase();
    return objectTypes.filter(ot => ot.name.toLowerCase().includes(q));
  }, [objectTypes, otSearch]);

  const filteredProjects = useMemo(() => {
    if (!projSearch) return projects;
    const q = projSearch.toLowerCase();
    return projects.filter(p => p.name.toLowerCase().includes(q));
  }, [projects, projSearch]);

  const filteredActionTypes = useMemo(() => {
    if (!atSearch) return actionTypes;
    const q = atSearch.toLowerCase();
    return actionTypes.filter(at =>
      at.name.toLowerCase().includes(q) ||
      at.kind.toLowerCase().includes(q) ||
      at.operation.toLowerCase().includes(q) ||
      (at.target_object_type?.name?.toLowerCase().includes(q) ?? false),
    );
  }, [actionTypes, atSearch]);

  const filteredCredentials = useMemo(() => {
    if (!srcSearch) return credentials;
    const q = srcSearch.toLowerCase();
    return credentials.filter(c =>
      getSourceLabel(c.service_type).toLowerCase().includes(q) || c.service_type.toLowerCase().includes(q),
    );
  }, [credentials, srcSearch]);

  // ── Expand/collapse animation (mirrors the Object Explorer home pane) ──
  // Keep the sidebar mounted through the exit so the collapse animates too:
  // `render` controls mount; `shown` drives the width/opacity transition.
  const [render, setRender] = useState(open);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (open) {
      setRender(true);
      // Double rAF: paint the collapsed (width 0) state once before opening,
      // otherwise the entry transition is skipped.
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setShown(true)); });
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }
    setShown(false);
    const tm = setTimeout(() => setRender(false), 300);
    return () => clearTimeout(tm);
  }, [open]);

  if (!render) return null;

  // Same easing + timing as the Object Explorer pane (tokens.EASE).
  const ANIM_EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';
  const animStyle: React.CSSProperties = {
    width: shown ? 380 : 0,
    opacity: shown ? 1 : 0,
    transition: `width 0.3s ${ANIM_EASE}, opacity 0.24s ${ANIM_EASE}`,
    overflow: 'hidden',
  };

  // ── Back to categories ──
  const handleBack = () => { setActiveCategory(null); setDsSearch(''); setOtSearch(''); setSrcSearch(''); setAtSearch(''); setProjSearch(''); setProjNav(null); setProjFiles([]); };

  // ── Category click ──
  const handleCategoryClick = (id: string) => { setActiveCategory(id); };

  // ═══ PROJECTS & FILES VIEW ═══
  if (activeCategory === 'projects') {
    const PROJ_COLOR = '#E8A838';

    // ── Inside a project: show files at current level ──
    if (projNav) {
      const folders = projFiles.filter(f => f.type === 'folder');
      const items = projFiles.filter(f => f.type !== 'folder');
      const searchQ = projSearch.toLowerCase();
      const filteredFolders = projSearch ? folders.filter(f => f.name.toLowerCase().includes(searchQ)) : folders;
      const filteredItems = projSearch ? items.filter(f => f.name.toLowerCase().includes(searchQ)) : items;

      return (
        <div className={styles.lineageSidebar} style={animStyle}>
          <div className={styles.lineageSidebarHeader}>
            <div className={styles.lineageSidebarTitle}>
              <button className={styles.lineageSidebarBack} onClick={projGoBack}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
              </button>
              {renderIconByName('projects', 16, PROJ_COLOR)}
              <span>All projects</span>
            </div>
            <button className={styles.lineageSidebarClose} onClick={onClose}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </button>
          </div>

          {/* Breadcrumb */}
          <div className={styles.lineageBreadcrumb}>
            <span className={styles.lineageBreadcrumbLink} onClick={() => { setProjNav(null); setProjFiles([]); setProjSearch(''); }}>Projects</span>
            <span className={styles.lineageBreadcrumbSep}>›</span>
            {projNav.folderStack.length === 0 ? (
              <span className={styles.lineageBreadcrumbCurrent}>{projNav.projectName}</span>
            ) : (
              <>
                <span className={styles.lineageBreadcrumbLink} onClick={() => projBreadcrumbClick(-1)}>{projNav.projectName}</span>
                {projNav.folderStack.map((f, i) => (
                  <React.Fragment key={f.id}>
                    <span className={styles.lineageBreadcrumbSep}>›</span>
                    {i === projNav.folderStack.length - 1
                      ? <span className={styles.lineageBreadcrumbCurrent}>{f.name}</span>
                      : <span className={styles.lineageBreadcrumbLink} onClick={() => projBreadcrumbClick(i)}>{f.name}</span>
                    }
                  </React.Fragment>
                ))}
              </>
            )}
          </div>

          {/* Search */}
          <div className={styles.lineageSidebarSearch}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>
            <input className={styles.lineageSidebarSearchInput} placeholder="Filter files..." value={projSearch} onChange={e => setProjSearch(e.target.value)} />
          </div>

          <div className={styles.lineageSidebarBody}>
            {loadingProjFiles ? (
              <div className={styles.lineageSidebarEmpty}>
                <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
                <span>Loading...</span>
              </div>
            ) : filteredFolders.length === 0 && filteredItems.length === 0 ? (
              <div className={styles.lineageSidebarEmpty}>
                {renderIconByName('folder-open', 28, 'var(--ws-text-quaternary, #c9d1d9)')}
                <span>{projSearch ? 'No items match your filter' : 'Empty folder'}</span>
              </div>
            ) : (
              <>
                {filteredFolders.map(f => (
                  <button key={f.id} className={styles.lineageItemRow} onClick={() => openFolder(f)}>
                    <div className={styles.lineageItemIcon} style={{ background: `${PROJ_COLOR}14` }}>
                      {renderIconByName('folder-open', 16, PROJ_COLOR)}
                    </div>
                    <div className={styles.lineageItemInfo}>
                      <div className={styles.lineageItemName}>{f.name}</div>
                    </div>
                    <svg className={styles.lineageCategoryChevron} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 4l4 4-4 4" /></svg>
                  </button>
                ))}
                {filteredItems.map(f => {
                  const cfg = FILE_TYPE_ICONS[f.type] || { bp: 'document', color: '#78909C' };
                  const pushable = PUSHABLE_FILE_TYPES.has(f.type);
                  return (
                    <button key={f.id} className={styles.lineageItemRow}
                      onClick={pushable ? () => onSelectItem?.(fileToLineageSelection({
                        id: f.id, name: f.name, type: f.type,
                        project_id: f.project_id, source_id: f.source_id, metadata: f.metadata,
                      })) : undefined}
                      style={pushable ? undefined : { opacity: 0.55, cursor: 'not-allowed' }}
                      title={pushable ? undefined : 'Not yet supported as a lineage artifact'}
                      aria-disabled={!pushable}
                    >
                      <div className={styles.lineageItemIcon} style={{ background: `${f.metadata?.color || cfg.color}14` }}>
                        <FileTypeIcon type={f.type} metadata={f.metadata} size={16} />
                      </div>
                      <div className={styles.lineageItemInfo}>
                        <div className={styles.lineageItemName}>{f.name}</div>
                        <div className={styles.lineageItemMeta}>{f.type.replace(/_/g, ' ')}</div>
                      </div>
                      {!pushable && (
                        <span style={{ flexShrink: 0, fontSize: 9, fontWeight: 700, padding: '2px 6px', borderRadius: 3, background: 'var(--ws-bg-hover, #f3f4f6)', color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: 0.4, textTransform: 'uppercase' }}>
                          Soon
                        </span>
                      )}
                    </button>
                  );
                })}
              </>
            )}
          </div>
        </div>
      );
    }

    // ── Project list (root level) ──
    return (
      <div className={styles.lineageSidebar} style={animStyle}>
        <div className={styles.lineageSidebarHeader}>
          <div className={styles.lineageSidebarTitle}>
            <button className={styles.lineageSidebarBack} onClick={handleBack}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
            </button>
            {renderIconByName('projects', 16, PROJ_COLOR)}
            <span>All projects</span>
          </div>
          <button className={styles.lineageSidebarClose} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        <div className={styles.lineageSidebarSearch}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>
          <input className={styles.lineageSidebarSearchInput} placeholder="Search projects..." value={projSearch} onChange={e => setProjSearch(e.target.value)} autoFocus />
        </div>

        <div className={styles.lineageSidebarBody}>
          {loadingProjects ? (
            <div className={styles.lineageSidebarEmpty}>
              <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
              <span>Loading projects...</span>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className={styles.lineageSidebarEmpty}>
              {renderIconByName('folder-open', 28, 'var(--ws-text-quaternary, #c9d1d9)')}
              <span>{projSearch ? 'No projects match your search' : 'No projects found'}</span>
            </div>
          ) : (
            filteredProjects.map(proj => (
              <button key={proj.id} className={styles.lineageItemRow} onClick={() => openProject(proj)}>
                <div className={styles.lineageItemIcon} style={{ background: `${PROJ_COLOR}14` }}>
                  {renderIconByName('projects', 16, PROJ_COLOR)}
                </div>
                <div className={styles.lineageItemInfo}>
                  <div className={styles.lineageItemName}>{proj.name}</div>
                </div>
                <svg className={styles.lineageCategoryChevron} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 4l4 4-4 4" /></svg>
              </button>
            ))
          )}
        </div>
      </div>
    );
  }

  // ═══ ACTION TYPES LIST VIEW ═══
  if (activeCategory === 'action_types') {
    return (
      <div className={styles.lineageSidebar} style={animStyle}>
        <div className={styles.lineageSidebarHeader}>
          <div className={styles.lineageSidebarTitle}>
            <button className={styles.lineageSidebarBack} onClick={handleBack}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
            </button>
            {renderIconByName('take-action', 16, AT_COLOR)}
            <span>Action Types</span>
          </div>
          <button className={styles.lineageSidebarClose} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        <div className={styles.lineageSidebarSearch}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>
          <input
            className={styles.lineageSidebarSearchInput}
            placeholder="Search action types..."
            value={atSearch}
            onChange={e => setAtSearch(e.target.value)}
            autoFocus
          />
        </div>

        <div className={styles.lineageSidebarBody}>
          {loadingAT ? (
            <div className={styles.lineageSidebarEmpty}>
              <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
              <span>Loading action types...</span>
            </div>
          ) : filteredActionTypes.length === 0 ? (
            <div className={styles.lineageSidebarEmpty}>
              {renderIconByName('take-action', 28, 'var(--ws-text-quaternary, #c9d1d9)')}
              <span>{atSearch ? 'No action types match your search' : 'No action types defined'}</span>
            </div>
          ) : (
            filteredActionTypes.map(at => {
              const targetLabel = at.target_object_type?.name || at.target_link_type?.name || at.kind;
              return (
                <button key={at.id} className={styles.lineageItemRow} onClick={() => onSelectItem?.({
                  type: 'action_type',
                  id: at.id,
                  name: at.name,
                  icon: at.icon || 'take-action',
                  color: at.color || AT_COLOR,
                  meta: {
                    kind: at.kind,
                    operation: at.operation,
                    contract: at.contract,
                    status: at.status,
                    target_object_type_id: at.target_object_type?.id ?? null,
                    target_link_type_id: at.target_link_type?.id ?? null,
                  },
                })}>
                  <div className={styles.lineageItemIcon} style={{ background: `${at.color || AT_COLOR}14` }}>
                    {renderIconByName(at.icon || 'take-action', 16, at.color || AT_COLOR)}
                  </div>
                  <div className={styles.lineageItemInfo}>
                    <div className={styles.lineageItemName}>{at.name}</div>
                    <div className={styles.lineageItemMeta}>
                      {at.operation} · {targetLabel}
                      {at.contract && ` · ${at.contract}`}
                    </div>
                  </div>
                  <svg className={styles.lineageCategoryChevron} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 4l4 4-4 4" /></svg>
                </button>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // ═══ DATA SOURCES LIST VIEW ═══
  if (activeCategory === 'data_sources') {
    return (
      <div className={styles.lineageSidebar} style={animStyle}>
        <div className={styles.lineageSidebarHeader}>
          <div className={styles.lineageSidebarTitle}>
            <button className={styles.lineageSidebarBack} onClick={handleBack}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
            </button>
            {renderIconByName('data-cloud', 16, SRC_COLOR)}
            <span>Data Sources</span>
          </div>
          <button className={styles.lineageSidebarClose} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        <div className={styles.lineageSidebarSearch}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>
          <input
            className={styles.lineageSidebarSearchInput}
            placeholder="Search data sources..."
            value={srcSearch}
            onChange={e => setSrcSearch(e.target.value)}
            autoFocus
          />
        </div>

        <div className={styles.lineageSidebarBody}>
          {loadingCreds ? (
            <div className={styles.lineageSidebarEmpty}>
              <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
              <span>Loading data sources...</span>
            </div>
          ) : filteredCredentials.length === 0 ? (
            <div className={styles.lineageSidebarEmpty}>
              {renderIconByName('data-cloud', 28, 'var(--ws-text-quaternary, #c9d1d9)')}
              <span>{srcSearch ? 'No data sources match your search' : 'No data sources connected'}</span>
            </div>
          ) : (
            filteredCredentials.map(cred => (
              <button key={cred.id} className={styles.lineageItemRow} onClick={() => onSelectItem?.({ type: 'data_source', id: cred.id, name: getSourceLabel(cred.service_type), icon: 'data-cloud', color: SRC_COLOR, meta: { service_type: cred.service_type, dataset_count: datasets.filter(d => d.credential_id === cred.id).length } })}>
                <div className={styles.lineageItemIcon} style={{ background: `${SRC_COLOR}14` }}>
                  <SourceIcon serviceType={cred.service_type} size={18} />
                </div>
                <div className={styles.lineageItemInfo}>
                  <div className={styles.lineageItemName}>{getSourceLabel(cred.service_type)}</div>
                  <div className={styles.lineageItemMeta}>{cred.service_type}</div>
                </div>
                <svg className={styles.lineageCategoryChevron} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 4l4 4-4 4" /></svg>
              </button>
            ))
          )}
        </div>
      </div>
    );
  }

  // ═══ OBJECT TYPES LIST VIEW ═══
  if (activeCategory === 'object_types') {
    const OT_COLOR = '#E07B39';
    return (
      <div className={styles.lineageSidebar} style={animStyle}>
        <div className={styles.lineageSidebarHeader}>
          <div className={styles.lineageSidebarTitle}>
            <button className={styles.lineageSidebarBack} onClick={handleBack}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
            </button>
            {renderIconByName('cube', 16, OT_COLOR, true)}
            <span>Object Types</span>
          </div>
          <button className={styles.lineageSidebarClose} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        <div className={styles.lineageSidebarSearch}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>
          <input
            className={styles.lineageSidebarSearchInput}
            placeholder="Search object types..."
            value={otSearch}
            onChange={e => setOtSearch(e.target.value)}
            autoFocus
          />
        </div>

        <div className={styles.lineageSidebarBody}>
          {loadingOT ? (
            <div className={styles.lineageSidebarEmpty}>
              <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
              <span>Loading object types...</span>
            </div>
          ) : filteredObjectTypes.length === 0 ? (
            <div className={styles.lineageSidebarEmpty}>
              {renderIconByName('cube', 28, 'var(--ws-text-quaternary, #c9d1d9)')}
              <span>{otSearch ? 'No object types match your search' : 'No object types found'}</span>
            </div>
          ) : (
            filteredObjectTypes.map(ot => (
              <button key={ot.id} className={styles.lineageItemRow} onClick={() => onSelectItem?.({ type: 'object_type', id: ot.id, name: ot.name, icon: ot.icon || 'cube', color: ot.color, meta: { objectCount: ot.objectCount } })}>
                <div className={styles.lineageItemIcon} style={{ background: `${resolveColor(ot.color)}14` }}>
                  {renderIconByName(ot.icon || 'cube', 16, ot.color)}
                </div>
                <div className={styles.lineageItemInfo}>
                  <div className={styles.lineageItemName}>{ot.name}</div>
                  <div className={styles.lineageItemMeta}>
                    {ot.objectCount} {ot.objectCount === 1 ? 'object' : 'objects'}
                  </div>
                </div>
                <svg className={styles.lineageCategoryChevron} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 4l4 4-4 4" /></svg>
              </button>
            ))
          )}
        </div>
      </div>
    );
  }

  // ═══ DATASET LIST VIEW ═══
  if (activeCategory === 'datasets') {
    return (
      <div className={styles.lineageSidebar} style={animStyle}>
        <div className={styles.lineageSidebarHeader}>
          <div className={styles.lineageSidebarTitle}>
            <button className={styles.lineageSidebarBack} onClick={handleBack}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
            </button>
            {renderIconByName('th', 16, DS_COLOR)}
            <span>Datasets</span>
          </div>
          <button className={styles.lineageSidebarClose} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        {/* Search */}
        <div className={styles.lineageSidebarSearch}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--ws-text-tertiary, #8b949e)" strokeWidth="1.5"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>
          <input
            className={styles.lineageSidebarSearchInput}
            placeholder="Search datasets..."
            value={dsSearch}
            onChange={e => setDsSearch(e.target.value)}
            autoFocus
          />
        </div>

        {/* Warehouse tree: catalog → schema → dataset (the coordinate the canvas
            node is addressed by; a leaf's id IS datasets.id, the facade key). */}
        <div className={styles.lineageSidebarBody}>
          {loadingCatalog ? (
            <div className={styles.lineageSidebarEmpty}>
              <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
              <span>Loading Warehouse...</span>
            </div>
          ) : filteredCatalog.length === 0 ? (
            <div className={styles.lineageSidebarEmpty}>
              {renderIconByName('th', 28, 'var(--ws-text-quaternary, #c9d1d9)')}
              <span>{dsSearch ? 'No datasets match your search' : 'No datasets in the Warehouse'}</span>
            </div>
          ) : (
            filteredCatalog.map(({ cat, schemas }) => {
              const catOpen = treeExpanded.has(cat.id) || !!dsSearch;
              return (
                <div key={cat.id}>
                  <button className={styles.lineageItemRow} onClick={() => toggleTree(cat.id)}>
                    <svg className={styles.lineageCategoryChevron} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" style={{ transform: catOpen ? 'rotate(90deg)' : 'none', flexShrink: 0 }}><path d="M6 4l4 4-4 4" /></svg>
                    <div className={styles.lineageItemIcon} style={{ background: '#a0522d14' }}>{renderIconByName('cubes', 16, '#a0522d')}</div>
                    <div className={styles.lineageItemInfo}><div className={styles.lineageItemName}>{cat.name}</div></div>
                  </button>
                  {catOpen && schemas.map(({ sch, leaves }) => {
                    const scOpen = treeExpanded.has(sch.id) || !!dsSearch;
                    return (
                      <div key={sch.id}>
                        <button className={styles.lineageItemRow} style={{ paddingLeft: 26 }} onClick={() => toggleTree(sch.id)}>
                          <svg className={styles.lineageCategoryChevron} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" style={{ transform: scOpen ? 'rotate(90deg)' : 'none', flexShrink: 0 }}><path d="M6 4l4 4-4 4" /></svg>
                          <div className={styles.lineageItemIcon} style={{ background: 'var(--ws-bg-hover, rgba(127,127,127,0.1))' }}>{renderIconByName('curly-braces', 16, 'var(--ws-text-secondary, #8b949e)')}</div>
                          <div className={styles.lineageItemInfo}>
                            <div className={styles.lineageItemName}>{sch.name}</div>
                            <div className={styles.lineageItemMeta}>{leaves.length} {leaves.length === 1 ? 'item' : 'items'}</div>
                          </div>
                        </button>
                        {scOpen && leaves.map(({ leaf, kind }) => (
                          <button
                            key={leaf.id}
                            className={styles.lineageItemRow}
                            style={{ paddingLeft: 44 }}
                            onClick={() => onSelectItem?.({
                              type: 'dataset', id: leaf.id, name: leaf.display_name || leaf.name,
                              icon: 'th', color: DS_COLOR,
                              meta: {
                                service: leaf.service, row_count: leaf.row_count, column_count: leaf.column_count,
                                catalog: cat.name, schema: sch.name, qualifiedName: `${cat.name}.${sch.name}.${leaf.name}`,
                              },
                            })}
                          >
                            <div className={styles.lineageItemIcon} style={{ background: `${DS_COLOR}14` }}>{leafKindIcon(kind)}</div>
                            <div className={styles.lineageItemInfo}>
                              <div className={styles.lineageItemName}>{leaf.display_name || leaf.name}</div>
                              <div className={styles.lineageItemMeta}>
                                {leaf.service && leaf.service !== 'manual' ? leaf.service : 'Uploaded'}
                                {leaf.row_count != null && ` · ${leaf.row_count.toLocaleString()} rows`}
                                {leaf.column_count != null && ` · ${leaf.column_count} cols`}
                              </div>
                            </div>
                            <svg className={styles.lineageCategoryChevron} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" style={{ flexShrink: 0 }}><path d="M6 4l4 4-4 4" /></svg>
                          </button>
                        ))}
                        {scOpen && leaves.length === 0 && (
                          <div className={styles.lineageItemMeta} style={{ padding: '6px 12px 6px 44px' }}>Empty</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // ═══ RECENT FILES VIEW ═══
  // Loads the workspace recents. Only recents that map to a first-class lineage
  // artifact are selectable; the rest render greyed-out / unselectable.
  if (activeCategory === 'recent_files') {
    return (
      <div className={styles.lineageSidebar} style={animStyle}>
        <div className={styles.lineageSidebarHeader}>
          <div className={styles.lineageSidebarTitle}>
            <button className={styles.lineageSidebarBack} onClick={handleBack}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
            </button>
            {renderIconByName('history', 16, 'var(--ws-text-secondary, #5c7080)')}
            <span>Recent files</span>
          </div>
          <button className={styles.lineageSidebarClose} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        <div className={styles.lineageSidebarBody}>
          {(() => {
            // Pull from the deeper DB history (up to 200) so we can fill up to
            // 30 artifact-eligible items the main 30-list has dropped; fall back
            // to the client store until/unless the deep fetch lands.
            const source = recentsDeep ?? recents;
            const items = source
              .map(r => ({ r, sel: recentToLineage(r) }))
              .filter((x): x is { r: RecentItem; sel: LineageItemSelection } => x.sel !== null)
              .slice(0, 30);
            if (items.length === 0) {
              return (
                <div className={styles.lineageSidebarEmpty}>
                  {renderIconByName('history', 28, 'var(--ws-text-quaternary, #c9d1d9)')}
                  <span>No recent items</span>
                </div>
              );
            }
            return items.map(({ r, sel }) => {
              const color = r.color || RECENT_COLORS[r.iconType] || '#607D8B';
              return (
                <button key={r.key} className={styles.lineageItemRow} onClick={() => onSelectItem?.(sel)}>
                  <div className={styles.lineageItemIcon} style={{ background: `${color}14` }}>
                    <RecentItemIcon iconType={r.iconType} iconName={r.iconName} color={color} size={16} />
                  </div>
                  <div className={styles.lineageItemInfo}>
                    <div className={styles.lineageItemName}>{r.label}</div>
                    <div className={styles.lineageItemMeta}>{r.path}</div>
                  </div>
                  <svg className={styles.lineageCategoryChevron} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 4l4 4-4 4" /></svg>
                </button>
              );
            });
          })()}
        </div>
      </div>
    );
  }

  // ═══ FAVORITES VIEW ═══
  // Pinned project_files, filtered to artifact-eligible kinds (fetchFavorites).
  // Any item can be favourited, but only the convertible ones are listed here.
  if (activeCategory === 'favorites') {
    return (
      <div className={styles.lineageSidebar} style={animStyle}>
        <div className={styles.lineageSidebarHeader}>
          <div className={styles.lineageSidebarTitle}>
            <button className={styles.lineageSidebarBack} onClick={handleBack}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
            </button>
            {renderIconByName('star', 16, 'var(--ws-text-secondary, #5c7080)')}
            <span>Favorites</span>
          </div>
          <button className={styles.lineageSidebarClose} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        <div className={styles.lineageSidebarBody}>
          {loadingFav ? (
            <div className={styles.lineageSidebarEmpty}>
              <div className={styles.spinner} style={{ width: 18, height: 18, borderWidth: 2 }} />
              <span>Loading favorites...</span>
            </div>
          ) : favorites.length === 0 ? (
            <div className={styles.lineageSidebarEmpty}>
              {renderIconByName('star', 28, 'var(--ws-text-quaternary, #c9d1d9)')}
              <span>No artifact-eligible favorites</span>
            </div>
          ) : (
            favorites.map(f => {
              const cfg = FILE_TYPE_ICONS[f.type] || { bp: 'document', color: '#78909C' };
              const color = f.metadata?.color || cfg.color;
              return (
                <button key={f.id} className={styles.lineageItemRow} onClick={() => onSelectItem?.(fileToLineageSelection(f))}>
                  <div className={styles.lineageItemIcon} style={{ background: `${color}14` }}>
                    <FileTypeIcon type={f.type} metadata={f.metadata} size={16} />
                  </div>
                  <div className={styles.lineageItemInfo}>
                    <div className={styles.lineageItemName}>{f.name}</div>
                    <div className={styles.lineageItemMeta}>{f.type.replace(/_/g, ' ')}</div>
                  </div>
                  <svg className={styles.lineageCategoryChevron} width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M6 4l4 4-4 4" /></svg>
                </button>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // ═══ WAREHOUSE / SHARED (stubs) — content lands in a follow-up iteration ═══
  if (activeCategory === 'warehouse' || activeCategory === 'shared') {
    const cat = CATEGORIES.find(c => c.id === activeCategory)!;
    return (
      <div className={styles.lineageSidebar} style={animStyle}>
        <div className={styles.lineageSidebarHeader}>
          <div className={styles.lineageSidebarTitle}>
            <button className={styles.lineageSidebarBack} onClick={handleBack}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
            </button>
            {renderIconByName(cat.icon, 16, 'var(--ws-text-secondary, #5c7080)')}
            <span>{cat.label}</span>
          </div>
          <button className={styles.lineageSidebarClose} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
          </button>
        </div>
        <div className={styles.lineageSidebarBody}>
          <div className={styles.lineageSidebarEmpty}>
            {renderIconByName(cat.icon, 28, 'var(--ws-text-quaternary, #c9d1d9)')}
            <span>Coming soon</span>
          </div>
        </div>
      </div>
    );
  }

  // ═══ CATEGORIES VIEW (default) ═══
  return (
    <div className={styles.lineageSidebar} style={animStyle}>
      <div className={styles.lineageSidebarHeader}>
        <div className={styles.lineageSidebarTitle}>
          {renderIconByName('data-lineage', 16, '#2d72d2')}
          <span>Data Lineage</span>
        </div>
        <button className={styles.lineageSidebarClose} onClick={onClose}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>

      <div className={styles.lineageSidebarBody}>
        {CATEGORIES.map(cat => (
          <button key={cat.id} className={styles.lineageMenuRow} onClick={() => handleCategoryClick(cat.id)}>
            <span className={styles.lineageMenuIcon}>{renderIconByName(cat.icon, 16)}</span>
            <span className={styles.lineageMenuLabel}>{cat.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
