// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/lineage/graph/GraphSidebar.tsx
// Left sidebar for the graph editor — Layers + Selection tabs
// Extracted from GraphEditor.tsx so the editor file stays lean.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import styles from './graph.module.css';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';
import { resolveColor } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { normalizeDbType } from '@/lib/types/base-types';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { prepareIntegrationsDeepLink } from '@/components/workspace/tabs/IntegrationsTab';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { IntegrationDefinition } from '@/app/(app)/[slug]/integraciones/lib/registry';
import { FileTypeIcon } from '@/components/workspace/tabs/projects/FileTypeIcon';
import type { GraphNode, GraphEdge, LineageNode, LineageEdge } from './LineageEditor';

export type SidebarTab = 'overview' | 'selection';
type SelectionDetailTab = 'properties' | 'series' | 'events';

interface ObjectTypeProperty {
  column_name: string;
  display_name: string | null;
  data_type: string | null;
  role: string | null;
}

interface ClusterLinkType {
  id: string;
  name: string;
  display_name: string | null;
  source_type_id: string;
  target_type_id: string;
  source_type: { id: string; name: string; color: string; icon: string | null } | null;
  target_type: { id: string; name: string; color: string; icon: string | null } | null;
}

// Tiny reusable header for the collapsible sections inside the cluster panel and Overview.
function CollapsibleHeader({ label, count, expanded, onToggle, icon, iconColor }: {
  label: string;
  count?: number;
  expanded: boolean;
  onToggle: () => void;
  icon?: string;
  iconColor?: string;
}) {
  return (
    <button
      onClick={onToggle}
      style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', padding: '6px 0', border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'left' }}
    >
      <svg
        width="10"
        height="10"
        viewBox="0 0 10 10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        style={{ transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform 0.15s ease', flexShrink: 0 }}
      >
        <path d="M3 1.5l3 3.5-3 3.5" />
      </svg>
      {icon && (
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          {renderIconByName(icon, 12, iconColor || 'currentColor')}
        </span>
      )}
      {label}{count !== undefined ? ` (${count})` : ''}
    </button>
  );
}

const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status', 'confidence',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
  'source_dataset_ids', 'created_by',
]);

// Display order, plural labels, BP icon and color used to represent each artifact
// type group inside the Overview sidebar. Order roughly follows the lineage flow:
// sources → datasets → semantic layer → ML → docs.
//
// `hidden: true` removes the type from the Overview > Artifacts groups but keeps
// its display metadata available so getArtifactDisplay / getLineageNodeDisplay
// can still resolve icon+color for canvas rendering, Connected-on-canvas rows,
// and any historical artifact already saved on a graph.
type ArtifactGroup = { type: LineageNode['type']; label: string; icon: string; color: string; hidden?: boolean };
const ARTIFACT_TYPE_GROUPS: ArtifactGroup[] = [
  // Camino Z paleta — credential/sync match Project & Files
  { type: 'credential',    label: 'Sources',        icon: 'data-cloud',   color: '#8b949e' }, // profiling gray (data source identity)
  { type: 'sync',          label: 'Syncs',          icon: 'data-sync',    color: '#E07B39' }, // amber
  { type: 'dataset',       label: 'Datasets',       icon: 'th',           color: '#2D8659' }, // green
  { type: 'mapping',       label: 'Mappings',       icon: 'property',     color: '#c2410c', hidden: true }, // orange
  { type: 'object_type',   label: 'Object types',   icon: 'cube',         color: '#E07B39' }, // amber — matches WorkspaceShell.tsx C.model (cube in workspace nav)
  { type: 'link_type',     label: 'Link types',     icon: 'link',         color: '#2d72d2' }, // blue
  { type: 'action_type',   label: 'Action types',   icon: 'take-action',  color: '#5c7080' }, // slate — canonical action_type identity (see FileTypeIcon)
  { type: 'training_run',  label: 'Training runs',  icon: 'learning',     color: '#8B5CF6' }, // purple
  { type: 'trained_model', label: 'Trained models', icon: 'model',        color: '#7C3AED' }, // deep purple
  { type: 'file',          label: 'Files',          icon: 'document',     color: '#78909C', hidden: true }, // gray
  { type: 'graph',         label: 'Graphs',         icon: 'graph',        color: '#2d72d2' }, // blue
  { type: 'page',          label: 'Pages',          icon: 'page-layout',  color: '#F59E0B', hidden: true }, // amber
  { type: 'workflow',      label: 'Workflows',      icon: 'flow-branch',  color: '#EA580C', hidden: true }, // orange
  { type: 'dashboard',     label: 'Dashboards',     icon: 'presentation', color: '#2563EB', hidden: true }, // blue
  { type: 'notebook',      label: 'Notebooks',      icon: 'manual',       color: '#845EF7', hidden: true }, // violet
  // Project & Files data artifacts — pushed from the Projects browser, not a
  // top-level group, so hidden; present here so icon/color resolve to match
  // the canvas card (LINEAGE_COLORS) and FileTypeIcon.
  { type: 'media_set',            label: 'Media sets',            icon: 'media',        color: '#2d72d2', hidden: true }, // blue
  { type: 'unstructured_dataset', label: 'Unstructured datasets', icon: 'th',           color: '#8A9BA8', hidden: true }, // intermediate grey
  { type: 'table_export',         label: 'Table exports',         icon: 'cloud-upload', color: '#8b949e', hidden: true }, // source grey
];

const VISIBLE_ARTIFACT_GROUPS = ARTIFACT_TYPE_GROUPS.filter(g => !g.hidden);

const ARTIFACT_GROUP_BY_TYPE: Record<string, ArtifactGroup> = ARTIFACT_TYPE_GROUPS.reduce((acc, g) => {
  acc[g.type] = g;
  return acc;
}, {} as Record<string, ArtifactGroup>);

function getArtifactDisplay(type: LineageNode['type']): { icon: string; color: string } {
  const g = ARTIFACT_GROUP_BY_TYPE[type];
  return g ? { icon: g.icon, color: g.color } : { icon: 'cube', color: '#64748b' };
}

/** Per-instance display for a lineage node. For `object_type` artifacts the
 *  real icon/color customized in the model manager are stored on
 *  `node.metadata` (populated when the artifact is created — see
 *  GraphEditor.handleDragEndArtifact and expandArtifact). All other artifact
 *  types fall back to the generic per-type display. */
function getLineageNodeDisplay(node: LineageNode): { icon: string; color: string } {
  const fallback = getArtifactDisplay(node.type);
  if (node.type !== 'object_type' || !node.metadata) return fallback;
  const c = node.metadata.color;
  const i = node.metadata.icon;
  return {
    icon: typeof i === 'string' && i ? i : fallback.icon,
    color: typeof c === 'string' && c ? c : fallback.color,
  };
}

/** Camino Z: resolve the real brand logo path for a `credential` LineageNode
 *  using IntegrationRegistry. Returns null when the node is not a credential
 *  or when the service identifier doesn't resolve to a known integration. */
function getCredentialLogo(node: LineageNode): string | null {
  if (node.type !== 'credential' || !node.metadata) return null;
  const svc = (node.metadata.service_type || node.metadata.serviceType || node.metadata.service) as string | undefined;
  if (!svc) return null;
  return IntegrationRegistry.getById(svc)?.logo || null;
}

interface ObjectTypeObjectRow {
  id: string;
  name: string | null;
  primary_key?: string | null;
}

interface DatasetSchemaColumn {
  name: string;
  type?: string | null;
  nullable?: boolean;
}

interface DatasetRecord {
  id: string;
  name: string | null;
  display_name: string | null;
  service: string | null;
  status: string | null;
  row_count: number | null;
  column_count: number | null;
  size_bytes: number | null;
  schema: DatasetSchemaColumn[] | null;
  created_at: string | null;
  updated_at: string | null;
  last_sync_at: string | null;
  file_id: string | null;
  project_id: string | null;
  schema_id: string | null;
  credential_id: string | null;
}

// ── Format helpers used by the artifact panels ──
function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

function formatCount(n: number | null | undefined): string {
  if (n == null) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
  });
}

function prettifyService(service: string | null | undefined): string {
  if (!service) return '—';
  return service.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

interface ObjectTypeDetails {
  schema: ObjectTypeProperty[] | null;
  links: ClusterLinkType[] | null;
  objects: ObjectTypeObjectRow[] | null;
  loading: boolean;
  error: string | null;
}

/** Shared hook: fetches /api/model (schema + links) and optionally /api/model/objects
 *  for a given object_type id. fetchIdRef pattern guards against stale responses
 *  exactly like LinkTypeDetailView does. */
function useObjectTypeDetails(objectTypeId: string | undefined, userId: string, withObjects: boolean): ObjectTypeDetails {
  const [schema, setSchema] = useState<ObjectTypeProperty[] | null>(null);
  const [links, setLinks] = useState<ClusterLinkType[] | null>(null);
  const [objects, setObjects] = useState<ObjectTypeObjectRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!objectTypeId || !userId) {
      setSchema(null); setLinks(null); setObjects(null); setError(null); setLoading(false);
      return;
    }
    const otId = objectTypeId;
    fetchIdRef.current = otId;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const requests: Promise<Response>[] = [
          fetch(`/api/model?objectTypeId=${otId}`),
        ];
        if (withObjects) {
          requests.push(fetch(`/api/model/objects?objectTypeId=${otId}&limit=50`));
        }
        const responses = await Promise.all(requests);
        if (fetchIdRef.current !== otId) return;
        const modelRes = responses[0];
        if (!modelRes.ok) { setError('Failed to load schema'); return; }
        const modelData = await modelRes.json();
        if (fetchIdRef.current !== otId) return;
        setSchema((modelData.properties || []).map((p: any): ObjectTypeProperty => ({
          column_name: p.column_name,
          display_name: p.display_name,
          data_type: p.data_type || 'text',
          role: p.role,
        })));
        setLinks((modelData.links || []).map((l: any): ClusterLinkType => ({
          id: l.id,
          name: l.name,
          display_name: l.display_name ?? null,
          source_type_id: l.source_type_id,
          target_type_id: l.target_type_id,
          source_type: l.source_type ?? null,
          target_type: l.target_type ?? null,
        })));
        if (withObjects && responses[1]) {
          if (responses[1].ok) {
            const objsData = await responses[1].json();
            if (fetchIdRef.current !== otId) return;
            setObjects((objsData.objects || []).map((o: any): ObjectTypeObjectRow => ({
              id: o.id,
              name: o.name ?? null,
              primary_key: o.primary_key ?? null,
            })));
          } else {
            setObjects([]);
          }
        }
      } catch {
        if (fetchIdRef.current === otId) setError('Failed to load schema');
      } finally {
        if (fetchIdRef.current === otId) setLoading(false);
      }
    })();
  }, [objectTypeId, userId, withObjects]);

  return { schema, links, objects, loading, error };
}

/** Fetches a single dataset by id from /api/datasets. Same fetchIdRef pattern
 *  guards against stale responses when the user clicks across artifacts. */
function useDatasetDetails(datasetId: string | undefined, userId: string): {
  dataset: DatasetRecord | null;
  loading: boolean;
  error: string | null;
} {
  const [dataset, setDataset] = useState<DatasetRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!datasetId || !userId) {
      setDataset(null); setError(null); setLoading(false);
      return;
    }
    const dsId = datasetId;
    fetchIdRef.current = dsId;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch(`/api/datasets?datasetId=${dsId}`);
        if (fetchIdRef.current !== dsId) return;
        if (!res.ok) { setError('Failed to load dataset'); return; }
        const data = await res.json();
        if (fetchIdRef.current !== dsId) return;
        const ds = data.dataset || null;
        if (!ds) { setError('Dataset not found'); return; }
        setDataset({
          id: ds.id,
          name: ds.name ?? null,
          display_name: ds.display_name ?? null,
          service: ds.service ?? null,
          status: ds.status ?? null,
          row_count: ds.row_count ?? null,
          column_count: ds.column_count ?? null,
          size_bytes: ds.size_bytes ?? null,
          schema: Array.isArray(ds.schema) ? ds.schema : null,
          created_at: ds.created_at ?? null,
          updated_at: ds.updated_at ?? null,
          last_sync_at: ds.last_sync_at ?? null,
          file_id: ds.file_id ?? null,
          project_id: ds.project_id ?? null,
          schema_id: ds.schema_id ?? null,
          credential_id: ds.credential_id ?? null,
        });
      } catch {
        if (fetchIdRef.current === dsId) setError('Failed to load dataset');
      } finally {
        if (fetchIdRef.current === dsId) setLoading(false);
      }
    })();
  }, [datasetId, userId]);

  return { dataset, loading, error };
}

/** Resolves a datasets.schema_id → its Warehouse coordinate (catalog.schema).
 *  The Warehouse analog of useFileLocation: a dataset lives in the Warehouse,
 *  addressed as `catalog.schema.table`, not a Files project/folder path. */
