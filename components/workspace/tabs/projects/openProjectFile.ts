// components/workspace/tabs/projects/openProjectFile.ts
// ═══════════════════════════════════════════════════════════════════
// Canonical "open a project_files row in its owning app" dispatcher.
//
// A project_files row is opened by deep-linking into the app that owns
// its `type` (pipeline → Pipelines, page → Notepads, map → Map, …).
// That type→navigateTo mapping was duplicated across the project
// browser (ProjectDetailView.handleOpenFile) and the global-search
// dropdown; "Shared with you" needs it too. This module is the single
// source of truth so every surface opens an artifact identically.
//
// It deliberately does NOT handle the raw-CSV `file` case (which must be
// parsed into a dataset first — a browser-only flow needing extra deps);
// callers get 'needs-parse' back and run that themselves.
// ═══════════════════════════════════════════════════════════════════

import { toast } from 'sonner';
import { prepareIntegrationsDeepLink } from '@/components/workspace/tabs/IntegrationsTab';
import { PIPELINE_COLOR } from '@/lib/icons/pipeline';

/** Minimal project_files shape the dispatcher needs to open a row. */
export interface OpenableFile {
  id: string;
  type: string;
  name: string;
  source_id?: string | null;
  url?: string | null;
  project_id?: string | null;
  parent_id?: string | null;
  metadata?: Record<string, any> | null;
}

export interface OpenProjectFileDeps {
  /** WorkspaceShell.navigateTo — mounts the target app with deepState. */
  navigateTo: (view: { id?: string; type: string; label: string; deepState?: Record<string, any> }) => void;
  /** Optional: pin the opened artifact in Recents. */
  trackRecent?: (r: any) => void;
  /** Recents "path" breadcrumb builder (defaults to the bare file name). */
  pathLabel?: (name: string) => string;
  /** Owning project name — only the `page` deepState carries it. */
  projectName?: string | null;
  /** Surface a reason an artifact couldn't be opened (defaults to toast). */
  onError?: (msg: string) => void;
}

export type OpenResult =
  | 'opened' // navigated into the owning app
  | 'needs-parse' // a raw `file` (CSV/Excel) the caller must parse first
  | 'unsupported'; // no opener, or missing the ids the opener needs

