// app/(app)/[slug]/warehouse/WarehouseClient.tsx
// Warehouse Explorer — Carbon-native orchestrator. Real data throughout
// (TanStack Query over /api/dataspace/*), 1:1 behavior with the legacy
// components/workspace/tabs/warehouse/WarehouseTab.tsx it replaces,
// including every "Coming soon" stub.
//
// Actions that open a legacy WorkspaceShell view (SQL Editor, Preview,
// Analyze in Jupyter, Create pipeline, Create object type, See in lineage)
// go through workspaceHandoff.ts's sessionStorage handoff rather than
// rebuilding those destinations — see that file's header for why it's
// safe here specifically (this route is never the same mounted instance
// as /dashboard).
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useOrganization, useUser, UserButton } from '@clerk/nextjs';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Modal, IconButton, ActionableNotification, SkeletonText } from '@carbon/react';
import { Settings, Notification, BareMetalServer, TreeView } from '@carbon/icons-react';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath, getAppRootUrl } from '@/lib/workspace/url';
import { platformNavHref } from '@/lib/workspace/openInWorkspaceShell';
import AppTopBar from '@/components/workspace-carbon/shared/AppTopBar';
import PlatformSidebar, {
  PLATFORM_SIDEBAR_WIDTH,
  PLATFORM_SIDEBAR_WIDTH_COLLAPSED,
} from '@/components/platform-shell/PlatformSidebar';
import { usePersistedSidebarExpanded } from '@/components/platform-shell/usePersistedSidebarExpanded';
import { keys } from '@/lib/query/keys';
import { warehouseKindToAssetKind } from '@/lib/datasets/warehouse-kind';
import { createAnalysisNotebook } from '@/components/workspace/tabs/pipelines/analyzeInJupyter';
import { downloadDatasetCsv } from '@/components/workspace/tabs/pipelines/downloadDatasetCsv';
import UploadFilesModal from '@/components/workspace/tabs/projects/UploadFilesModal';
import CreateMediaSetModal, { type MediaSetCreatePayload } from '@/components/workspace/tabs/projects/CreateMediaSetModal';
import WarehouseDestinationCard, { type WarehouseDestination } from '@/components/sources-carbon/newsource/WarehouseDestinationCard';

import type { CatalogNode, SchemaNode, TreeTarget, WarehouseItemKind, WarehouseItemRow, WarehouseSelection } from './types';
import { parseWarehouseDeepLink, resolveWarehouseDeepLink } from './deepLink';
import { openWorkspaceShellTab } from './workspaceHandoff';
import { useWarehouseTree } from './hooks/useWarehouseTree';
import { useWarehouseItem } from './hooks/useWarehouseItem';
import { useFavorites, useToggleFavorite } from './hooks/useFavorites';
import {
  useCreateCatalog,
  useCreateSchema,
  usePatchCatalog,
  usePatchSchema,
  usePatchDataset,
} from './hooks/useWarehouseMutations';
import WarehouseTreeSidebar from './components/WarehouseTreeSidebar';
import RubixChatPanel from './components/RubixChatPanel';
import CreateSchemaModal from './components/CreateSchemaModal';
import CreateCatalogModal from './components/CreateCatalogModal';
import CatalogDetail from './components/CatalogDetail';
import SchemaDetail from './components/SchemaDetail';
import ItemDetail from './components/ItemDetail';
import ConnectionDetail from './components/ConnectionDetail';
import styles from './warehouse.module.css';

// Rust sobre crema pálido, mismo criterio que el resto de iconos de
// AppTopBar (color sólido + fondo pálido del mismo family). El icono es
// <BareMetalServer/> de @carbon/icons-react — pila de barras, no el bloque
// único de <DataBase/> (antes <Catalog/>, y antes de eso el iceberg de
// public/logos/icecataloglogo.svg).
const TOPBAR_ICON_COLOR = '#9C4A2E';
const TOPBAR_ICON_BG = '#F5E1D3';
const DATASET_COLOR = '#2D8659';
const UNSTRUCTURED_COLOR = '#8A9BA8';