function useWarehouseLocation(schemaId: string | null | undefined): {
  catalog: string | null; schema: string | null; loading: boolean;
} {
  const [loc, setLoc] = useState<{ catalog: string | null; schema: string | null }>({ catalog: null, schema: null });
  const [loading, setLoading] = useState(false);
  const idRef = useRef<string | null>(null);

  useEffect(() => {
    if (!schemaId) { setLoc({ catalog: null, schema: null }); setLoading(false); return; }
    const sid = schemaId;
    idRef.current = sid;
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/dataspace/schemas/${encodeURIComponent(sid)}`);
        if (idRef.current !== sid) return;
        if (!res.ok) { setLoc({ catalog: null, schema: null }); return; }
        const d = await res.json();
        if (idRef.current !== sid) return;
        setLoc({ catalog: d?.catalog?.name ?? null, schema: d?.name ?? null });
      } catch {
        if (idRef.current === sid) setLoc({ catalog: null, schema: null });
      } finally {
        if (idRef.current === sid) setLoading(false);
      }
    })();
  }, [schemaId]);

  return { ...loc, loading };
}

interface FileLocation {
  path: string | null;
  projectId: string | null;
  parentFolderId: string | null;
  loading: boolean;
}

interface CredentialRecord {
  id: string;
  service_type: string;
  credential_type: string | null;
  created_at: string | null;
  updated_at: string | null;
}

interface LinkTypeRecord {
  id: string;
  name: string;
  display_name: string | null;
  description: string | null;
  cardinality: string | null;
  foreign_key_column: string | null;
  source_type_id: string | null;
  target_type_id: string | null;
  source_type: { name: string; color: string; icon: string | null } | null;
  target_type: { name: string; color: string; icon: string | null } | null;
  created_at: string | null;
  metadata: Record<string, any> | null;
}

/** Builds the breadcrumb /space/project/folder/.../file.name for a project_files
 *  id by walking parent_id server-side. Returns also projectId + parentFolderId
 *  so the caller can deep-link into Project & Files (folder containing the file). */
function useFileLocation(fileId: string | null | undefined, userId: string): FileLocation {
  const [state, setState] = useState<{ path: string | null; projectId: string | null; parentFolderId: string | null }>({
    path: null, projectId: null, parentFolderId: null,
  });
  const [loading, setLoading] = useState(false);
  const fetchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!fileId || !userId) {
      setState({ path: null, projectId: null, parentFolderId: null });
      setLoading(false);
      return;
    }
    const fId = fileId;
    fetchIdRef.current = fId;
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/projects?scope=file_path&fileId=${fId}&userId=${userId}`);
        if (fetchIdRef.current !== fId) return;
        if (!res.ok) { setState({ path: null, projectId: null, parentFolderId: null }); return; }
        const data = await res.json();
        if (fetchIdRef.current !== fId) return;
        setState({
          path: typeof data.path === 'string' ? data.path : null,
          projectId: typeof data.projectId === 'string' ? data.projectId : null,
          parentFolderId: typeof data.parentFolderId === 'string' ? data.parentFolderId : null,
        });
      } catch {
        if (fetchIdRef.current === fId) setState({ path: null, projectId: null, parentFolderId: null });
      } finally {
        if (fetchIdRef.current === fId) setLoading(false);
      }
    })();
  }, [fileId, userId]);

  return { ...state, loading };
}

/** Resolves the project_files mirror row id for an entity whose canonical
 *  id lives in another table (action_types, object_types, …). Chained into
 *  useFileLocation to render the Location row for those artifacts. */