export function openProjectFile(file: OpenableFile, deps: OpenProjectFileDeps): OpenResult {
  const { navigateTo } = deps;
  const meta = file.metadata ?? {};
  const fail = (msg: string): OpenResult => {
    (deps.onError ?? ((m: string) => toast.error(m)))(msg);
    return 'unsupported';
  };
  const track = (
    iconType: string,
    navType: string,
    deepState?: Record<string, any>,
    iconName?: string,
    color?: string,
  ) => {
    deps.trackRecent?.({
      key: `${file.type}:${file.id}`,
      iconType,
      iconName,
      label: file.name,
      path: deps.pathLabel ? deps.pathLabel(file.name) : file.name,
      color,
      nav: { viewType: navType, viewLabel: file.name, deepState },
    });
  };

  switch (file.type) {
    // ── Source → Data Gateway (credential detail) ──
    case 'source': {
      const credentialId = file.source_id || meta.credentialId;
      const service = meta.service;
      if (!credentialId || !service) return fail('Source is missing its credential or service reference.');
      prepareIntegrationsDeepLink({ activeView: 'source-detail', integrationId: String(service), credentialId: String(credentialId) });
      navigateTo({ id: 'integrations', type: 'integrations', label: 'Data Gateway' });
      track('source', 'integrations');
      return 'opened';
    }

    // ── Table export → Data Gateway (its destination source) ──
    // The export writes a platform dataset OUT to this source; opening it
    // lands the user on the owning source's detail in Data Gateway.
    case 'table_export': {
      const credentialId = meta.credentialId || file.source_id;
      const service = meta.service;
      if (!credentialId || !service) return fail('Export is missing its source reference.');
      const exportDeepState = { activeView: 'source-detail', integrationId: String(service), credentialId: String(credentialId), openExportFileId: file.id };
      prepareIntegrationsDeepLink(exportDeepState);
      navigateTo({ id: 'integrations', type: 'integrations', label: 'Data Gateway', deepState: exportDeepState });
      track('table_export', 'integrations', exportDeepState);
      return 'opened';
    }

    // ── Sync → Data Gateway ▸ Edit syncs, focused on this sync ──
    case 'sync': {
      const credentialId = meta.credentialId || file.source_id;
      const service = meta.service;
      if (!credentialId || !service) return fail('Sync is missing its credential or service reference.');
      // The sync's project_files id IS its EditSyncsTab SyncItem id, so it
      // auto-focuses the row once Edit syncs mounts.
      prepareIntegrationsDeepLink({
        activeView: 'source-detail',
        integrationId: String(service),
        credentialId: String(credentialId),
        detailTab: 'edit-syncs',
        focusSyncId: file.id,
      });
      navigateTo({ id: 'integrations', type: 'integrations', label: 'Data Gateway' });
      track('sync', 'integrations');
      return 'opened';
    }

    // ── Graph (Graph Designer) → mounted under the legacy 'twin' route key ──
    case 'graph': {
      const ds = { graphId: file.id, graphName: file.name };
      navigateTo({ type: 'twin', label: file.name, deepState: ds });
      track('graph', 'graphs', ds);
      return 'opened';
    }

    // ── Lineage → Node Graph Editor (viewType 'graph') ──
    case 'lineage': {
      const nodeGraphId = file.source_id || meta.node_graph_id;
      if (!nodeGraphId) return fail('Lineage reference not found — missing node_graph_id.');
      const ds = { graphId: nodeGraphId, graphName: file.name };
      navigateTo({ type: 'graph', label: file.name, deepState: ds });
      track('lineage', 'graphs', ds);
      return 'opened';
    }

    // ── Lineage exploration (file_items, el Files nuevo) → shell de Lineage
    //    migrado a Carbon (viewType 'lineage') — distinto de 'lineage' de
    //    arriba, que es el project_files/node_graphs legacy. ──
    case 'lineage_exploration': {
      const ds = { fileId: file.id, name: file.name };
      navigateTo({ type: 'lineage', label: file.name, deepState: ds });
      track('lineage', 'lineage', ds, undefined, '#C9A227');
      return 'opened';
    }

    // ── Ontology artifacts → Model Manager ──
    case 'object_type': {
      const objectTypeId = file.source_id || meta.object_type_id || meta.objectTypeId;
      if (!objectTypeId) return fail('Object type reference not found.');
      const ds = { objectTypeId };
      navigateTo({ type: 'model', label: 'Model', deepState: ds });
      track('object_type', 'model', ds, meta.icon, meta.color);
      return 'opened';
    }
    case 'object': {
      const objectTypeId = meta.object_type_id || meta.objectTypeId;
      const objectId = file.source_id || meta.object_id || meta.objectId;
      if (!objectTypeId || !objectId) {
        return fail(objectId && !objectTypeId
          ? 'Missing object type reference — cannot determine which type this object belongs to.'
          : 'Object reference not found.');
      }
      const ds = { objectTypeId, objectId, objectName: file.name };
      navigateTo({ type: 'model', label: 'Model', deepState: ds });
      track('object', 'model', ds, meta.icon, meta.color);
      return 'opened';
    }
    case 'link_type': {
      const linkTypeId = file.source_id || meta.link_type_id;
      if (!linkTypeId) return fail('Link type reference not found.');
      const ds = { linkTypeId };
      navigateTo({ type: 'model', label: 'Model', deepState: ds });
      track('link_type', 'model', ds, 'link', '#2d72d2');
      return 'opened';
    }
    case 'action_type': {
      const actionTypeId = file.source_id || meta.action_type_id;
      if (!actionTypeId) return fail('Action type reference not found.');
      const ds = { actionTypeId };
      navigateTo({ type: 'model', label: 'Model', deepState: ds });
      track('action_type', 'model', ds, 'take-action', '#5c7080');
      return 'opened';
    }
    case 'shared_property': {
      // The Shared properties list keys its rows on the project_files id, so
      // pass file.id — the Model Manager selects that row and opens its sidebar.
      const ds = { sharedPropertyId: file.id };
      navigateTo({ type: 'model', label: 'Model', deepState: ds });
      track('shared_property', 'model', ds, 'globe-network', '#9179f2');
      return 'opened';
    }

    // ── Link → external URL ──
    case 'link': {
      if (!file.url) return fail('This link has no URL.');
      track('link', 'files');
      window.open(file.url, '_blank', 'noopener');
      return 'opened';
    }

    // ── Workflow → Workflow Builder ──
    case 'workflow': {
      const workflowId = file.source_id;
      if (!workflowId) return fail('Workflow reference not found.');
      const ds = { workflowId, workflowName: file.name };
      navigateTo({ type: 'workflows', label: 'Workflow Builder', deepState: ds });
      track('workflow', 'workflows', ds);
      return 'opened';
    }

    // ── Dashboard ──
    case 'dashboard': {
      const ds = { dashboardFileId: file.id, dashboardName: file.name, projectId: file.project_id };
      navigateTo({ type: 'dashboards', label: 'Dashboard', deepState: ds });
      track('dashboard', 'dashboards', ds);
      return 'opened';
    }

    // ── Map ──
    case 'map': {
      const ds = { mapFileId: file.id, mapName: file.name, projectId: file.project_id };
      navigateTo({ type: 'map', label: file.name, deepState: ds });
      track('map', 'map', ds, 'path-search', '#15803d');
      return 'opened';
    }

    // ── Page (Notepad) ──
    case 'page': {
      const ds = { pageFileId: file.id, pageName: file.name, projectId: file.project_id, projectName: deps.projectName ?? '' };
      navigateTo({ type: 'pages', label: 'Notepad', deepState: ds });
      track('page', 'pages', ds);
      return 'opened';
    }

    // ── Notebook (Jupyter) ──
    case 'notebook': {
      const ds = { notebookId: file.id, notebookName: file.name, projectId: file.project_id };
      navigateTo({ type: 'jupyter', label: file.name, deepState: ds });
      track('notebook', 'jupyter', ds, undefined, '#F37726');
      return 'opened';
    }

    // ── Pipeline ──
    case 'pipeline': {
      const pipelineId = file.source_id || meta.pipeline_id;
      if (!pipelineId) return fail('Pipeline reference not found.');
      const ds = { view: 'editor', pipelineId };
      navigateTo({ type: 'pipelines', label: file.name, deepState: ds });
      track('pipeline', 'pipelines', ds, 'flow-branch', PIPELINE_COLOR);
      return 'opened';
    }

    // ── Training run / trained model → Training Studio ──
    case 'training_run':
    case 'trained_model': {
      const ds = { mlModelFileId: file.id, mlModelName: file.name, mlModelProjectId: file.project_id, mlModelMetadata: file.metadata };
      navigateTo({ type: 'studio', label: file.name, deepState: ds });
      track('studio', 'studio', ds, 'learning', '#8B5CF6');
      return 'opened';
    }

    // ── Dataset → the integral structured-dataset view ──
    // The same gallery as a media/unstructured set, in its `dataset` skin: a
    // schema-aware grid, SQL console and cell inspector. Opens by id, so the
    // intermediate read-filter on the backing dataset never gets in the way.
    case 'dataset': {
      const ds = {
        kind: 'dataset' as const,
        mediaSetFileId: file.id,
        mediaSetName: file.name,
        // A dataset's project_files.source_id holds its CREDENTIAL id, not the
        // dataset id — so don't seed datasetId from it; the view resolves the
        // backing dataset by file_id (the reliable datasets.file_id link).
        datasetId: meta.dataset_id,
        projectId: file.project_id,
      };
      navigateTo({ type: 'media-set', label: file.name, deepState: ds });
      track('dataset', 'media-set', ds, 'th', '#2D8659');
      return 'opened';
    }

    // ── Media set → dedicated gallery view ──
    // A deliberate, browse-visible media set (bytes in Storage + a backing
    // service='media_set' dataset). The gallery resolves the backing dataset
    // by file_id and renders the uploaded items. Opens by id, so the
    // intermediate read-filter on the backing dataset never gets in the way.
    case 'media_set': {
      const ds = {
        kind: 'media_set' as const,
        mediaSetFileId: file.id,
        mediaSetName: file.name,
        datasetId: file.source_id || meta.dataset_id,
        projectId: file.project_id,
      };
      navigateTo({ type: 'media-set', label: file.name, deepState: ds });
      track('media_set', 'media-set', ds, 'media', '#2d72d2');
      return 'opened';
    }

    // ── Unstructured dataset → same file-set gallery, in its `th`/grey skin ──
    // A deliberate dataset of arbitrary files (the other "Upload files"
    // destination). Reuses the media-set gallery view, kind-discriminated.
    case 'unstructured_dataset': {
      const ds = {
        kind: 'unstructured_dataset' as const,
        mediaSetFileId: file.id,
        mediaSetName: file.name,
        datasetId: file.source_id || meta.dataset_id,
        projectId: file.project_id,
      };
      navigateTo({ type: 'media-set', label: file.name, deepState: ds });
      track('unstructured_dataset', 'media-set', ds, 'th', '#8A9BA8');
      return 'opened';
    }

    // ── SQL / Python code file → the code editor detail view ──
    case 'sql':
    case 'python': {
      const ds = {
        codeFileId: file.id,
        codeFileName: file.name,
        language: file.type, // 'sql' | 'python'
        projectId: file.project_id,
        parentId: file.parent_id ?? null,
        initialContent: typeof meta.content === 'string' ? meta.content : '',
      };
      navigateTo({ type: 'code-file', label: file.name, deepState: ds });
      track(file.type, 'code-file', ds, undefined, file.type === 'sql' ? '#e38c00' : '#3572A5');
      return 'opened';
    }

    // ── Raw file (CSV/Excel) — caller parses then previews ──
    case 'file':
      return 'needs-parse';

    default:
      return 'unsupported';
  }
}