function selectionCatalogId(selection: WarehouseSelection): string | null {
  return selection.kind === 'catalog' || selection.kind === 'schema' || selection.kind === 'item'
    ? selection.catalogId
    : null;
}

export default function WarehouseClient() {
  const router = useRouter();
  const slug = useWorkspaceSlug();
  const searchParams = useSearchParams();
  const qc = useQueryClient();
  const { organization } = useOrganization();
  const { user } = useUser();
  const { credentialsByService } = useIntegrationStatus(user?.id);
  const connections = useMemo(
    () => Object.entries(credentialsByService).flatMap(([serviceType, instances]) =>
      instances.map((inst) => ({
        id: inst.id,
        name: inst.name || IntegrationRegistry.getById(serviceType)?.name || serviceType,
        serviceType,
        credentialType: inst.credentialType,
        connected: inst.connected,
        lastUsed: inst.lastUsed,
      }))),
    [credentialsByService],
  );
  const connectionById = useMemo(() => new Map(connections.map((c) => [c.id, c])), [connections]);
  const orgLabel = organization?.name || 'Personal';

  const { data: treeData, isLoading: treeLoading, isError: treeIsError, error: treeError, query: treeQuery } = useWarehouseTree();
  const catalogs = useMemo(() => treeData?.catalogs ?? [], [treeData]);
  const shares = treeData?.shares ?? [];

  const { favoriteIds } = useFavorites();
  const toggleFavorite = useToggleFavorite();

  const createCatalog = useCreateCatalog();
  const createSchema = useCreateSchema();
  const patchCatalog = usePatchCatalog();
  const patchSchema = usePatchSchema();
  const patchDataset = usePatchDataset();

  const [selection, setSelection] = useState<WarehouseSelection>({ kind: 'home' });
  const [sidebarExpanded, setSidebarExpanded] = usePersistedSidebarExpanded();
  const [rubixOpen, setRubixOpen] = useState(false);

  const [creatingCatalog, setCreatingCatalog] = useState<{ name: string; busy: boolean } | null>(null);
  const [renaming, setRenaming] = useState<{ target: TreeTarget; value: string; busy: boolean } | null>(null);

  const [schemaModal, setSchemaModal] = useState<{
    catalogId: string;
    catalogName: string;
    ownerEmail: string | null;
    existingNames: string[];
  } | null>(null);
  const [schemaModalError, setSchemaModalError] = useState<string | null>(null);

  const [catalogModal, setCatalogModal] = useState<{ existingNames: string[] } | null>(null);
  const [catalogModalError, setCatalogModalError] = useState<string | null>(null);

  const [destPicker, setDestPicker] = useState<{ kind: 'upload' | 'media-set' } | null>(null);
  const [warehouseDest, setWarehouseDest] = useState<WarehouseDestination | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [mediaSetOpen, setMediaSetOpen] = useState(false);

  // ── Lookup maps: resolve any selection to its full node objects ──
  const { catalogById, schemaById, itemById } = useMemo(() => {
    const catalogById = new Map<string, CatalogNode>();
    const schemaById = new Map<string, { catalog: CatalogNode; schema: SchemaNode }>();
    const itemById = new Map<string, { catalog: CatalogNode; schema: SchemaNode; item: WarehouseItemRow }>();
    for (const catalog of catalogs) {
      catalogById.set(catalog.id, catalog);
      for (const schema of catalog.schemas) {
        schemaById.set(schema.id, { catalog, schema });
        const leaves = [...schema.views, ...schema.datasets, ...schema.volumes, ...schema.unstructuredDatasets];
        for (const item of leaves) itemById.set(item.id, { catalog, schema, item });
      }
    }
    return { catalogById, schemaById, itemById };
  }, [catalogs]);

  const currentCatalog =
    selection.kind === 'catalog'
      ? catalogById.get(selection.catalogId)
      : selection.kind === 'schema'
        ? schemaById.get(selection.schemaId)?.catalog
        : selection.kind === 'item'
          ? itemById.get(selection.itemId)?.catalog
          : undefined;
  const currentSchema =
    selection.kind === 'schema'
      ? schemaById.get(selection.schemaId)?.schema
      : selection.kind === 'item'
        ? itemById.get(selection.itemId)?.schema
        : undefined;
  const currentItem = selection.kind === 'item' ? itemById.get(selection.itemId)?.item : undefined;
  const currentItemKind: WarehouseItemKind | null = selection.kind === 'item' ? selection.itemKind : null;
  const currentConnection = selection.kind === 'connection' ? connectionById.get(selection.connectionId) : undefined;

  const itemDatasetId = selection.kind === 'item' ? selection.itemId : null;
  const { data: itemData } = useWarehouseItem(itemDatasetId);

  // ── Deep-link resolution — once, after the first tree load ──
  const deepLinkHandled = useRef(false);
  useEffect(() => {
    if (deepLinkHandled.current || !treeData) return;
    deepLinkHandled.current = true;
    const link = parseWarehouseDeepLink(searchParams);
    if (!link) return;
    const resolved = resolveWarehouseDeepLink(link, treeData.catalogs);
    if (resolved) setSelection(resolved);
    router.replace(buildWorkspacePath(slug, '/warehouse'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeData]);

  // ── Navigation ──
  const goHome = useCallback(() => setSelection({ kind: 'home' }), []);
  const openCatalog = useCallback((catalogId: string) => setSelection({ kind: 'catalog', catalogId }), []);
  const openSchema = useCallback(
    (catalogId: string, schemaId: string) => setSelection({ kind: 'schema', catalogId, schemaId }),
    [],
  );
  const openItem = useCallback(
    (catalogId: string, schemaId: string, itemId: string, itemKind: WarehouseItemKind) =>
      setSelection({ kind: 'item', catalogId, schemaId, itemId, itemKind }),
    [],
  );

  // ── Favorites ──
  const handleToggleFavorite = useCallback(
    (type: 'catalog' | 'schema' | 'dataset', id: string) => {
      toggleFavorite.mutate({ resourceType: type, resourceId: id });
    },
    [toggleFavorite],
  );

  // ── Inline "create a catalog" (tree) ──
  const commitCreatingCatalog = useCallback(async () => {
    if (!creatingCatalog || creatingCatalog.busy) return;
    const name = creatingCatalog.name.trim();
    if (!name) {
      setCreatingCatalog(null);
      return;
    }
    setCreatingCatalog((c) => (c ? { ...c, busy: true } : c));
    try {
      await createCatalog.mutateAsync({ name });
      setCreatingCatalog(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not create database');
      setCreatingCatalog((c) => (c ? { ...c, busy: false } : c));
    }
  }, [creatingCatalog, createCatalog]);

  // ── Rename (catalog/schema only — API doesn't support renaming an item) ──
  const startRename = useCallback((target: TreeTarget) => {
    if (target.kind === 'item') return;
    const value = target.kind === 'catalog' ? target.catalog.name : target.schema.name;
    setRenaming({ target, value, busy: false });
  }, []);
  const commitRename = useCallback(async () => {
    if (!renaming || renaming.busy) return;
    const value = renaming.value.trim();
    if (!value) {
      setRenaming(null);
      return;
    }
    setRenaming((r) => (r ? { ...r, busy: true } : r));
    try {
      if (renaming.target.kind === 'catalog') {
        await patchCatalog.mutateAsync({ id: renaming.target.catalog.id, name: value });
      } else if (renaming.target.kind === 'schema') {
        await patchSchema.mutateAsync({ id: renaming.target.schema.id, name: value });
      }
      setRenaming(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Rename failed');
      setRenaming(null);
    }
  }, [renaming, patchCatalog, patchSchema]);

  // ── Create schema modal ──
  const openSchemaModal = useCallback(
    (catalogId: string) => {
      const cat = catalogById.get(catalogId);
      setSchemaModalError(null);
      setSchemaModal({
        catalogId,
        catalogName: cat?.name ?? '',
        ownerEmail: cat?.owner ?? null,
        existingNames: (cat?.schemas ?? []).map((s) => s.name),
      });
    },
    [catalogById],
  );
  const handleSubmitSchema = useCallback(
    async (name: string, comment: string) => {
      if (!schemaModal) return;
      setSchemaModalError(null);
      try {
        await createSchema.mutateAsync({ catalogId: schemaModal.catalogId, name, comment: comment || undefined });
        setSchemaModal(null);
      } catch (e) {
        setSchemaModalError(e instanceof Error ? e.message : 'Could not create database');
      }
    },
    [schemaModal, createSchema],
  );
  const requireCatalogThenOpenSchemaModal = useCallback(() => {
    const catalogId = selectionCatalogId(selection) ?? catalogs[0]?.id;
    if (!catalogId) {
      toast.error('Create a database first');
      return;
    }
    openSchemaModal(catalogId);
  }, [selection, catalogs, openSchemaModal]);

  // ── Create catalog (database) modal ──
  const openCatalogModal = useCallback(() => {
    setCatalogModalError(null);
    setCatalogModal({ existingNames: catalogs.map((c) => c.name) });
  }, [catalogs]);

  // "New connection" hands off to Integrations' source wizard — same first
  // step as connecting a source there, not a separate flow.
  const openNewConnection = useCallback(() => {
    router.push(buildWorkspacePath(slug, '/integraciones?view=new-source'));
  }, [router, slug]);
  const handleSubmitCatalog = useCallback(
    async (name: string, comment: string) => {
      setCatalogModalError(null);
      try {
        await createCatalog.mutateAsync({ name, comment: comment || undefined });
        setCatalogModal(null);
      } catch (e) {
        setCatalogModalError(e instanceof Error ? e.message : 'Could not create database');
      }
    },
    [createCatalog],
  );

  // ── Description / comment saves ──
  const saveCatalogComment = useCallback(
    async (id: string, comment: string | null) => {
      await patchCatalog.mutateAsync({ id, comment });
    },
    [patchCatalog],
  );
  const saveSchemaComment = useCallback(
    async (id: string, comment: string | null) => {
      await patchSchema.mutateAsync({ id, comment });
    },
    [patchSchema],
  );
  const saveDatasetDescription = useCallback(
    async (id: string, description: string | null) => {
      await patchDataset.mutateAsync({ id, description });
    },
    [patchDataset],
  );
  // ── Upload / Create a media set (Warehouse-native, destination-gated) ──
  const openDestPicker = useCallback(
    (kind: 'upload' | 'media-set') => {
      const seed =
        selection.kind === 'schema'
          ? schemaById.get(selection.schemaId)
          : selection.kind === 'item'
            ? itemById.get(selection.itemId)
            : null;
      setWarehouseDest(
        seed
          ? { catalogId: seed.catalog.id, catalogName: seed.catalog.name, schemaId: seed.schema.id, schemaName: seed.schema.name }
          : null,
      );
      setDestPicker({ kind });
    },
    [selection, schemaById, itemById],
  );
  const destLabel = warehouseDest ? `${warehouseDest.catalogName}.${warehouseDest.schemaName}` : 'main.default';

  const uploadToWarehouse = useCallback(
    async (p: { files: File[]; kind: 'media-set' | 'unstructured'; schemaLabel?: string; multimodal?: boolean }) => {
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
        qc.invalidateQueries({ queryKey: keys.warehouse.tree });
      } catch {
        toast.error('Upload failed');
      }
    },
    [warehouseDest, qc],
  );

  const createMediaSetWarehouse = useCallback(
    async (payload: MediaSetCreatePayload) => {
      const sid = warehouseDest?.schemaId ?? null;
      const resp = await fetch('/api/projects/media-set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ warehouseNative: true, schemaId: sid, ...payload }),
      });
      if (!resp.ok) {
        const e = await resp.json().catch(() => ({}) as { message?: string; error?: string });
        toast.error(e.message || e.error || 'Failed to create media set');
        throw new Error('create_failed');
      }
      toast.success('Media set created');
      setMediaSetOpen(false);
      qc.invalidateQueries({ queryKey: keys.warehouse.tree });
    },
    [warehouseDest, qc],
  );

  // ── Item Actions menu — handed off to the legacy WorkspaceShell views ──
  const itemName = currentItem?.display_name || currentItem?.name || '';
  const assetKind = currentItemKind ? warehouseKindToAssetKind(currentItemKind) : null;
  const descriptorSchema = itemData?.descriptor?.schema ?? [];

  const onOpenPreview = useCallback(() => {
    if (!currentItem || !assetKind) return;
    openWorkspaceShellTab(router, slug, {
      type: 'media-set',
      label: itemName,
      deepState: {
        kind: assetKind,
        ...(currentItem.file_id ? { mediaSetFileId: currentItem.file_id } : {}),
        mediaSetName: itemName,
        datasetId: currentItem.id,
        warehouseCrumb: currentCatalog && currentSchema ? [orgLabel, currentCatalog.name, currentSchema.name, itemName] : undefined,
      },
    });
  }, [currentItem, assetKind, itemName, currentCatalog, currentSchema, orgLabel, router, slug]);

  // ⭐ Acepta un SQL opcional: pulsar una TABLA de una conexión abre el editor con
  // el `SELECT` ya escrito. Sin argumento se comporta como siempre (editor vacío).
  const onOpenSqlConsole = useCallback((query?: string) => {
    openWorkspaceShellTab(router, slug, { type: 'sql-editor', label: 'SQL Editor', ...(query ? { query } : {}) });
  }, [router, slug]);

  const onOpenJupyter = useCallback(async () => {
    if (!currentItem) return;
    const target = await createAnalysisNotebook(currentItem.id, itemName);
    if (target) {
      openWorkspaceShellTab(router, slug, {
        type: 'jupyter',
        label: target.label,
        deepState: { notebookId: target.notebookId, defaultTabPath: target.defaultTabPath },
      });
    }
  }, [currentItem, itemName, router, slug]);

  const onDownloadCsv = useCallback(() => {
    if (currentItem) void downloadDatasetCsv(currentItem.id, itemName);
  }, [currentItem, itemName]);

  const onCreatePipeline = useCallback(() => {
    if (!currentItem || !currentItemKind) return;
    const seedDatasetNode =
      currentItemKind === 'unstructured'
        ? {
            id: currentItem.file_id ?? currentItem.id,
            type: 'media_set',
            position: { x: 120, y: 120 },
            data: {
              name: itemName,
              kind: 'unstructured',
              imported: true,
              producedDatasetId: currentItem.id,
              schema: descriptorSchema.map((c) => ({ name: c.name, type: c.type, nullable: c.nullable ?? true })),
              createdAt: currentItem.created_at,
            },
          }
        : {
            id: currentItem.file_id ?? currentItem.id,
            type: 'dataset',
            position: { x: 120, y: 120 },
            data: {
              schema: currentSchema?.name,
              table: itemName,
              columnCount: descriptorSchema.length || currentItem.column_count || undefined,
              datasetId: currentItem.id,
            },
          };
    openWorkspaceShellTab(router, slug, { type: 'pipelines', label: 'Pipeline', deepState: { create: 'pipeline', seedDatasetNode } });
  }, [currentItem, currentItemKind, itemName, currentSchema, descriptorSchema, router, slug]);

  const onSeeInLineage = useCallback(() => {
    if (!currentItem || !currentItemKind) return;
    const display = currentSchema ? `"${currentSchema.name}"."${itemName}"` : itemName;
    openWorkspaceShellTab(router, slug, {
      type: 'graph',
      label: 'Lineage',
      deepState: {
        graphData: {
          name: `Explore: ${display}`,
          nodes: [
            {
              id: `node-${currentItem.id}-${Date.now()}`,
              objectId: currentItem.id,
              objectTypeId: '',
              objectTypeName: display,
              color: currentItemKind === 'unstructured' ? UNSTRUCTURED_COLOR : DATASET_COLOR,
              icon: 'th',
              label: display,
              properties: {
                datasetId: currentItem.id,
                table: itemName,
                schema: currentSchema?.name,
                columnCount: descriptorSchema.length || currentItem.column_count,
              },
              x: 0,
              y: 0,
              isLineageMode: true,
            },
          ],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
        },
      },
    });
  }, [currentItem, currentItemKind, itemName, currentSchema, descriptorSchema, router, slug]);

  return (
    <>
      <PlatformSidebar
        activeId="catalog.warehouse-explorer"
        expanded={sidebarExpanded}
        onExpandedChange={setSidebarExpanded}
        onNavigate={(id) => {
          const href = platformNavHref(id, slug);
          if (href) router.push(href);
        }}
      />
      <div
        className={styles.shell}
        style={{ marginInlineStart: sidebarExpanded ? PLATFORM_SIDEBAR_WIDTH : PLATFORM_SIDEBAR_WIDTH_COLLAPSED }}
      >
        <div className={styles.topBarTint}>
          <AppTopBar
            iconNode={<BareMetalServer size={24} style={{ color: TOPBAR_ICON_COLOR }} />}
            iconColor={TOPBAR_ICON_COLOR}
            iconBg={TOPBAR_ICON_BG}
            onIconClick={goHome}
            content={<span className={styles.breadcrumb}>Catalog</span>}
            right={
              <>
                <IconButton kind="ghost" size="sm" label="Settings">
                  <Settings size={16} />
                </IconButton>
                <IconButton kind="ghost" size="sm" label="Notifications">
                  <Notification size={16} />
                </IconButton>
                <IconButton
                  kind="ghost"
                  size="sm"
                  label="Rubix AI"
                  autoAlign
                  className={styles.rubixButton}
                  onClick={() => setRubixOpen((o) => !o)}
                >
                  <img src="/logos/rubix.svg" alt="" width={22} height={22} className={styles.rubixLogo} />
                </IconButton>
                <UserButton afterSignOutUrl={getAppRootUrl('/sign-in')} />
              </>
            }
          />
        </div>

        <div className={styles.body}>
          {treeIsError ? (
            <div className={styles.treeSidebar}>
              <ActionableNotification
                inline
                kind="error"
                lowContrast
                title="Couldn't load the Warehouse"
                subtitle={treeError?.message}
                actionButtonLabel="Retry"
                onActionButtonClick={() => treeQuery.refetch()}
                hideCloseButton
              />
            </div>
          ) : (
            <WarehouseTreeSidebar
              catalogs={catalogs}
              shares={shares}
              connections={connections}
              selection={selection}
              favoriteIds={favoriteIds}
              onSelectScope={setSelection}
              onToggleFavorite={handleToggleFavorite}
              onStartRename={startRename}
              creatingCatalog={creatingCatalog}
              onNewDatabase={openCatalogModal}
              onNewConnection={openNewConnection}
              onCreatingCatalogChange={(name) => setCreatingCatalog((c) => (c ? { ...c, name } : c))}
              onCreatingCatalogCommit={commitCreatingCatalog}
              onCreatingCatalogCancel={() => setCreatingCatalog(null)}
              renaming={renaming}
              onRenamingChange={(value) => setRenaming((r) => (r ? { ...r, value } : r))}
              onRenamingCommit={commitRename}
              onRenamingCancel={() => setRenaming(null)}
            />
          )}

          <div className={styles.content}>
            {treeLoading ? (
              <SkeletonText paragraph lineCount={6} />
            ) : selection.kind === 'home' ? (
              <div className={styles.homeEmptyState}>
                <TreeView size={32} className={styles.homeEmptyStateIcon} />
                <h3 className={styles.homeEmptyStateTitle}>Nothing selected</h3>
                <p className={styles.homeEmptyStateDesc}>
                  Select a database, schema, or table from the Catalog Explorer to start exploring.
                </p>
              </div>
            ) : selection.kind === 'catalog' && currentCatalog ? (
              <CatalogDetail
                catalog={currentCatalog}
                onSaveComment={(c) => saveCatalogComment(currentCatalog.id, c)}
                onCreateSchema={() => openSchemaModal(currentCatalog.id)}
                onOpenSchema={(schemaId) => openSchema(currentCatalog.id, schemaId)}
                onNavigateHome={goHome}
              />
            ) : selection.kind === 'schema' && currentCatalog && currentSchema ? (
              <SchemaDetail
                catalog={currentCatalog}
                schema={currentSchema}
                onSaveComment={(c) => saveSchemaComment(currentSchema.id, c)}
                onSelectItem={(itemId, itemKind) => openItem(currentCatalog.id, currentSchema.id, itemId, itemKind)}
                onNavigateHome={goHome}
                onNavigateCatalog={() => openCatalog(currentCatalog.id)}
                onCreateVolume={() => openDestPicker('media-set')}
              />
            ) : selection.kind === 'item' && currentCatalog && currentSchema && currentItem ? (
              <ItemDetail
                item={currentItem}
                itemKind={selection.itemKind}
                catalogName={currentCatalog.name}
                schemaName={currentSchema.name}
                descriptor={itemData?.descriptor}
                history={itemData?.history ?? []}
                onSaveDescription={(v) => saveDatasetDescription(currentItem.id, v)}
                onNavigateHome={goHome}
                onNavigateCatalog={() => openCatalog(currentCatalog.id)}
                onNavigateSchema={() => openSchema(currentCatalog.id, currentSchema.id)}
                onOpenPreview={onOpenPreview}
                onOpenSqlConsole={onOpenSqlConsole}
                onOpenJupyter={onOpenJupyter}
                onDownloadCsv={onDownloadCsv}
                onCreatePipeline={onCreatePipeline}
                onSeeInLineage={onSeeInLineage}
              />
            ) : selection.kind === 'connection' && currentConnection ? (
              <ConnectionDetail connection={currentConnection} onNavigateHome={goHome} onOpenSqlConsole={onOpenSqlConsole} />
            ) : (
              <SkeletonText paragraph lineCount={6} />
            )}
          </div>

          <RubixChatPanel open={rubixOpen} onClose={() => setRubixOpen(false)} />
        </div>
      </div>

      {schemaModal && (
        <CreateSchemaModal
          open
          catalogName={schemaModal.catalogName}
          existingNames={schemaModal.existingNames}
          ownerEmail={schemaModal.ownerEmail}
          busy={createSchema.isPending}
          error={schemaModalError}
          onCancel={() => setSchemaModal(null)}
          onSubmit={handleSubmitSchema}
        />
      )}

      {catalogModal && (
        <CreateCatalogModal
          open
          existingNames={catalogModal.existingNames}
          busy={createCatalog.isPending}
          error={catalogModalError}
          onCancel={() => setCatalogModal(null)}
          onSubmit={handleSubmitCatalog}
        />
      )}

      {destPicker && (
        <Modal
          open
          modalHeading="Choose a destination"
          primaryButtonText="Continue"
          secondaryButtonText="Cancel"
          primaryButtonDisabled={!warehouseDest}
          onRequestClose={() => setDestPicker(null)}
          onRequestSubmit={() => {
            const kind = destPicker.kind;
            setDestPicker(null);
            if (kind === 'upload') setUploadOpen(true);
            else setMediaSetOpen(true);
          }}
        >
          <p className={styles.sectionLabel}>
            Pick the Warehouse database and schema. Files land at <strong>{destLabel}</strong>.
          </p>
          <WarehouseDestinationCard value={warehouseDest} onChange={setWarehouseDest} />
        </Modal>
      )}

      {uploadOpen && (
        <UploadFilesModal
          staged
          onCancel={() => setUploadOpen(false)}
          onFiles={() => setUploadOpen(false)}
          onStagedUpload={(p) => {
            setUploadOpen(false);
            void uploadToWarehouse({ files: p.files, kind: p.kind, schemaLabel: p.schemaLabel, multimodal: p.multimodal });
          }}
        />
      )}

      {mediaSetOpen && (
        <CreateMediaSetModal locationName={destLabel} onCancel={() => setMediaSetOpen(false)} onCreate={createMediaSetWarehouse} />
      )}
    </>
  );
}