function useFileIdBySource(sourceId: string | null | undefined, type: string, userId: string): {
  fileId: string | null;
  loading: boolean;
} {
  const [fileId, setFileId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const fetchKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!sourceId || !userId) {
      setFileId(null); setLoading(false);
      return;
    }
    const key = `${sourceId}:${type}`;
    fetchKeyRef.current = key;
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/projects?scope=file_by_source&sourceId=${encodeURIComponent(sourceId)}&type=${encodeURIComponent(type)}`);
        if (fetchKeyRef.current !== key) return;
        if (!res.ok) { setFileId(null); return; }
        const data = await res.json();
        if (fetchKeyRef.current !== key) return;
        setFileId(data.file?.id || null);
      } catch {
        if (fetchKeyRef.current === key) setFileId(null);
      } finally {
        if (fetchKeyRef.current === key) setLoading(false);
      }
    })();
  }, [sourceId, type, userId]);

  return { fileId, loading };
}

/** Fetches the user_credentials row matching credentialId. The /api/credentials
 *  endpoint is GET-all-filtered (no GET-by-id), so we filter by serviceType to
 *  keep the response small and find by id locally. Auth via X-User-Id header. */
function useCredentialDetails(credentialId: string | undefined, serviceType: string | undefined, userId: string): {
  credential: CredentialRecord | null;
  loading: boolean;
  error: string | null;
} {
  const [credential, setCredential] = useState<CredentialRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!credentialId || !userId) {
      setCredential(null); setError(null); setLoading(false);
      return;
    }
    const cId = credentialId;
    fetchIdRef.current = cId;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const url = serviceType
          ? `/api/credentials?serviceType=${encodeURIComponent(serviceType)}`
          : `/api/credentials`;
        const res = await fetch(url, { });
        if (fetchIdRef.current !== cId) return;
        if (!res.ok) { setError('Failed to load credential'); return; }
        const json = await res.json();
        if (fetchIdRef.current !== cId) return;
        const match = (json.data || []).find((c: any) => c.id === cId);
        if (!match) { setError('Credential not found'); return; }
        setCredential({
          id: match.id,
          service_type: match.service_type,
          credential_type: match.credential_type ?? null,
          created_at: match.created_at ?? null,
          updated_at: match.updated_at ?? null,
        });
      } catch {
        if (fetchIdRef.current === cId) setError('Failed to load credential');
      } finally {
        if (fetchIdRef.current === cId) setLoading(false);
      }
    })();
  }, [credentialId, serviceType, userId]);

  return { credential, loading, error };
}

/** Camino Z: fetches a sync file (project_files type='sync') by id from
 *  /api/projects?scope=files_by_ids. Returns the full row including the rich
 *  metadata (selectedTables, syncConfig, outputFolder, lastFullSync, etc.).
 *  Same fetchIdRef pattern as the other detail hooks to guard against stale
 *  responses when the user clicks across artifacts. */
interface SyncFileRecord {
  id: string;
  name: string;
  type: string;
  project_id: string | null;
  parent_id: string | null;
  source_id: string | null;
  metadata: Record<string, any> | null;
  created_at: string | null;
  updated_at: string | null;
}

function useSyncFileDetails(syncFileId: string | undefined, userId: string): {
  syncFile: SyncFileRecord | null;
  loading: boolean;
  error: string | null;
} {
  const [syncFile, setSyncFile] = useState<SyncFileRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!syncFileId || !userId) {
      setSyncFile(null); setError(null); setLoading(false);
      return;
    }
    const sId = syncFileId;
    fetchIdRef.current = sId;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch(
          `/api/projects?scope=files_by_ids&userId=${encodeURIComponent(userId)}&ids=${encodeURIComponent(sId)}`
        );
        if (fetchIdRef.current !== sId) return;
        if (!res.ok) { setError('Failed to load sync'); return; }
        const data = await res.json();
        if (fetchIdRef.current !== sId) return;
        const file = (data.files || [])[0];
        if (!file) { setError('Sync not found'); return; }
        setSyncFile({
          id: file.id,
          name: file.name,
          type: file.type,
          project_id: file.project_id ?? null,
          parent_id: file.parent_id ?? null,
          source_id: file.source_id ?? null,
          metadata: file.metadata ?? null,
          created_at: file.created_at ?? null,
          updated_at: file.updated_at ?? null,
        });
      } catch {
        if (fetchIdRef.current === sId) setError('Failed to load sync');
      } finally {
        if (fetchIdRef.current === sId) setLoading(false);
      }
    })();
  }, [syncFileId, userId]);

  return { syncFile, loading, error };
}

/** Generic project_files detail hook — used for training_run, trained_model,
 *  and graph artifacts. All three are rows in `project_files` fetched via
 *  the same `files_by_ids` scope that useSyncFileDetails uses. */
interface ProjectFileDetails {
  id: string;
  name: string;
  type: string;
  source_id: string | null;
  metadata: Record<string, any> | null;
  created_at: string | null;
  updated_at: string | null;
  project_id: string | null;
}

function useProjectFileDetails(fileId: string | undefined, userId: string): {
  file: ProjectFileDetails | null;
  loading: boolean;
  error: string | null;
} {
  const [file, setFile] = useState<ProjectFileDetails | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!fileId || !userId) {
      setFile(null); setError(null); setLoading(false);
      return;
    }
    const fId = fileId;
    fetchIdRef.current = fId;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch(
          `/api/projects?scope=files_by_ids&userId=${encodeURIComponent(userId)}&ids=${encodeURIComponent(fId)}`
        );
        if (fetchIdRef.current !== fId) return;
        if (!res.ok) { setError('Failed to load file'); return; }
        const data = await res.json();
        if (fetchIdRef.current !== fId) return;
        const f = (data.files || [])[0];
        if (!f) { setError('File not found'); return; }
        setFile({
          id: f.id,
          name: f.name,
          type: f.type,
          source_id: f.source_id ?? null,
          metadata: f.metadata ?? null,
          created_at: f.created_at ?? null,
          updated_at: f.updated_at ?? null,
          project_id: f.project_id ?? null,
        });
      } catch {
        if (fetchIdRef.current === fId) setError('Failed to load file');
      } finally {
        if (fetchIdRef.current === fId) setLoading(false);
      }
    })();
  }, [fileId, userId]);

  return { file, loading, error };
}

/** Fetches the `graphs` satellite row for a graph artifact. The satellite
 *  holds the real canvas state (node/edge counts), bound credential, service,
 *  start_mode, and the authoritative updated_at timestamp. */
interface GraphRecord {
  id: string;
  file_id: string;
  credential_id: string | null;
  service: string | null;
  start_mode: 'manual' | 'schema' | 'ai' | null;
  state: { nodes?: any[]; edges?: any[]; viewport?: { x: number; y: number; zoom: number } } | null;
  config: Record<string, any> | null;
  created_at: string | null;
  updated_at: string | null;
}

function useGraphDetails(fileId: string | undefined, userId: string): {
  graph: GraphRecord | null;
  loading: boolean;
  error: string | null;
} {
  const [graph, setGraph] = useState<GraphRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!fileId || !userId) {
      setGraph(null); setError(null); setLoading(false);
      return;
    }
    const fId = fileId;
    fetchIdRef.current = fId;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch(
          `/api/graphs?&fileId=${encodeURIComponent(fId)}`
        );
        if (fetchIdRef.current !== fId) return;
        if (!res.ok) { setError('Failed to load graph'); return; }
        const data = await res.json();
        if (fetchIdRef.current !== fId) return;
        const g = data.graph;
        if (!g) { setGraph(null); return; } // Not yet created — normal for fresh graphs
        setGraph({
          id: g.id,
          file_id: g.file_id,
          credential_id: g.credential_id ?? null,
          service: g.service ?? null,
          start_mode: g.start_mode ?? null,
          state: g.state ?? null,
          config: g.config ?? null,
          created_at: g.created_at ?? null,
          updated_at: g.updated_at ?? null,
        });
      } catch {
        if (fetchIdRef.current === fId) setError('Failed to load graph');
      } finally {
        if (fetchIdRef.current === fId) setLoading(false);
      }
    })();
  }, [fileId, userId]);

  return { graph, loading, error };
}

// ─────────────────────────────────────────────────────────────────
// ActionType record + hook
// ─────────────────────────────────────────────────────────────────

type ActionTypeKind = 'object' | 'link' | 'connector' | 'function' | 'webhook' | 'interface' | 'notification';
type ActionTypeContract = 'reciprocal' | 'inbound' | 'outbound' | 'stepped';

interface ActionTypeRecord {
  id: string;
  name: string;
  description: string | null;
  kind: ActionTypeKind;
  operation: string;
  contract: ActionTypeContract | null;
  status: 'active' | 'draft' | 'archived' | null;
  icon: string | null;
  color: string | null;
  target_object_type_id: string | null;
  target_link_type_id: string | null;
  target_object_type: { id: string; name: string; color: string | null; icon: string | null; status: string | null } | null;
  target_link_type: { id: string; name: string } | null;
  config: Record<string, any> | null;
  submission: { mode?: string; roles?: string[]; userIds?: string[] } | null;
  created_at: string | null;
  updated_at: string | null;
}

function useActionTypeDetails(actionTypeId: string | undefined, userId: string): {
  actionType: ActionTypeRecord | null;
  loading: boolean;
  error: string | null;
} {
  const [actionType, setActionType] = useState<ActionTypeRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!actionTypeId || !userId) {
      setActionType(null); setError(null); setLoading(false);
      return;
    }
    const atId = actionTypeId;
    fetchIdRef.current = atId;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch(`/api/actiontypes?id=${encodeURIComponent(atId)}`);
        if (fetchIdRef.current !== atId) return;
        if (!res.ok) { setError('Failed to load action type'); return; }
        const json = await res.json();
        if (fetchIdRef.current !== atId) return;
        if (!json.actionType) { setError('Action type not found'); return; }
        setActionType(json.actionType as ActionTypeRecord);
      } catch {
        if (fetchIdRef.current === atId) setError('Failed to load action type');
      } finally {
        if (fetchIdRef.current === atId) setLoading(false);
      }
    })();
  }, [actionTypeId, userId]);

  return { actionType, loading, error };
}

/** Fetches a link_type by id via /api/model?scope=all_link_types (which already
 *  hydrates source_type + target_type with name/color/icon). The endpoint
 *  returns all link types for the user — we filter locally by id. */
function useLinkTypeDetails(linkTypeId: string | undefined, userId: string): {
  linkType: LinkTypeRecord | null;
  loading: boolean;
  error: string | null;
} {
  const [linkType, setLinkType] = useState<LinkTypeRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!linkTypeId || !userId) {
      setLinkType(null); setError(null); setLoading(false);
      return;
    }
    const ltId = linkTypeId;
    fetchIdRef.current = ltId;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await fetch(`/api/model?scope=all_link_types)}`);
        if (fetchIdRef.current !== ltId) return;
        if (!res.ok) { setError('Failed to load link type'); return; }
        const json = await res.json();
        if (fetchIdRef.current !== ltId) return;
        const match = (json.linkTypes || []).find((l: any) => l.id === ltId);
        if (!match) { setError('Link type not found'); return; }
        setLinkType({
          id: match.id,
          name: match.name,
          display_name: match.display_name ?? null,
          description: match.description ?? null,
          cardinality: match.cardinality ?? null,
          foreign_key_column: match.foreign_key_column ?? null,
          source_type_id: match.source_type_id ?? null,
          target_type_id: match.target_type_id ?? null,
          source_type: match.source_type ?? null,
          target_type: match.target_type ?? null,
          created_at: match.created_at ?? null,
          metadata: match.metadata ?? null,
        });
      } catch {
        if (fetchIdRef.current === ltId) setError('Failed to load link type');
      } finally {
        if (fetchIdRef.current === ltId) setLoading(false);
      }
    })();
  }, [linkTypeId, userId]);

  return { linkType, loading, error };
}

// ─────────────────────────────────────────────────────────────────
// SelectionPanel — details for the currently selected node
// ─────────────────────────────────────────────────────────────────
function SelectionPanel({ node, userId, onDismiss, onMaterialize }: { node: GraphNode; userId: string; onDismiss?: () => void; onMaterialize?: () => void }) {
  const [detailTab, setDetailTab] = useState<SelectionDetailTab>('properties');
  const [filter, setFilter] = useState('');
  const [clusterTip, setClusterTip] = useState(false);
  const clusterIconRef = useRef<HTMLSpanElement>(null);

  // Cluster section toggles
  const [propertiesExpanded, setPropertiesExpanded] = useState(true);
  const [linkTypesExpanded, setLinkTypesExpanded] = useState(true);
  const [objectsExpanded, setObjectsExpanded] = useState(false);

  // Real schema + link types fetched from /api/model — driven by the shared hook.
  const { schema: clusterSchema, links: clusterLinks, loading: clusterLoading, error: clusterError } =
    useObjectTypeDetails(node.isCluster ? node.objectTypeId : undefined, userId, false);

  // Reset section toggles + filter whenever a different cluster is selected
  useEffect(() => {
    setPropertiesExpanded(true);
    setLinkTypesExpanded(true);
    setObjectsExpanded(false);
    setFilter('');
  }, [node.id]);

  if (node.isPending) {
    return (<>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px 8px' }}>
        <div style={{ width: 36, height: 36, borderRadius: 8, background: '#fef3c7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, border: '1.5px dashed #d97706' }}><span style={{ fontSize: 18, color: '#d97706', fontWeight: 700 }}>?</span></div>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600, color: '#92400e', fontStyle: 'italic' }}>{node.label}</div><div style={{ fontSize: 10.5, color: '#d97706' }}>Pending · {node.objectTypeName || 'Unknown type'}</div></div>
      </div>
      <div style={{ padding: '8px 12px', margin: '4px 12px', borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a' }}><div style={{ fontSize: 11, fontWeight: 600, color: '#92400e', marginBottom: 4 }}>⏳ Pending Link Target</div><div style={{ fontSize: 11, color: '#a16207', lineHeight: 1.5 }}>This entity was detected by AI during extraction but hasn&apos;t been materialized as a real object yet.</div></div>
      <div style={{ padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
        <button onClick={onDismiss} style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid #fca5a5', background: '#fef2f2', color: '#dc2626', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4l8 8M12 4l-8 8" /></svg>Dismiss pending link</button>
        <button onClick={onMaterialize} style={{ width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid #2d72d2', background: 'rgba(45,114,210,0.06)', color: '#2d72d2', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="8" cy="8" r="6" /><path d="M8 5.5v5M5.5 8h5" /></svg>Materialize as object</button>
      </div>
    </>);
  }

  if (node.isCluster) {
    const objs = node.clusterObjects || [];
    type SchemaRow = { key: string; value: string; isPk: boolean; isTitle: boolean };
    const schemaRows: SchemaRow[] = (clusterSchema || []).map(p => {
      const role = p.role;
      const isPk = role === 'primary' || role === 'pk' || role === 'both';
      const isTitle = role === 'title' || role === 'both';
      return {
        key: p.display_name || p.column_name,
        value: p.data_type || 'text',
        isPk,
        isTitle,
      };
    });
    // PK and title rise to the top so they're always visible at a glance.
    const sortedSchema = [...schemaRows].sort((a, b) => {
      const ra = a.isPk ? 0 : a.isTitle ? 1 : 2;
      const rb = b.isPk ? 0 : b.isTitle ? 1 : 2;
      return ra - rb;
    });
    const filteredSchema = sortedSchema;

    return (<>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px 8px' }}>
        <div style={{ width: 36, height: 36, borderRadius: 8, background: `${resolveColor(node.color)}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{renderIconByName(node.icon || 'cube', 20, node.color)}</div>
        <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)' }}>{node.objectTypeName}</div><div style={{ fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>{node.objectCount ?? objs.length} objects</div></div>
        <span ref={clusterIconRef} style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', flexShrink: 0 }} onMouseEnter={() => setClusterTip(true)} onMouseLeave={() => setClusterTip(false)}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="9.5" fill="#4b83f0" /><text x="10" y="14.5" textAnchor="middle" fontSize="13" fontWeight="700" fontFamily="serif" fill="#ffffff">i</text></svg>
        </span>
        {clusterTip && clusterIconRef.current && createPortal(
          (() => { const r = clusterIconRef.current!.getBoundingClientRect(); return (
            <div style={{ position: 'fixed', left: r.left + r.width / 2, top: r.bottom + 8, transform: 'translateX(-50%)', width: 280, padding: '7px 14px', borderRadius: 6, background: '#1b1f23', color: '#e6edf3', fontSize: 11.5, fontWeight: 500, lineHeight: 1.5, pointerEvents: 'none', zIndex: 10001, boxShadow: '0 4px 16px rgba(0,0,0,0.3)', whiteSpace: 'normal' }}>
              Object Type Cluster — represents all &quot;{node.objectTypeName}&quot; objects. Expand to see them individually.
              <div style={{ position: 'absolute', top: -5, left: '50%', transform: 'translateX(-50%)', width: 0, height: 0, borderLeft: '5px solid transparent', borderRight: '5px solid transparent', borderBottom: '5px solid #1b1f23' }} />
            </div>
          ); })(),
          document.body
        )}
      </div>

      {clusterLoading && (
        <div style={{ padding: '12px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
          <div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />
          Loading schema…
        </div>
      )}
      {clusterError && (
        <div style={{ padding: '8px 12px', fontSize: 11.5, color: '#dc2626' }}>{clusterError}</div>
      )}

      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 12px 12px' }}>
        {/* ── Properties section ─────────────────────────────────────── */}
        <CollapsibleHeader
          label="Properties"
          count={clusterSchema?.length}
          expanded={propertiesExpanded}
          onToggle={() => setPropertiesExpanded(p => !p)}
        />
        {propertiesExpanded && !clusterLoading && !clusterError && (
          <div style={{ paddingLeft: 14, paddingTop: 4 }}>
            {filteredSchema.length === 0 && (
              <div style={{ padding: '4px 0', fontSize: 11.5, color: 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: 'italic' }}>
                No properties defined
              </div>
            )}
            {filteredSchema.map(({ key, value, isPk, isTitle }) => (
              <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, flex: 1 }}>
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}
                  </span>
                  {isPk && (
                    <span title="Primary key" style={{ flexShrink: 0, fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 3, background: 'rgba(45,114,210,0.12)', color: '#2d72d2', letterSpacing: 0.3 }}>PK</span>
                  )}
                  {isTitle && (
                    <span title="Title" style={{ flexShrink: 0, fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 3, background: 'rgba(217,119,6,0.12)', color: '#b45309', letterSpacing: 0.3 }}>TITLE</span>
                  )}
                </span>
                <span style={{ color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right', flexShrink: 0 }}>
                  {value}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* ── Link types section ─────────────────────────────────────── */}
        <div style={{ marginTop: 10 }}>
          <CollapsibleHeader
            label="Link types"
            count={clusterLinks?.length}
            expanded={linkTypesExpanded}
            onToggle={() => setLinkTypesExpanded(p => !p)}
          />
          {linkTypesExpanded && !clusterLoading && !clusterError && (
            <div style={{ paddingLeft: 14 }}>
              {(!clusterLinks || clusterLinks.length === 0) && (
                <div style={{ padding: '4px 0', fontSize: 11.5, color: 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: 'italic' }}>
                  No link types
                </div>
              )}
              {clusterLinks && clusterLinks.map(lt => {
                const isOutgoing = lt.source_type_id === node.objectTypeId;
                const otherType = isOutgoing ? lt.target_type : lt.source_type;
                const label = lt.display_name || lt.name;
                return (
                  <div key={lt.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                    <span title={isOutgoing ? 'Outgoing' : 'Incoming'} style={{ flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 12, fontWeight: 700 }}>
                      {isOutgoing ? '→' : '←'}
                    </span>
                    <span style={{ flex: 1, minWidth: 0, color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {label}
                    </span>
                    {otherType && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, maxWidth: '50%' }}>
                        <span style={{ width: 14, height: 14, borderRadius: 3, background: `${resolveColor(otherType.color)}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          {renderIconByName(otherType.icon || 'cube', 9, otherType.color)}
                        </span>
                        <span style={{ color: 'var(--ws-text-secondary, #57606a)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {otherType.name}
                        </span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ── Objects section (collapsed by default) ─────────────────── */}
        <div style={{ marginTop: 10 }}>
          <CollapsibleHeader
            label="Objects"
            count={objs.length}
            expanded={objectsExpanded}
            onToggle={() => setObjectsExpanded(p => !p)}
          />
          {objectsExpanded && (
            <div style={{ paddingLeft: 14 }}>
              {objs.slice(0, 50).map(o => (
                <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <div style={{ width: 6, height: 6, borderRadius: 2, background: resolveColor(node.color), flexShrink: 0 }} />
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name || o.primary_key}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>);
  }

  const props = Object.entries(node.properties || {}).filter(([k]) => !HIDDEN_KEYS.has(k.toLowerCase().replace(/ /g, '_'))).sort(([a], [b]) => a.localeCompare(b));
  const filtered = filter ? props.filter(([k, v]) => k.toLowerCase().includes(filter.toLowerCase()) || String(v).toLowerCase().includes(filter.toLowerCase())) : props;

  return (<>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 12px 8px' }}>
      <div style={{ width: 36, height: 36, borderRadius: 8, background: `${resolveColor(node.color)}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{renderIconByName(node.icon || 'cube', 20, node.color)}</div>
      <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)' }}>{node.label}</div><div style={{ fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>&quot;{node.objectTypeName}&quot;</div></div>
    </div>
    <div style={{ display: 'flex', gap: 0, padding: '0 12px', borderBottom: '1px solid var(--ws-border, #e5e7eb)' }}>
      {(['properties', 'series', 'events'] as SelectionDetailTab[]).map(tab => (<button key={tab} onClick={() => setDetailTab(tab)} style={{ padding: '6px 10px', fontSize: 12, fontWeight: detailTab === tab ? 600 : 400, color: detailTab === tab ? '#2d72d2' : 'var(--ws-text-tertiary, #8b949e)', borderTop: 'none', borderLeft: 'none', borderRight: 'none', borderBottomWidth: 2, borderBottomStyle: 'solid', borderBottomColor: detailTab === tab ? '#2d72d2' : 'transparent', background: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>{tab.charAt(0).toUpperCase() + tab.slice(1)}{tab === 'events' && <span style={{ fontSize: 10, marginLeft: 4, color: 'var(--ws-text-tertiary, #8b949e)' }}>0</span>}</button>))}
    </div>
    <div style={{ padding: '8px 12px' }}><input placeholder="Filter…" value={filter} onChange={e => setFilter(e.target.value)} style={{ width: '100%', padding: '6px 10px', borderRadius: 6, border: '1px solid var(--ws-border, #e5e7eb)', fontSize: 12, fontFamily: 'inherit', outline: 'none', background: 'var(--ws-bg-elevated, #fff)', color: 'var(--ws-text, #1d1d1f)', boxSizing: 'border-box' }} /></div>
    {detailTab === 'properties' && (<div style={{ flex: 1, overflowY: 'auto', padding: '0 12px' }}>{filtered.map(([key, val]) => (<div key={key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}><span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, maxWidth: '45%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}</span><span style={{ color: val != null && val !== '' ? 'var(--ws-text-secondary, #57606a)' : 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: val != null && val !== '' ? 'normal' : 'italic', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right' }}>{val != null && val !== '' ? String(val) : 'No value'}</span></div>))}</div>)}
    {detailTab === 'series' && <div style={{ padding: '30px 12px', textAlign: 'center', fontSize: 12, color: 'var(--ws-text-quaternary, #c9d1d9)' }}>No series data</div>}
    {detailTab === 'events' && <div style={{ padding: '30px 12px', textAlign: 'center', fontSize: 12, color: 'var(--ws-text-quaternary, #c9d1d9)' }}>No events</div>}
  </>);
}

// ─────────────────────────────────────────────────────────────────
// ArtifactPanel — selection details for a LineageNode (lineage artifact)
// Object types render the same Properties / Link types / Objects sections
// as the cluster panel, plus a real-time "Connected on canvas" section
// computed live from lineageNodes + lineageEdges.
// ─────────────────────────────────────────────────────────────────
function ArtifactPanel({ node, userId, lineageNodes, lineageEdges, onSelectArtifact }: {
  node: LineageNode;
  userId: string;
  lineageNodes: LineageNode[];
  lineageEdges: LineageEdge[];
  onSelectArtifact: (id: string) => void;
}) {
  const isObjectType = node.type === 'object_type';
  const isDataset = node.type === 'dataset';
  const isCredential = node.type === 'credential';
  const isLinkType = node.type === 'link_type';
  const isSync = node.type === 'sync';
  const isTrainingRun = node.type === 'training_run';
  const isTrainedModel = node.type === 'trained_model';
  const isGraph = node.type === 'graph';
  const isActionType = node.type === 'action_type';
  const objectTypeId = isObjectType ? (node.metadata?.objectTypeId as string | undefined) : undefined;
  // LineageNode ids are prefixed with `la-` (see GraphEditor.expandArtifact:1617).
  // The real source uuid is preserved in metadata._sourceItemId.
  const datasetId = isDataset ? (node.metadata?._sourceItemId as string | undefined) : undefined;
  const credentialId = isCredential
    ? ((node.metadata?._sourceItemId || node.metadata?.credentialId) as string | undefined)
    : undefined;
  const credServiceType = isCredential
    ? ((node.metadata?.service_type || node.metadata?.serviceType) as string | undefined)
    : undefined;
  const integration: IntegrationDefinition | undefined = credServiceType
    ? IntegrationRegistry.getById(credServiceType)
    : undefined;
  const linkTypeId = isLinkType ? (node.metadata?._sourceItemId as string | undefined) : undefined;
  const syncFileId = isSync ? (node.metadata?._sourceItemId as string | undefined) : undefined;
  const actionTypeId = isActionType ? (node.metadata?._sourceItemId as string | undefined) : undefined;

  // Section toggles
  const [propertiesExpanded, setPropertiesExpanded] = useState(true);
  const [linkTypesExpanded, setLinkTypesExpanded] = useState(true);
  const [objectsExpanded, setObjectsExpanded] = useState(false);
  const [connectionsExpanded, setConnectionsExpanded] = useState(true);
  const [aboutExpanded, setAboutExpanded] = useState(true);
  const [columnsExpanded, setColumnsExpanded] = useState(false);
  const [tablesExpanded, setTablesExpanded] = useState(true);
  const [ridCopied, setRidCopied] = useState(false);

  // Reset toggles whenever a different artifact is selected
  useEffect(() => {
    setPropertiesExpanded(true);
    setLinkTypesExpanded(true);
    setObjectsExpanded(false);
    setConnectionsExpanded(true);
    setAboutExpanded(true);
    setColumnsExpanded(false);
    setTablesExpanded(true);
    setRidCopied(false);
  }, [node.id]);

  const { schema, links, objects, loading, error } = useObjectTypeDetails(objectTypeId, userId, isObjectType);
  const { dataset, loading: datasetLoading, error: datasetError } = useDatasetDetails(datasetId, userId);
  // Dataset node location = the Warehouse coordinate (catalog.schema) ONLY.
  // The legacy Files path is deliberately NOT resolved here — a dataset lives in
  // the Warehouse (catalog.schema.table); resolving the old project/folder path
  // too would flash the stale Files location before this replaces it.
  const { catalog: whCatalog, schema: whSchema, loading: whLocLoading } = useWarehouseLocation(dataset?.schema_id);
  const { credential, loading: credentialLoading, error: credentialError } =
    useCredentialDetails(credentialId, credServiceType, userId);
  const { linkType, loading: linkTypeLoading, error: linkTypeError } =
    useLinkTypeDetails(linkTypeId, userId);
  const { syncFile, loading: syncLoading, error: syncError } =
    useSyncFileDetails(syncFileId, userId);
  const { actionType, loading: actionTypeLoading, error: actionTypeError } =
    useActionTypeDetails(actionTypeId, userId);
  // training_run / trained_model / graph — all project_files rows
  const pfFileId = (isTrainingRun || isTrainedModel || isGraph)
    ? (node.metadata?._sourceItemId as string | undefined)
    : undefined;
  const { file: pfFile, loading: pfLoading, error: pfError } =
    useProjectFileDetails(pfFileId, userId);
  // Graph satellite row — real canvas state, bound credential, start mode
  const graphFileId = isGraph ? pfFileId : undefined;
  const { graph: graphRecord, loading: graphLoading, error: graphError } =
    useGraphDetails(graphFileId, userId);
  // Location for project_files-based artifacts (training_run / trained_model / graph)
  const { path: pfLocation, projectId: pfLocProjectId, parentFolderId: pfLocParentId } =
    useFileLocation(pfFileId || null, userId);
  // Location for action_type artifacts — resolved via the project_files mirror
  // row (source_id = action_type.id, type = 'action_type').
  const { fileId: actionTypeFileId } = useFileIdBySource(actionTypeId || null, 'action_type', userId);
  const { path: actionTypeLocation, projectId: atLocProjectId, parentFolderId: atLocParentId } =
    useFileLocation(actionTypeFileId, userId);
  const { navigateTo } = useWorkspace();
  const router = useRouter();
  const slug = useWorkspaceSlug();
  // Warehouse location for a dataset node: the `catalog.schema` coordinate,
  // clicking deep-links into the Warehouse app with the dataset selected.
  const warehouseCoord = whCatalog && whSchema ? `${whCatalog}.${whSchema}` : null;
  const openWarehouseLocation = dataset?.id
    ? () => router.push(buildWorkspacePath(slug, `/warehouse?selectedItemId=${encodeURIComponent(dataset.id)}`))
    : null;
  const openPfLocation = pfLocProjectId
    ? () => navigateTo({
        type: 'files',
        label: 'Files',
        deepState: { projectId: pfLocProjectId, ...(pfLocParentId ? { parentId: pfLocParentId } : {}) },
      })
    : null;
  const openInDataConnection = (credentialId && credServiceType)
    ? () => {
        prepareIntegrationsDeepLink({
          activeView: 'source-detail',
          integrationId: credServiceType,
          credentialId: credentialId,
        });
        navigateTo({ id: 'integrations', type: 'integrations', label: 'Data Gateway' });
      }
    : null;
  const openInModelManager = linkTypeId
    ? () => navigateTo({
        id: 'model',
        type: 'model',
        label: 'Ontology Manager',
        deepState: { linkTypeId },
      })
    : null;
  const openInActionTypeDetail = actionTypeId
    ? () => navigateTo({
        id: 'model',
        type: 'model',
        label: 'Ontology Manager',
        deepState: { actionTypeId },
      })
    : null;
  const openActionTypeLocation = atLocProjectId
    ? () => navigateTo({
        type: 'files',
        label: 'Files',
        deepState: { projectId: atLocProjectId, ...(atLocParentId ? { parentId: atLocParentId } : {}) },
      })
    : null;

  // ── Camino Z: sync inspector helpers ──
  // Resolve everything from the freshly-fetched syncFile (preferred) and fall
  // back to the live node.metadata if the fetch hasn't returned yet. This way
  // the panel renders something useful immediately and upgrades when the row
  // arrives.
  const syncMeta: Record<string, any> = (syncFile?.metadata || node.metadata || {}) as Record<string, any>;
  const syncCredentialId = (syncMeta.credentialId || syncFile?.source_id || null) as string | null;
  const syncServiceType = (syncMeta.service || syncMeta.service_type || null) as string | null;
  const syncIntegration: IntegrationDefinition | undefined = syncServiceType
    ? IntegrationRegistry.getById(syncServiceType)
    : undefined;
  const syncOutputFolder = (syncMeta.outputFolder || null) as
    | { projectId?: string; folderId?: string | null; folderPath?: string; projectName?: string }
    | null;
  const syncSelectedTables: string[] = Array.isArray(syncMeta.selectedTables) ? syncMeta.selectedTables : [];
  const syncConfigByTable = (syncMeta.syncConfig || {}) as Record<string, { rowLimit?: number }>;
  const syncStats = (syncMeta.lastSyncStats || null) as
    | { strategy?: string; tablesProcessed?: number; tablesFailed?: number; rowsIngested?: number; freshnessWindowDays?: number }
    | null;
  const syncRunStatus: string =
    syncMeta.lastFullSync || syncMeta.lastIncrementalSync
      ? syncStats && (syncStats.tablesFailed ?? 0) > 0 && (syncStats.tablesProcessed ?? 0) === 0
        ? 'Failed'
        : syncStats && (syncStats.tablesFailed ?? 0) > 0
          ? 'Partial'
          : 'Succeeded'
      : 'Pending';
  const syncScheduleLabel: string =
    typeof syncMeta.adaptiveIntervalMinutes === 'number' && syncMeta.adaptiveIntervalMinutes > 0
      ? syncMeta.adaptiveIntervalMinutes >= 60
        ? `Every ${Math.round((syncMeta.adaptiveIntervalMinutes as number) / 60)} hr`
        : `Every ${syncMeta.adaptiveIntervalMinutes} min`
      : 'Manual';

  const openSyncOutputFolder = (isSync && syncOutputFolder?.projectId)
    ? () => navigateTo({
        type: 'files',
        label: 'Files',
        deepState: {
          projectId: syncOutputFolder.projectId!,
          ...(syncOutputFolder.folderId ? { parentId: syncOutputFolder.folderId } : {}),
        },
      })
    : null;

  // Schema rows (same shape used by the cluster panel — PK/Title rise to the top)
  type SchemaRow = { key: string; value: string; isPk: boolean; isTitle: boolean };
  const schemaRows: SchemaRow[] = (schema || []).map(p => {
    const role = p.role;
    const isPk = role === 'primary' || role === 'pk' || role === 'both';
    const isTitle = role === 'title' || role === 'both';
    return {
      key: p.display_name || p.column_name,
      value: p.data_type || 'text',
      isPk,
      isTitle,
    };
  });
  const filteredSchema = [...schemaRows].sort((a, b) => {
    const ra = a.isPk ? 0 : a.isTitle ? 1 : 2;
    const rb = b.isPk ? 0 : b.isTitle ? 1 : 2;
    return ra - rb;
  });

  // ── Real-time "Connected on canvas" — purely computed from props.
  // Only edges where the other endpoint is currently rendered as a lineage node.
  const lineageNodeById = new Map(lineageNodes.map(n => [n.id, n] as const));
  const connections = lineageEdges
    .map(e => {
      if (e.sourceId === node.id) {
        const other = lineageNodeById.get(e.targetId);
        return other ? { isOutgoing: true, other } : null;
      }
      if (e.targetId === node.id) {
        const other = lineageNodeById.get(e.sourceId);
        return other ? { isOutgoing: false, other } : null;
      }
      return null;
    })
    .filter((c): c is { isOutgoing: boolean; other: LineageNode } => c !== null);

  // For datasets: find the backed object_type from the live canvas state
  // (no extra API call — uses what's already loaded). Picks the first connection
  // that is an object_type lineage node.
  const backedObjectType: LineageNode | null = isDataset
    ? (connections.find(c => c.other.type === 'object_type')?.other ?? null)
    : null;

  const { icon: headerIcon, color: headerColor } = getLineageNodeDisplay(node);
  // Normalize service identifier so FileTypeIcon can resolve the brand logo.
  // Credential artifacts store it as service_type; FileTypeIcon expects service.
  const credentialMeta = isCredential
    ? { ...node.metadata, service: node.metadata?.service_type || node.metadata?.serviceType || node.metadata?.service }
    : undefined;

  return (<>
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 14px 10px' }}>
      <div style={{ width: 44, height: 44, borderRadius: 10, background: `${headerColor}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, border: `1px solid ${headerColor}33`, overflow: 'hidden' }}>
        <FileTypeIcon type={isCredential ? 'source' : node.type} metadata={credentialMeta || node.metadata} size={22} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.25 }}>
          {isCredential ? (integration?.name || node.name) : node.name}
        </div>
        <div style={{ fontSize: 11, color: headerColor, fontWeight: 500, textTransform: 'capitalize', marginTop: 2 }}>
          {isCredential ? 'Source' : node.type.replace(/_/g, ' ')}
        </div>
      </div>
    </div>

    {/* Link type → source/target object types chip (from API hydration) */}
    {isLinkType && linkType && (linkType.source_type || linkType.target_type) && (
      <div style={{ padding: '0 14px 8px', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {linkType.source_type && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 7px', borderRadius: 5, border: `1px solid ${linkType.source_type.color}44`, background: `${linkType.source_type.color}10`, maxWidth: '45%' }}>
            <span style={{ width: 12, height: 12, borderRadius: 3, background: `${linkType.source_type.color}22`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {renderIconByName(linkType.source_type.icon || 'cube', 8, linkType.source_type.color)}
            </span>
            <span style={{ fontSize: 11, fontWeight: 600, color: linkType.source_type.color, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {linkType.source_type.name}
            </span>
          </span>
        )}
        <span style={{ flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 13, fontWeight: 700 }}>→</span>
        {linkType.target_type && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 7px', borderRadius: 5, border: `1px solid ${linkType.target_type.color}44`, background: `${linkType.target_type.color}10`, maxWidth: '45%' }}>
            <span style={{ width: 12, height: 12, borderRadius: 3, background: `${linkType.target_type.color}22`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {renderIconByName(linkType.target_type.icon || 'cube', 8, linkType.target_type.color)}
            </span>
            <span style={{ fontSize: 11, fontWeight: 600, color: linkType.target_type.color, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {linkType.target_type.name}
            </span>
          </span>
        )}
      </div>
    )}

    {/* Action type → target object_type / link_type chip (from API hydration) */}
    {isActionType && actionType && (actionType.target_object_type || actionType.target_link_type) && (
      <div style={{ padding: '0 14px 8px', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>
          Target
        </span>
        {actionType.target_object_type && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 7px', borderRadius: 5, border: `1px solid ${actionType.target_object_type.color}44`, background: `${actionType.target_object_type.color}10`, maxWidth: '70%' }}>
            <span style={{ width: 12, height: 12, borderRadius: 3, background: `${actionType.target_object_type.color}22`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {renderIconByName(actionType.target_object_type.icon || 'cube', 8, actionType.target_object_type.color || '#E07B39')}
            </span>
            <span style={{ fontSize: 11, fontWeight: 600, color: actionType.target_object_type.color || '#E07B39', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {actionType.target_object_type.name}
            </span>
          </span>
        )}
        {actionType.target_link_type && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 7px', borderRadius: 5, border: '1px solid #2d72d244', background: 'rgba(45,114,210,0.06)', maxWidth: '70%' }}>
            <span style={{ width: 12, height: 12, borderRadius: 3, background: 'rgba(45,114,210,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {renderIconByName('link', 8, '#2d72d2')}
            </span>
            <span style={{ fontSize: 11, fontWeight: 600, color: '#2d72d2', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {actionType.target_link_type.name}
            </span>
          </span>
        )}
      </div>
    )}

    {/* Dataset → backed object_type chip (computed live from canvas state) */}
    {isDataset && backedObjectType && (() => {
      const display = getLineageNodeDisplay(backedObjectType);
      return (
        <div style={{ padding: '0 12px 8px' }}>
          <button
            onClick={() => onSelectArtifact(backedObjectType.id)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 8px', borderRadius: 6, border: `1px solid ${display.color}44`, background: `${display.color}10`, cursor: 'pointer', fontFamily: 'inherit', maxWidth: '100%' }}
            title="Open backed object type"
          >
            <span style={{ width: 14, height: 14, borderRadius: 3, background: `${display.color}22`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {renderIconByName(display.icon, 9, display.color)}
            </span>
            <span style={{ fontSize: 11, fontWeight: 600, color: display.color, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {backedObjectType.name}
            </span>
          </button>
        </div>
      );
    })()}

    {isObjectType && loading && (
      <div style={{ padding: '12px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
        <div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />
        Loading schema…
      </div>
    )}
    {isObjectType && error && (
      <div style={{ padding: '8px 12px', fontSize: 11.5, color: '#dc2626' }}>{error}</div>
    )}
    {isDataset && datasetLoading && (
      <div style={{ padding: '12px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
        <div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />
        Loading dataset…
      </div>
    )}
    {isDataset && datasetError && (
      <div style={{ padding: '8px 12px', fontSize: 11.5, color: '#dc2626' }}>{datasetError}</div>
    )}
    {isCredential && credentialLoading && (
      <div style={{ padding: '12px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
        <div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />
        Loading source…
      </div>
    )}
    {isCredential && credentialError && (
      <div style={{ padding: '8px 12px', fontSize: 11.5, color: '#dc2626' }}>{credentialError}</div>
    )}
    {isSync && syncLoading && (
      <div style={{ padding: '12px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
        <div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />
        Loading sync…
      </div>
    )}
    {isSync && syncError && (
      <div style={{ padding: '8px 12px', fontSize: 11.5, color: '#dc2626' }}>{syncError}</div>
    )}
    {isLinkType && linkTypeLoading && (
      <div style={{ padding: '12px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
        <div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />
        Loading link type…
      </div>
    )}
    {isLinkType && linkTypeError && (
      <div style={{ padding: '8px 12px', fontSize: 11.5, color: '#dc2626' }}>{linkTypeError}</div>
    )}
    {isActionType && actionTypeLoading && !actionType && (
      <div style={{ padding: '12px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
        <div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />
        Loading action type…
      </div>
    )}
    {isActionType && actionTypeError && (
      <div style={{ padding: '8px 12px', fontSize: 11.5, color: '#dc2626' }}>{actionTypeError}</div>
    )}
    {(isTrainingRun || isTrainedModel || isGraph) && (pfLoading || (isGraph && graphLoading)) && (
      <div style={{ padding: '12px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
        <div className={styles.spinner} style={{ width: 12, height: 12, borderWidth: 1.5 }} />
        Loading {node.type.replace(/_/g, ' ')}…
      </div>
    )}
    {(isTrainingRun || isTrainedModel || isGraph) && (pfError || (isGraph && graphError)) && (
      <div style={{ padding: '8px 12px', fontSize: 11.5, color: '#dc2626' }}>{pfError || graphError}</div>
    )}

    <div style={{ flex: 1, overflowY: 'auto', padding: '4px 12px 12px' }}>
      {/* ── Properties (object_type only) ────────────────────────── */}
      {isObjectType && (
        <>
          <CollapsibleHeader
            label="Properties"
            count={schema?.length}
            expanded={propertiesExpanded}
            onToggle={() => setPropertiesExpanded(p => !p)}
          />
          {propertiesExpanded && !loading && !error && (
            <div style={{ paddingLeft: 14, paddingTop: 4 }}>
              {filteredSchema.length === 0 && (
                <div style={{ padding: '4px 0', fontSize: 11.5, color: 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: 'italic' }}>
                  No properties defined
                </div>
              )}
              {filteredSchema.map(({ key, value, isPk, isTitle }) => (
                <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, flex: 1 }}>
                    <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}
                    </span>
                    {isPk && <span title="Primary key" style={{ flexShrink: 0, fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 3, background: 'rgba(45,114,210,0.12)', color: '#2d72d2', letterSpacing: 0.3 }}>PK</span>}
                    {isTitle && <span title="Title" style={{ flexShrink: 0, fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 3, background: 'rgba(217,119,6,0.12)', color: '#b45309', letterSpacing: 0.3 }}>TITLE</span>}
                  </span>
                  <span style={{ color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right', flexShrink: 0 }}>
                    {value}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* ── Link types (object_type only) ────────────────────────── */}
      {isObjectType && (
        <div style={{ marginTop: 10 }}>
          <CollapsibleHeader
            label="Link types"
            count={links?.length}
            expanded={linkTypesExpanded}
            onToggle={() => setLinkTypesExpanded(p => !p)}
          />
          {linkTypesExpanded && !loading && !error && (
            <div style={{ paddingLeft: 14 }}>
              {(!links || links.length === 0) && (
                <div style={{ padding: '4px 0', fontSize: 11.5, color: 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: 'italic' }}>No link types</div>
              )}
              {links && links.map(lt => {
                const isOutgoing = lt.source_type_id === objectTypeId;
                const otherType = isOutgoing ? lt.target_type : lt.source_type;
                const label = lt.display_name || lt.name;
                return (
                  <div key={lt.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                    <span title={isOutgoing ? 'Outgoing' : 'Incoming'} style={{ flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 12, fontWeight: 700 }}>
                      {isOutgoing ? '→' : '←'}
                    </span>
                    <span style={{ flex: 1, minWidth: 0, color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
                    {otherType && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0, maxWidth: '50%' }}>
                        <span style={{ width: 14, height: 14, borderRadius: 3, background: `${resolveColor(otherType.color)}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          {renderIconByName(otherType.icon || 'cube', 9, otherType.color)}
                        </span>
                        <span style={{ color: 'var(--ws-text-secondary, #57606a)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{otherType.name}</span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Objects (object_type only) ───────────────────────────── */}
      {isObjectType && (
        <div style={{ marginTop: 10 }}>
          <CollapsibleHeader
            label="Objects"
            count={objects?.length}
            expanded={objectsExpanded}
            onToggle={() => setObjectsExpanded(p => !p)}
          />
          {objectsExpanded && !loading && !error && (
            <div style={{ paddingLeft: 14 }}>
              {(!objects || objects.length === 0) && (
                <div style={{ padding: '4px 0', fontSize: 11.5, color: 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: 'italic' }}>No objects</div>
              )}
              {objects && objects.map(o => (
                <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <div style={{ width: 6, height: 6, borderRadius: 2, background: headerColor, flexShrink: 0 }} />
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name || o.primary_key || '(unnamed)'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── About (dataset only) ─────────────────────────────────── */}
      {isDataset && !datasetLoading && !datasetError && dataset && (
        <>
          <CollapsibleHeader
            label="About"
            expanded={aboutExpanded}
            onToggle={() => setAboutExpanded(p => !p)}
          />
          {aboutExpanded && (
            <div style={{ paddingLeft: 14, paddingTop: 4 }}>
              {([
                ['Service',  prettifyService(dataset.service)],
                ['Status',   dataset.status || '—'],
                ['Created',  formatDate(dataset.created_at)],
                ['Updated',  formatDate(dataset.updated_at)],
                ['Last sync', formatDate(dataset.last_sync_at)],
                ['Type',     'Dataset'],
                [
                  'Size',
                  [
                    dataset.column_count != null ? `${formatCount(dataset.column_count)} cols` : null,
                    dataset.row_count != null ? `${formatCount(dataset.row_count)} rows` : null,
                    dataset.size_bytes != null ? formatBytes(dataset.size_bytes) : null,
                  ].filter(Boolean).join(' · ') || '—',
                ],
              ] as [string, string][]).map(([key, value]) => (
                <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>{key}</span>
                  <span style={{ color: value === '—' ? 'var(--ws-text-quaternary, #c9d1d9)' : 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right', minWidth: 0 }}>
                    {value}
                  </span>
                </div>
              ))}
              {/* Location — the Warehouse coordinate `catalog.schema` ONLY (the
                  paradigm home of tabular data): a blue link that deep-links into
                  the Warehouse app with the dataset selected. No legacy Files path
                  — shows a subtle loading dash while the coordinate resolves. */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Location</span>
                {warehouseCoord && openWarehouseLocation ? (
                  <button
                    onClick={openWarehouseLocation}
                    title={`Open in the Warehouse\n${warehouseCoord}.${dataset.name || ''}`}
                    style={{ display: 'block', minWidth: 0, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11, color: '#2d72d2', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl', textAlign: 'left' }}
                    onMouseEnter={e => { e.currentTarget.style.textDecoration = 'underline'; }}
                    onMouseLeave={e => { e.currentTarget.style.textDecoration = 'none'; }}
                  >
                    {warehouseCoord}
                  </button>
                ) : whLocLoading ? (
                  <span style={{ color: 'var(--ws-text-quaternary, #c9d1d9)' }}>…</span>
                ) : (
                  <span style={{ color: 'var(--ws-text-quaternary, #c9d1d9)' }}>—</span>
                )}
              </div>
              {/* RID — separate so we can attach a copy button without breaking the table layout */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>RID</span>
                <button
                  onClick={() => {
                    navigator.clipboard?.writeText(dataset.id).then(() => {
                      setRidCopied(true);
                      setTimeout(() => setRidCopied(false), 1200);
                    }).catch(() => {});
                  }}
                  title={ridCopied ? 'Copied!' : 'Copy RID'}
                  style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '2px 6px', borderRadius: 4, border: '1px solid var(--ws-border, #e5e7eb)', background: ridCopied ? 'rgba(45,114,210,0.08)' : 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', fontFamily: 'inherit', minWidth: 0, maxWidth: '70%' }}
                >
                  <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 10, color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl' }}>
                    {dataset.id}
                  </span>
                  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke={ridCopied ? '#2d72d2' : 'currentColor'} strokeWidth="1.5" style={{ flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                    {ridCopied
                      ? <path d="M3 8l3.5 3.5L13 5" />
                      : <><rect x="5" y="5" width="8" height="8" rx="1.5" /><path d="M5 11H4a1 1 0 01-1-1V4a1 1 0 011-1h6a1 1 0 011 1v1" /></>
                    }
                  </svg>
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── Columns (dataset only) ───────────────────────────────── */}
      {isDataset && !datasetLoading && !datasetError && dataset && (
        <div style={{ marginTop: 10 }}>
          <CollapsibleHeader
            label="Columns"
            count={dataset.schema?.length}
            expanded={columnsExpanded}
            onToggle={() => setColumnsExpanded(p => !p)}
          />
          {columnsExpanded && (
            <div style={{ paddingLeft: 14, paddingTop: 4 }}>
              {(!dataset.schema || dataset.schema.length === 0) && (
                <div style={{ padding: '4px 0', fontSize: 11.5, color: 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: 'italic' }}>
                  No columns
                </div>
              )}
              {dataset.schema && dataset.schema.map(col => (
                <div key={col.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>
                    {col.name}
                  </span>
                  <span style={{ color: 'var(--ws-text-secondary, #57606a)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right', flexShrink: 0 }}>
                    {col.type ? normalizeDbType(col.type) : 'String'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── About (credential / data source only) ───────────────── */}
      {isCredential && !credentialLoading && !credentialError && (
        <>
          <CollapsibleHeader
            label="About"
            expanded={aboutExpanded}
            onToggle={() => setAboutExpanded(p => !p)}
          />
          {aboutExpanded && (
            <div style={{ paddingLeft: 14, paddingTop: 4 }}>
              {([
                ['Service',     integration?.name || credServiceType || '—'],
                ['Category',    integration?.category ? integration.category.charAt(0).toUpperCase() + integration.category.slice(1) : '—'],
                ['Type',        integration?.type ? prettifyService(integration.type) : '—'],
                ['Auth',        credential?.credential_type || integration?.credentialType || '—'],
                ['Created',     formatDate(credential?.created_at)],
                ['Updated',     formatDate(credential?.updated_at)],
              ] as [string, string][]).map(([key, value]) => (
                <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>{key}</span>
                  <span style={{ color: value === '—' ? 'var(--ws-text-quaternary, #c9d1d9)' : 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right', minWidth: 0 }}>
                    {value}
                  </span>
                </div>
              ))}
              {credentialId && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>RID</span>
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(credentialId).then(() => {
                        setRidCopied(true);
                        setTimeout(() => setRidCopied(false), 1200);
                      }).catch(() => {});
                    }}
                    title={ridCopied ? 'Copied!' : 'Copy RID'}
                    style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '2px 6px', borderRadius: 4, border: '1px solid var(--ws-border, #e5e7eb)', background: ridCopied ? 'rgba(45,114,210,0.08)' : 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', fontFamily: 'inherit', minWidth: 0, maxWidth: '70%' }}
                  >
                    <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 10, color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl' }}>
                      {credentialId}
                    </span>
                    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke={ridCopied ? '#2d72d2' : 'currentColor'} strokeWidth="1.5" style={{ flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                      {ridCopied
                        ? <path d="M3 8l3.5 3.5L13 5" />
                        : <><rect x="5" y="5" width="8" height="8" rx="1.5" /><path d="M5 11H4a1 1 0 01-1-1V4a1 1 0 011-1h6a1 1 0 011 1v1" /></>
                      }
                    </svg>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* CTA: deep-link into the source-detail view of Data Gateway */}
          {openInDataConnection && (
            <div style={{ marginTop: 10 }}>
              <button
                onClick={openInDataConnection}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid #2d72d2', background: 'rgba(45,114,210,0.06)', color: '#2d72d2', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', transition: 'background 0.12s' }}
                onMouseEnter={e => { e.currentTarget.style.background = 'rgba(45,114,210,0.12)'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'rgba(45,114,210,0.06)'; }}
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M10 3h3v3M13 3l-6 6M11 9v3.5a.5.5 0 01-.5.5H3.5a.5.5 0 01-.5-.5V5.5a.5.5 0 01.5-.5H7" />
                </svg>
                Open in Data Gateway
              </button>
            </div>
          )}
        </>
      )}

      {/* ── About (link type only) ───────────────────────────────── */}
      {isLinkType && !linkTypeLoading && !linkTypeError && linkType && (
        <>
          <CollapsibleHeader
            label="About"
            expanded={aboutExpanded}
            onToggle={() => setAboutExpanded(p => !p)}
          />
          {aboutExpanded && (
            <div style={{ paddingLeft: 14, paddingTop: 4 }}>
              {([
                ['Cardinality',  prettifyService(linkType.cardinality)],
                ['Slug',         linkType.name || '—'],
                ['Description',  linkType.description || '—'],
                ['Foreign key',  linkType.foreign_key_column || '—'],
                ['Auto-detected', linkType.metadata?.auto_detected === true ? 'Yes' : linkType.metadata?.auto_detected === false ? 'No' : '—'],
                ['Created',      formatDate(linkType.created_at)],
              ] as [string, string][]).map(([key, value]) => (
                <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>{key}</span>
                  <span style={{ color: value === '—' ? 'var(--ws-text-quaternary, #c9d1d9)' : 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right', minWidth: 0 }}>
                    {value}
                  </span>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>RID</span>
                <button
                  onClick={() => {
                    navigator.clipboard?.writeText(linkType.id).then(() => {
                      setRidCopied(true);
                      setTimeout(() => setRidCopied(false), 1200);
                    }).catch(() => {});
                  }}
                  title={ridCopied ? 'Copied!' : 'Copy RID'}
                  style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '2px 6px', borderRadius: 4, border: '1px solid var(--ws-border, #e5e7eb)', background: ridCopied ? 'rgba(45,114,210,0.08)' : 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', fontFamily: 'inherit', minWidth: 0, maxWidth: '70%' }}
                >
                  <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 10, color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl' }}>
                    {linkType.id}
                  </span>
                  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke={ridCopied ? '#2d72d2' : 'currentColor'} strokeWidth="1.5" style={{ flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                    {ridCopied
                      ? <path d="M3 8l3.5 3.5L13 5" />
                      : <><rect x="5" y="5" width="8" height="8" rx="1.5" /><path d="M5 11H4a1 1 0 01-1-1V4a1 1 0 011-1h6a1 1 0 011 1v1" /></>
                    }
                  </svg>
                </button>
              </div>
            </div>
          )}

          {/* CTA: deep-link into the link type detail in Model Manager */}
          {openInModelManager && (
            <div style={{ marginTop: 10 }}>
              <button
                onClick={openInModelManager}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid #2d72d2', background: 'rgba(45,114,210,0.06)', color: '#2d72d2', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', transition: 'background 0.12s' }}
                onMouseEnter={e => { e.currentTarget.style.background = 'rgba(45,114,210,0.12)'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'rgba(45,114,210,0.06)'; }}
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M10 3h3v3M13 3l-6 6M11 9v3.5a.5.5 0 01-.5.5H3.5a.5.5 0 01-.5-.5V5.5a.5.5 0 01.5-.5H7" />
                </svg>
                Open in Ontology Manager
              </button>
            </div>
          )}
        </>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          ACTION TYPE INSPECTOR
          Three kinds render here today (object / link / connector) —
          everything after About is kind-specific.
          ═══════════════════════════════════════════════════════════════ */}
      {isActionType && !actionTypeError && (() => {
        const at = actionType;
        // Fall back to node.metadata while the full record is still loading.
        const kind = (at?.kind ?? node.metadata?.kind) as ActionTypeKind | undefined;
        const operation = at?.operation ?? node.metadata?.operation ?? null;
        const contract = (at?.contract ?? node.metadata?.contract) as ActionTypeContract | null | undefined;
        const status = (at?.status ?? node.metadata?.status) as string | null | undefined;
        const description = at?.description || null;
        const configRows: any[] = Array.isArray(at?.config?.rows) ? at!.config!.rows : [];
        const sub = at?.submission || null;

        // Per-contract tone (mirrors ContractBadge's palette)
        const contractTone: Record<string, { bg: string; fg: string; label: string }> = {
          reciprocal: { bg: 'rgba(45,114,210,0.10)', fg: '#2d72d2', label: 'Two-way' },
          inbound:    { bg: 'rgba(45,134,89,0.10)',  fg: '#2D8659', label: 'Pull' },
          outbound:   { bg: 'rgba(224,123,57,0.10)', fg: '#E07B39', label: 'Send' },
          stepped:    { bg: 'rgba(132,94,247,0.10)', fg: '#845EF7', label: 'Stepped' },
        };
        const kindTone: Record<string, string> = {
          object: '#E07B39', link: '#2d72d2', connector: '#5c7080',
        };

        const describeMapping = (m: any): string => {
          if (!m || m.strategy === 'unmapped' || m.strategy == null) return 'Unmapped';
          if (m.strategy === 'static' && m.value != null) return `Static: ${String(m.value)}`;
          if (m.strategy === 'direct' && m.sourceField) return `→ ${m.sourceField}`;
          if (m.strategy === 'contextual' && m.contextKey) return `Context: ${m.contextKey}`;
          if (m.strategy === 'transformed') return 'Transform';
          if (m.strategy === 'computed') return 'Expression';
          if (m.strategy === 'parameter') return 'Parameter';
          if (m.strategy === 'unique_id') return 'Unique id';
          if (m.strategy === 'current_user') return 'Current user';
          if (m.strategy === 'property_ref' && m.propertyColumn) return `→ ${m.propertyColumn}`;
          return m.strategy || 'Mapped';
        };

        // Render a row inside Parameters / Input / Output
        const renderMappingRow = (r: any, i: number) => {
          const label = r.field?.name || r.propertyDisplayName || r.propertyColumn || r.field?.key || r.id || `row ${i + 1}`;
          const isPk = r.isPrimaryKey === true || r.field?.isPrimaryKey === true;
          const isTitle = r.isTitle === true;
          const required = r.field?.required === true;
          const mappingDesc = describeMapping(r.mapping);
          const unmapped = !r.mapping || r.mapping.strategy === 'unmapped' || r.mapping.strategy == null;
          return (
            <div key={r.id || i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, flex: 1 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {String(label)}
                </span>
                {required && <span style={{ flexShrink: 0, color: '#dc2626', fontWeight: 700 }}>*</span>}
                {isPk && <span title="Primary key" style={{ flexShrink: 0, fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 3, background: 'rgba(45,114,210,0.12)', color: '#2d72d2', letterSpacing: 0.3 }}>PK</span>}
                {isTitle && <span title="Title" style={{ flexShrink: 0, fontSize: 9, fontWeight: 700, padding: '1px 5px', borderRadius: 3, background: 'rgba(217,119,6,0.12)', color: '#b45309', letterSpacing: 0.3 }}>TITLE</span>}
              </span>
              <span style={{ color: unmapped ? 'var(--ws-text-quaternary, #c9d1d9)' : 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right', flexShrink: 0, fontStyle: unmapped ? 'italic' : 'normal', maxWidth: '55%' }}>
                {mappingDesc}
              </span>
            </div>
          );
        };

        // Connector rows are tagged with direction; object/link rows don't have it.
        const inputRows = kind === 'connector'
          ? configRows.filter(r => {
              const d = r.field?.direction;
              return d === 'input' || d === 'bidirectional' || d === undefined;
            })
          : configRows;
        const outputRows = kind === 'connector'
          ? configRows.filter(r => {
              const d = r.field?.direction;
              return d === 'output' || d === 'bidirectional';
            })
          : [];

        return (<>
          {/* ── About ─────────────────────────────────────────────── */}
          <CollapsibleHeader
            label="About"
            expanded={aboutExpanded}
            onToggle={() => setAboutExpanded(p => !p)}
          />
          {aboutExpanded && (
            <div style={{ paddingLeft: 14, paddingTop: 4 }}>
              {/* Kind row — colored badge */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Kind</span>
                {kind ? (
                  <span style={{ padding: '1px 6px', borderRadius: 3, background: `${kindTone[kind] || '#5c7080'}18`, color: kindTone[kind] || '#5c7080', fontSize: 10, fontWeight: 700, letterSpacing: 0.3, textTransform: 'uppercase' }}>
                    {kind}
                  </span>
                ) : <span style={{ color: 'var(--ws-text-quaternary, #c9d1d9)' }}>—</span>}
              </div>
              {/* Operation */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Operation</span>
                <span style={{ color: operation ? 'var(--ws-text-secondary, #57606a)' : 'var(--ws-text-quaternary, #c9d1d9)', fontFamily: operation ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : 'inherit', fontSize: operation ? 10.5 : 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {operation || '—'}
                </span>
              </div>
              {/* Contract */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Contract</span>
                {contract && contractTone[contract] ? (
                  <span style={{ padding: '1px 6px', borderRadius: 3, background: contractTone[contract].bg, color: contractTone[contract].fg, fontSize: 10, fontWeight: 700, letterSpacing: 0.3, textTransform: 'uppercase' }}>
                    {contractTone[contract].label}
                  </span>
                ) : <span style={{ color: 'var(--ws-text-quaternary, #c9d1d9)' }}>—</span>}
              </div>
              {/* Status */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Status</span>
                <span style={{ color: status === 'active' ? '#2D8659' : status === 'draft' ? '#E8A838' : status === 'archived' ? '#9ca3af' : 'var(--ws-text-quaternary, #c9d1d9)', fontSize: 11, fontWeight: 600, textTransform: 'capitalize' }}>
                  {status || '—'}
                </span>
              </div>
              {/* Description */}
              {description && (
                <div style={{ padding: '6px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <div style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, marginBottom: 3 }}>Description</div>
                  <div style={{ color: 'var(--ws-text-secondary, #57606a)', lineHeight: 1.4 }}>{description}</div>
                </div>
              )}
              {/* Created */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Created</span>
                <span style={{ color: at?.created_at ? 'var(--ws-text-secondary, #57606a)' : 'var(--ws-text-quaternary, #c9d1d9)' }}>
                  {formatDate(at?.created_at)}
                </span>
              </div>
              {/* Location — rtl truncation keeps the file name visible at the end */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Location</span>
                {actionTypeLocation && openActionTypeLocation ? (
                  <button
                    onClick={openActionTypeLocation}
                    title={`Open in Project & Files\n${actionTypeLocation}`}
                    style={{ display: 'block', minWidth: 0, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 11.5, color: '#2d72d2', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl', textAlign: 'left' }}
                    onMouseEnter={e => { e.currentTarget.style.textDecoration = 'underline'; }}
                    onMouseLeave={e => { e.currentTarget.style.textDecoration = 'none'; }}
                  >
                    {actionTypeLocation}
                  </button>
                ) : (
                  <span style={{ color: 'var(--ws-text-quaternary, #c9d1d9)' }}>—</span>
                )}
              </div>
            </div>
          )}

          {/* ── Kind-specific sections ────────────────────────────── */}

          {/* kind='object' → Parameters (skip for delete) */}
          {kind === 'object' && operation !== 'delete' && (
            <div style={{ marginTop: 10 }}>
              <CollapsibleHeader
                label="Parameters"
                count={configRows.length}
                expanded={propertiesExpanded}
                onToggle={() => setPropertiesExpanded(p => !p)}
              />
              {propertiesExpanded && (
                <div style={{ paddingLeft: 14, paddingTop: 4 }}>
                  {configRows.length === 0 ? (
                    <div style={{ padding: '4px 0', fontSize: 11.5, color: 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: 'italic' }}>
                      No parameters defined
                    </div>
                  ) : configRows.map(renderMappingRow)}
                  {/* pkMode for modify/upsert */}
                  {(operation === 'modify' || operation === 'modify_or_create') && at?.config?.pkMode && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', fontSize: 11.5 }}>
                      <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>PK mode</span>
                      <span style={{ color: 'var(--ws-text-secondary, #57606a)', textTransform: 'capitalize' }}>{String(at.config.pkMode)}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* kind='object' + delete → notice */}
          {kind === 'object' && operation === 'delete' && (
            <div style={{ marginTop: 10, paddingLeft: 14, paddingTop: 4, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)', fontStyle: 'italic', borderLeft: '2px solid var(--ws-border, #e5e7eb)' }}>
              Delete action — no parameters.
            </div>
          )}

          {/* kind='link' → operation-only notice (target lives in the chip above) */}
          {kind === 'link' && (
            <div style={{ marginTop: 10, paddingLeft: 14, paddingTop: 4, fontSize: 11.5, color: 'var(--ws-text-tertiary, #8b949e)', fontStyle: 'italic', borderLeft: '2px solid var(--ws-border, #e5e7eb)' }}>
              Link action — target link type shown above.
            </div>
          )}

          {/* kind='connector' → Service + Input + Output */}
          {kind === 'connector' && (
            <>
              <div style={{ marginTop: 10 }}>
                <CollapsibleHeader
                  label="Service"
                  expanded={aboutExpanded}
                  onToggle={() => setAboutExpanded(p => !p)}
                />
                {aboutExpanded && (
                  <div style={{ paddingLeft: 14, paddingTop: 4 }}>
                    {([
                      ['Service',  (at?.config?.service as string) || '—'],
                      ['Resource', (at?.config?.resource as string) || '—'],
                      ['Template', (at?.config?.templateVersion as string) || '—'],
                    ] as [string, string][]).map(([k, v]) => (
                      <div key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                        <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>{k}</span>
                        <span style={{ color: v === '—' ? 'var(--ws-text-quaternary, #c9d1d9)' : 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {v}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ marginTop: 10 }}>
                <CollapsibleHeader
                  label="Input mapping"
                  count={inputRows.length}
                  expanded={propertiesExpanded}
                  onToggle={() => setPropertiesExpanded(p => !p)}
                />
                {propertiesExpanded && (
                  <div style={{ paddingLeft: 14, paddingTop: 4 }}>
                    {inputRows.length === 0 ? (
                      <div style={{ padding: '4px 0', fontSize: 11.5, color: 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: 'italic' }}>No input fields</div>
                    ) : inputRows.map(renderMappingRow)}
                  </div>
                )}
              </div>

              {outputRows.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <CollapsibleHeader
                    label="Output mapping"
                    count={outputRows.length}
                    expanded={linkTypesExpanded}
                    onToggle={() => setLinkTypesExpanded(p => !p)}
                  />
                  {linkTypesExpanded && (
                    <div style={{ paddingLeft: 14, paddingTop: 4 }}>
                      {outputRows.map(renderMappingRow)}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* ── Submission ────────────────────────────────────────── */}
          {sub && (
            <div style={{ marginTop: 10 }}>
              <CollapsibleHeader
                label="Submission"
                expanded={connectionsExpanded}
                onToggle={() => setConnectionsExpanded(p => !p)}
              />
              {connectionsExpanded && (
                <div style={{ paddingLeft: 14, paddingTop: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                    <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Mode</span>
                    <span style={{ color: 'var(--ws-text-secondary, #57606a)', textTransform: 'capitalize' }}>
                      {sub.mode || 'organization'}
                    </span>
                  </div>
                  {sub.mode === 'roles' && Array.isArray(sub.roles) && sub.roles.length > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                      <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Roles</span>
                      <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        {sub.roles.map(r => (
                          <span key={r} style={{ padding: '1px 6px', borderRadius: 3, background: 'rgba(45,114,210,0.12)', color: '#2d72d2', fontSize: 10, fontWeight: 600, textTransform: 'capitalize' }}>
                            {r}
                          </span>
                        ))}
                      </span>
                    </div>
                  )}
                  {sub.mode === 'users' && Array.isArray(sub.userIds) && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                      <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Users</span>
                      <span style={{ color: 'var(--ws-text-secondary, #57606a)' }}>
                        {sub.userIds.length} {sub.userIds.length === 1 ? 'user' : 'users'}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── CTA: deep-link into Model Manager ────────────────── */}
          {openInActionTypeDetail && (
            <div style={{ marginTop: 10 }}>
              <button
                onClick={openInActionTypeDetail}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', padding: '8px 12px', borderRadius: 6, border: '1px solid #2d72d2', background: 'rgba(45,114,210,0.06)', color: '#2d72d2', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit', transition: 'background 0.12s' }}
                onMouseEnter={e => { e.currentTarget.style.background = 'rgba(45,114,210,0.12)'; }}
                onMouseLeave={e => { e.currentTarget.style.background = 'rgba(45,114,210,0.06)'; }}
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M10 3h3v3M13 3l-6 6M11 9v3.5a.5.5 0 01-.5.5H3.5a.5.5 0 01-.5-.5V5.5a.5.5 0 01.5-.5H7" />
                </svg>
                Open in Ontology Manager
              </button>
            </div>
          )}
        </>);
      })()}

      {/* ═══════════════════════════════════════════════════════════════
          SYNC INSPECTOR — Camino Z
          About + Tables + CTA. Renders even while syncFile is still
          loading by falling back to node.metadata for the fields it has.
          ═══════════════════════════════════════════════════════════════ */}
      {isSync && !syncError && (
        <>
          <CollapsibleHeader
            label="About"
            expanded={aboutExpanded}
            onToggle={() => setAboutExpanded(p => !p)}
          />
          {aboutExpanded && (
            <div style={{ paddingLeft: 14, paddingTop: 4 }}>
              {/* Service row — brand chip if integration resolves */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Source</span>
                {syncIntegration?.logo ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={syncIntegration.logo} alt="" width={14} height={14} style={{ objectFit: 'contain', flexShrink: 0 }} />
                    <span style={{ color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {syncIntegration.name}
                    </span>
                  </span>
                ) : (
                  <span style={{ color: syncServiceType ? 'var(--ws-text-secondary, #57606a)' : 'var(--ws-text-quaternary, #c9d1d9)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {prettifyService(syncServiceType)}
                  </span>
                )}
              </div>
              {([
                ['Status',               syncRunStatus],
                ['Schedule',             syncScheduleLabel],
                ['Created',              formatDate(syncMeta.createdAt || syncFile?.created_at)],
                ['Tables selected at',   formatDate(syncMeta.tablesSelectedAt)],
                ['Last full sync',       formatDate(syncMeta.lastFullSync)],
                ['Last incremental sync', formatDate(syncMeta.lastIncrementalSync)],
                ['Tables count',         syncSelectedTables.length > 0 ? String(syncSelectedTables.length) : '—'],
                ['Rows ingested',        syncStats?.rowsIngested != null ? formatCount(syncStats.rowsIngested) : '—'],
                ['Tables processed',     syncStats?.tablesProcessed != null ? `${syncStats.tablesProcessed}${syncStats.tablesFailed ? ` (${syncStats.tablesFailed} failed)` : ''}` : '—'],
                ['Strategy',             syncStats?.strategy || '—'],
              ] as [string, string][]).map(([key, value]) => (
                <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>{key}</span>
                  <span style={{ color: value === '—' ? 'var(--ws-text-quaternary, #c9d1d9)' : 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right', minWidth: 0 }}>
                    {value}
                  </span>
                </div>
              ))}
              {/* Output folder — clickable to open in Project & Files */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Output folder</span>
                {syncOutputFolder?.folderPath && openSyncOutputFolder ? (
                  <button
                    onClick={openSyncOutputFolder}
                    title={`Open in Project & Files\n${syncOutputFolder.folderPath}`}
                    style={{ display: 'block', minWidth: 0, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 11.5, color: '#2d72d2', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl', textAlign: 'left' }}
                    onMouseEnter={e => { e.currentTarget.style.textDecoration = 'underline'; }}
                    onMouseLeave={e => { e.currentTarget.style.textDecoration = 'none'; }}
                  >
                    {syncOutputFolder.folderPath}
                  </button>
                ) : (
                  <span style={{ color: 'var(--ws-text-quaternary, #c9d1d9)' }}>—</span>
                )}
              </div>
              {/* RID (sync file id) */}
              {syncFileId && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>RID</span>
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(syncFileId).then(() => {
                        setRidCopied(true);
                        setTimeout(() => setRidCopied(false), 1200);
                      }).catch(() => {});
                    }}
                    title={ridCopied ? 'Copied!' : 'Copy RID'}
                    style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '2px 6px', borderRadius: 4, border: '1px solid var(--ws-border, #e5e7eb)', background: ridCopied ? 'rgba(45,114,210,0.08)' : 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', fontFamily: 'inherit', minWidth: 0, maxWidth: '70%' }}
                  >
                    <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 10, color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl' }}>
                      {syncFileId}
                    </span>
                    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke={ridCopied ? '#2d72d2' : 'currentColor'} strokeWidth="1.5" style={{ flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                      {ridCopied
                        ? <path d="M3 8l3.5 3.5L13 5" />
                        : <><rect x="5" y="5" width="8" height="8" rx="1.5" /><path d="M5 11H4a1 1 0 01-1-1V4a1 1 0 011-1h6a1 1 0 011 1v1" /></>
                      }
                    </svg>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Tables section — list of selectedTables with their per-table row limits */}
          <div style={{ marginTop: 10 }}>
            <CollapsibleHeader
              label="Tables"
              count={syncSelectedTables.length}
              expanded={tablesExpanded}
              onToggle={() => setTablesExpanded(p => !p)}
            />
            {tablesExpanded && (
              <div style={{ paddingLeft: 14, paddingTop: 4 }}>
                {syncSelectedTables.length === 0 && (
                  <div style={{ padding: '4px 0', fontSize: 11.5, color: 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: 'italic' }}>
                    No tables in this sync
                  </div>
                )}
                {syncSelectedTables.map(t => {
                  const cfg = syncConfigByTable[t];
                  const rowLimit = typeof cfg?.rowLimit === 'number' ? cfg.rowLimit : null;
                  return (
                    <div key={t} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                        <span style={{ width: 14, height: 14, borderRadius: 3, background: 'rgba(45,134,89,0.14)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          {renderIconByName('th', 9, '#2D8659')}
                        </span>
                        <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {t}
                        </span>
                      </span>
                      {rowLimit != null && (
                        <span title="Per-run row limit" style={{ flexShrink: 0, fontSize: 9, fontWeight: 600, padding: '1px 6px', borderRadius: 3, background: 'var(--ws-bg-hover, #f3f4f6)', color: 'var(--ws-text-tertiary, #8b949e)' }}>
                          {formatCount(rowLimit)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

        </>
      )}

      {/* ── About (training_run / trained_model / graph) ──────── */}
      {(isTrainingRun || isTrainedModel || isGraph) && !pfLoading && !pfError && (() => {
        // Merge: API data (pfFile.metadata) wins, fall back to node.metadata
        const m: Record<string, any> = { ...node.metadata, ...(pfFile?.metadata || {}) };
        const rows: [string, string][] = [];

        if (isTrainingRun) {
          if (m.provider)    rows.push(['Provider', String(m.provider)]);
          if (m.base_model)  rows.push(['Base model', String(m.base_model)]);
          if (m.model_family) rows.push(['Family', String(m.model_family)]);
          if (m.framework)   rows.push(['Framework', String(m.framework)]);
          if (m.epochs != null)        rows.push(['Epochs', String(m.epochs)]);
          if (m.batch_size != null)     rows.push(['Batch size', String(m.batch_size)]);
          if (m.learning_rate != null)  rows.push(['Learning rate', String(m.learning_rate)]);
          if (m.status && m.status !== 'queued') rows.push(['Status', String(m.status)]);
          if (Array.isArray(m.data_sources)) rows.push(['Data sources', `${m.data_sources.length} dataset${m.data_sources.length === 1 ? '' : 's'}`]);
        } else if (isTrainedModel) {
          if (m.provider)    rows.push(['Provider', String(m.provider)]);
          if (m.base_model)  rows.push(['Base model', String(m.base_model)]);
          if (m.model_family) rows.push(['Family', String(m.model_family)]);
          if (m.framework)   rows.push(['Framework', String(m.framework)]);
          if (m.accuracy != null) rows.push(['Accuracy', typeof m.accuracy === 'number' ? `${(m.accuracy * 100).toFixed(1)}%` : String(m.accuracy)]);
          if (m.loss != null)     rows.push(['Loss', String(m.loss)]);
          if (m.model_type)  rows.push(['Model type', String(m.model_type)]);
          if (m.version)     rows.push(['Version', String(m.version)]);
          if (m.status && m.status !== 'queued') rows.push(['Status', String(m.status)]);
        } else if (isGraph) {
          // Rich data from the graphs satellite table
          const gr = graphRecord;
          const svc = gr?.service || m.service;
          const nodeCount = gr?.state?.nodes?.length ?? 0;
          const edgeCount = gr?.state?.edges?.length ?? 0;
          if (svc) {
            const svcLabel = IntegrationRegistry.getById(svc)?.name || prettifyService(svc);
            rows.push(['Source', svcLabel]);
          } else if (m.credential_id || gr?.credential_id) {
            rows.push(['Source', 'Connected']);
          }
          if (gr?.start_mode) {
            const modeLabels: Record<string, string> = { manual: 'Manual', schema: 'From schema', ai: 'AI-generated' };
            rows.push(['Start mode', modeLabels[gr.start_mode] || gr.start_mode]);
          }
          if (nodeCount > 0 || edgeCount > 0) {
            rows.push(['Lineage', `${nodeCount} node${nodeCount !== 1 ? 's' : ''} · ${edgeCount} edge${edgeCount !== 1 ? 's' : ''}`]);
          }
          if (m.description) rows.push(['Description', String(m.description)]);
        }

        // Common — use graphs.updated_at for graph artifacts (real last-edit timestamp)
        rows.push(['Created', formatDate(pfFile?.created_at || m.created_at)]);
        const realUpdated = isGraph
          ? (graphRecord?.updated_at || pfFile?.updated_at || m.updated_at)
          : (pfFile?.updated_at || m.updated_at);
        if (realUpdated) rows.push(['Last edited', formatDate(realUpdated)]);

        return (
          <>
            <CollapsibleHeader
              label="About"
              expanded={aboutExpanded}
              onToggle={() => setAboutExpanded(p => !p)}
            />
            {aboutExpanded && (
              <div style={{ paddingLeft: 14, paddingTop: 4 }}>
                {rows.filter(([, v]) => v && v !== '—').map(([key, value]) => (
                  <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                    <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>{key}</span>
                    <span style={{ color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'right', minWidth: 0 }}>
                      {value}
                    </span>
                  </div>
                ))}
                {/* Location — deep-link into Project & Files */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                  <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>Location</span>
                  {pfLocation && openPfLocation ? (
                    <button
                      onClick={openPfLocation}
                      title={`Open in Project & Files\n${pfLocation}`}
                      style={{ display: 'block', minWidth: 0, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 11.5, color: '#2d72d2', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl', textAlign: 'left' }}
                      onMouseEnter={e => { e.currentTarget.style.textDecoration = 'underline'; }}
                      onMouseLeave={e => { e.currentTarget.style.textDecoration = 'none'; }}
                    >
                      {pfLocation}
                    </button>
                  ) : (
                    <span style={{ color: 'var(--ws-text-quaternary, #c9d1d9)' }}>—</span>
                  )}
                </div>
                {(pfFile?.id || node.metadata?._sourceItemId) && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '5px 0', borderBottom: '1px solid var(--ws-border, #f5f5f5)', fontSize: 11.5 }}>
                    <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500, flexShrink: 0 }}>RID</span>
                    <button
                      onClick={() => {
                        const rid = pfFile?.id || String(node.metadata._sourceItemId);
                        navigator.clipboard?.writeText(rid).then(() => {
                          setRidCopied(true);
                          setTimeout(() => setRidCopied(false), 1200);
                        }).catch(() => {});
                      }}
                      title={ridCopied ? 'Copied!' : 'Copy RID'}
                      style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '2px 6px', borderRadius: 4, border: '1px solid var(--ws-border, #e5e7eb)', background: ridCopied ? 'rgba(45,114,210,0.08)' : 'var(--ws-bg-elevated, #fff)', cursor: 'pointer', fontFamily: 'inherit', minWidth: 0, maxWidth: '70%' }}
                    >
                      <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 10, color: 'var(--ws-text-secondary, #57606a)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'rtl' }}>
                        {pfFile?.id || String(node.metadata?._sourceItemId)}
                      </span>
                      <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke={ridCopied ? '#2d72d2' : 'currentColor'} strokeWidth="1.5" style={{ flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                        {ridCopied
                          ? <path d="M3 8l3.5 3.5L13 5" />
                          : <><rect x="5" y="5" width="8" height="8" rx="1.5" /><path d="M5 11H4a1 1 0 01-1-1V4a1 1 0 011-1h6a1 1 0 011 1v1" /></>
                        }
                      </svg>
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        );
      })()}

      {/* ── Connected on canvas (real-time, all artifact types) ──── */}
      <div style={{ marginTop: 10 }}>
        <CollapsibleHeader
          label="Connected on canvas"
          count={connections.length}
          expanded={connectionsExpanded}
          onToggle={() => setConnectionsExpanded(p => !p)}
        />
        {connectionsExpanded && (
          <div style={{ paddingLeft: 14 }}>
            {connections.length === 0 && (
              <div style={{ padding: '4px 0', fontSize: 11.5, color: 'var(--ws-text-quaternary, #c9d1d9)', fontStyle: 'italic' }}>
                No connections in view
              </div>
            )}
            {connections.map(({ isOutgoing, other }) => {
              const display = getLineageNodeDisplay(other);
              return (
                <div
                  key={`${isOutgoing ? 'out' : 'in'}-${other.id}`}
                  onClick={() => onSelectArtifact(other.id)}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 2px', cursor: 'pointer', borderRadius: 4, fontSize: 11.5 }}
                  onMouseEnter={e => { e.currentTarget.style.background = 'var(--ws-bg-hover, #f8f9fa)'; }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                >
                  <span title={isOutgoing ? 'Outgoing' : 'Incoming'} style={{ flexShrink: 0, color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 12, fontWeight: 700 }}>
                    {isOutgoing ? '→' : '←'}
                  </span>
                  <div style={{ width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <FileTypeIcon type={other.type === 'credential' ? 'source' : other.type} metadata={other.type === 'credential' ? { ...other.metadata, service: other.metadata?.service_type || other.metadata?.serviceType || other.metadata?.service } : other.metadata} size={12} />
                  </div>
                  <span style={{ flex: 1, minWidth: 0, color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{other.name}</span>
                  <span style={{ flexShrink: 0, fontSize: 9, fontWeight: 600, color: display.color, textTransform: 'capitalize', letterSpacing: 0.2 }}>
                    {other.type.replace(/_/g, ' ')}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  </>);
}

// ─────────────────────────────────────────────────────────────────
// GraphSidebar — main exported component
// ─────────────────────────────────────────────────────────────────
interface GraphSidebarProps {
  collapsed: boolean;
  tab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  selectedNode: GraphNode | null;
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
  primaryNodes: GraphNode[];
  realEdges: GraphEdge[];
  pendingEdges: GraphEdge[];
  nodeMap: Map<string, GraphNode>;
  onAddObject: () => void;
  getPendingEdgeForNode: (nodeId: string) => GraphEdge | undefined;
  dismissPendingLink: (pendingLinkId: string, ghostNodeId: string) => void;
  doMaterialize: (node: GraphNode) => void;
  userId: string;
  /** Lineage artifacts currently displayed on the canvas (foundation for the
   *  Overview "advanced view" — selectable from the sidebar list). */
  lineageNodes: LineageNode[];
  /** Edges between lineage artifacts — used to compute live "Connected on canvas". */
  lineageEdges: LineageEdge[];
  selectedLineageId: string | null;
  selectedLineageNode: LineageNode | null;
  onSelectArtifact: (id: string) => void;
}

const TABS: SidebarTab[] = ['overview', 'selection'];

export default function GraphSidebar({
  collapsed,
  tab,
  onTabChange,
  selectedNode,
  selectedNodeId,
  onSelectNode,
  primaryNodes,
  realEdges,
  pendingEdges,
  nodeMap,
  onAddObject,
  getPendingEdgeForNode,
  dismissPendingLink,
  doMaterialize,
  userId,
  lineageNodes,
  lineageEdges,
  selectedLineageId,
  selectedLineageNode,
  onSelectArtifact,
}: GraphSidebarProps) {
  // Artifacts collapsible state — top-level + per-type group toggles.
  // Collapsed by default at the group level so hundreds of items don't overwhelm the panel.
  const [artifactsExpanded, setArtifactsExpanded] = useState(true);
  const [artifactGroupsExpanded, setArtifactGroupsExpanded] = useState<Record<string, boolean>>({});

  return (
    <div className={`${styles.sidebar} ${collapsed ? styles.sidebarCollapsed : ''}`}>
      <div className={styles.sidebarTabs}>
        {TABS.map(t => (
          <button
            key={t}
            className={`${styles.sidebarTab} ${tab === t ? styles.sidebarTabActive : ''}`}
            onClick={() => onTabChange(t)}
          >
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      <div className={styles.sidebarBody}>
        {tab === 'selection' && selectedNode ? (
          <SelectionPanel
            node={selectedNode}
            userId={userId}
            onDismiss={selectedNode.isPending ? () => {
              const pe = getPendingEdgeForNode(selectedNode.id);
              if (pe?.pendingLinkId) dismissPendingLink(pe.pendingLinkId, selectedNode.id);
            } : undefined}
            onMaterialize={selectedNode.isPending ? () => doMaterialize(selectedNode) : undefined}
          />
        ) : tab === 'selection' && selectedLineageNode ? (
          <ArtifactPanel
            node={selectedLineageNode}
            userId={userId}
            lineageNodes={lineageNodes}
            lineageEdges={lineageEdges}
            onSelectArtifact={onSelectArtifact}
          />
        ) : tab === 'selection' ? (
          <div className={styles.sidebarEmpty}>
            <div className={styles.sidebarEmptyIcon}>{renderIconByName('select', 56, '#8b8b96')}</div>
            <span className={styles.sidebarEmptyText}>Select an item on the canvas to inspect it.</span>
          </div>
        ) : (
          <>
            {primaryNodes.length === 0 && lineageNodes.length === 0 && realEdges.length === 0 && pendingEdges.length === 0 && (
              <div className={styles.sidebarEmpty}>
                <div className={styles.sidebarEmptyIcon}>{renderIconByName('heatmap', 56, '#8b8b96')}</div>
                <span className={styles.sidebarEmptyText}>No data yet. Add items to the canvas to start exploring.</span>
              </div>
            )}

            {primaryNodes.length > 0 && (
              <div className={styles.sidebarSection}>
                <div className={styles.sidebarSectionTitle}>Nodes ({primaryNodes.length})</div>
                {primaryNodes.slice(0, 30).map(n => (
                  <div
                    key={n.id}
                    onClick={() => onSelectNode(n.id)}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 2px', cursor: 'pointer', borderRadius: 4, fontSize: 11.5, background: selectedNodeId === n.id ? 'var(--ws-bg-active, #f0f7ff)' : 'transparent' }}
                    onMouseEnter={e => { if (selectedNodeId !== n.id) e.currentTarget.style.background = 'var(--ws-bg-hover, #f8f9fa)'; }}
                    onMouseLeave={e => { if (selectedNodeId !== n.id) e.currentTarget.style.background = 'transparent'; }}
                  >
                    <div style={{ width: 16, height: 16, borderRadius: 3, background: `${n.color}18`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      {renderIconByName(n.icon || 'cube', 10, n.color)}
                    </div>
                    <span style={{ color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.label}</span>
                  </div>
                ))}
              </div>
            )}

            {lineageNodes.length > 0 && (
              <div className={styles.sidebarSection}>
                <CollapsibleHeader
                  label="Artifacts"
                  count={lineageNodes.filter(n => !ARTIFACT_GROUP_BY_TYPE[n.type]?.hidden).length}
                  expanded={artifactsExpanded}
                  onToggle={() => setArtifactsExpanded(p => !p)}
                />
                {artifactsExpanded && (
                  <div style={{ paddingLeft: 12 }}>
                    {VISIBLE_ARTIFACT_GROUPS.map(group => {
                      const items = lineageNodes.filter(a => a.type === group.type);
                      if (items.length === 0) return null;
                      const groupExpanded = artifactGroupsExpanded[group.type] === true;
                      return (
                        <div key={group.type} style={{ marginTop: 2 }}>
                          <CollapsibleHeader
                            label={group.label}
                            count={items.length}
                            expanded={groupExpanded}
                            onToggle={() => setArtifactGroupsExpanded(prev => ({ ...prev, [group.type]: !prev[group.type] }))}
                            icon={group.icon}
                            iconColor={group.color}
                          />
                          {groupExpanded && (
                            <div style={{ paddingLeft: 14 }}>
                              {items.slice(0, 50).map(a => {
                                const isSelected = selectedLineageId === a.id;
                                return (
                                  <div
                                    key={a.id}
                                    onClick={() => onSelectArtifact(a.id)}
                                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 2px', cursor: 'pointer', borderRadius: 4, fontSize: 11.5, background: isSelected ? 'var(--ws-bg-active, #f0f7ff)' : 'transparent' }}
                                    onMouseEnter={e => { if (!isSelected) e.currentTarget.style.background = 'var(--ws-bg-hover, #f8f9fa)'; }}
                                    onMouseLeave={e => { if (!isSelected) e.currentTarget.style.background = 'transparent'; }}
                                  >
                                    <div style={{ width: 16, height: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                      <FileTypeIcon type={a.type === 'credential' ? 'source' : a.type} metadata={a.type === 'credential' ? { ...a.metadata, service: a.metadata?.service_type || a.metadata?.serviceType || a.metadata?.service } : a.metadata} size={12} />
                                    </div>
                                    <span style={{ flex: 1, minWidth: 0, color: 'var(--ws-text, #1d1d1f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {realEdges.length > 0 && (
              <div className={styles.sidebarSection}>
                <div className={styles.sidebarSectionTitle}>Links ({realEdges.length})</div>
                {realEdges.slice(0, 10).map(e => {
                  const src = nodeMap.get(e.sourceNodeId);
                  const tgt = nodeMap.get(e.targetNodeId);
                  return (
                    <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 2px', fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)' }}>
                      <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500 }}>{(src?.label || '?').substring(0, 8)}</span>
                      <span>→</span>
                      <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500 }}>{(tgt?.label || '?').substring(0, 8)}</span>
                      {e.linkTypeName && <span style={{ fontSize: 9, background: 'var(--ws-bg-hover, #f3f4f6)', padding: '1px 4px', borderRadius: 3 }}>{e.linkTypeName}</span>}
                    </div>
                  );
                })}
              </div>
            )}

            {pendingEdges.length > 0 && (
              <div className={styles.sidebarSection}>
                <div className={styles.sidebarSectionTitle} style={{ color: '#d97706' }}>⏳ Pending ({pendingEdges.length})</div>
                {pendingEdges.slice(0, 15).map(pe => {
                  const src = nodeMap.get(pe.sourceNodeId);
                  const tgt = nodeMap.get(pe.targetNodeId);
                  const ghostNode = src?.isPending ? src : tgt?.isPending ? tgt : null;
                  return (
                    <div key={pe.id} style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '4px 2px', fontSize: 10.5 }}>
                      <span style={{ color: 'var(--ws-text, #1d1d1f)', fontWeight: 500 }}>{(src?.label || '?').substring(0, 6)}</span>
                      <span style={{ color: '#d97706' }}>⇢</span>
                      <span style={{ color: '#92400e', fontStyle: 'italic', fontWeight: 500 }}>{(tgt?.label || '?').substring(0, 6)}</span>
                      <button
                        onClick={() => { if (pe.pendingLinkId && ghostNode) dismissPendingLink(pe.pendingLinkId, ghostNode.id); }}
                        style={{ marginLeft: 'auto', width: 16, height: 16, borderRadius: 3, border: '1px solid #fca5a5', background: '#fef2f2', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0 }}
                        title="Dismiss"
                      >
                        <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="#dc2626" strokeWidth="1.5"><path d="M1 1l6 6M7 1l-6 6" /></svg>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
