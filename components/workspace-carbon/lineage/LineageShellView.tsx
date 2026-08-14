// components/workspace-carbon/lineage/LineageShellView.tsx
// Migracion del SHELL de Lineage (breadcrumb, toolbar flotante, legend,
// controles de zoom, estado vacio) a Carbon Design System — ver
// components/workspace/tabs/lineage/graph/LineageEditor.tsx +
// GraphToolbar.tsx (el original, tokens --ws-*, iconos Blueprint via
// renderIconByName) para la referencia 1:1 de que se esta migrando.
//
// Deliberadamente NO incluye la interfaz de artefactos: sin AddObjectsModal,
// sin canvas SVG real de nodos/edges, sin contenido de sidebar (Layers/
// Selection/Schedules), sin editor de color-groups del Legend, sin
// AnnotationLayer/FlowParticleLayer, sin SaveToProjectModal. Los controles
// que dependen de eso quedan visualmente completos pero inertes — mismo
// criterio que los botones fantasma de CarbonSqlEditor antes de enlazarse.
'use client';

import { useState, useEffect, type ComponentType } from 'react';
import { Breadcrumb, BreadcrumbItem, IconButton } from '@carbon/react';
import {
  Add, Search, Cursor_1, Grid, Draw, TrashCan, Undo, Redo, Flow,
  ChevronDown, Network_3, Calendar,
  FitToScreen, ZoomIn, ZoomOut,
  Tree, TreeViewAlt, ArrowsHorizontal,
  IbmCloudPakMantaAutomatedDataLineage, Checkmark,
  Layers, Filter, Settings, Close,
  Cube, Lightning, Db2Database, Datastore, Table, Folder, Time, Star, UserMultiple,
} from '@carbon/icons-react';
import AppTopBar, { TopBarButton } from '@/components/workspace-carbon/shared/AppTopBar';
import FolderPickerModal, { type FolderPickerResult } from '@/components/workspace-carbon/files/FolderPickerModal';
import styles from './lineageshell.module.css';

// ============================================================================
// LAYOUT DROPDOWN — mismas 5 opciones que GraphToolbar.tsx (LAYOUTS),
// re-iconizadas en Carbon. Umbral de 3 seleccionados igual que el original
// (LAYOUT_MIN_SELECTION) — aqui siempre deshabilitado: no hay seleccion
// posible sin artefactos reales en el canvas.
// ============================================================================

type LayoutOption = { id: string; label: string; shortcut: string; Icon: ComponentType<{ size?: number }> };

const LAYOUT_OPTIONS: LayoutOption[] = [
  { id: 'hierarchy', label: 'Hierarchy', shortcut: 'L', Icon: Tree },
  { id: 'vertical-hierarchy', label: 'Vertical hierarchy', shortcut: 'V', Icon: TreeViewAlt },
  { id: 'force', label: 'Force-directed', shortcut: 'U', Icon: Network_3 },
  { id: 'grid', label: 'Grid', shortcut: 'G', Icon: Grid },
  { id: 'horizontal', label: 'Horizontal', shortcut: 'H', Icon: ArrowsHorizontal },
];

// ============================================================================
// TOOLBAR CHIP — Carbon no trae un "icono en caja + etiqueta debajo"; se
// construye local re-tokenizando el grammar de .toolbarBtn/.toolbarBtnChip/
// .toolbarBtnLabel del graph.module.css original.
// ============================================================================

function ToolbarChip({
  Icon, label, active, disabled, hasCaret, onClick,
}: {
  Icon: ComponentType<{ size?: number }>;
  label: string;
  active?: boolean;
  disabled?: boolean;
  hasCaret?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`${styles.chip} ${active ? styles.chipActive : ''}`}
      disabled={disabled}
      onClick={onClick}
      title={label}
    >
      <span className={styles.chipBox}><Icon size={17} /></span>
      <span className={styles.chipLabel}>{label}</span>
      {hasCaret && <ChevronDown size={10} className={styles.chipCaret} />}
    </button>
  );
}

// ============================================================================
// RIGHT RAIL — collapsed icon rail on the canvas edge, styled after the
// Jupyter notebook frame's left rail (components/workspace/tabs/jupyter/
// JupyterTab.tsx EmbedLeftRail + jupyter.module.css .leftRail/.railItem):
// 36px icon buttons, top/bottom grouping, hairline divider — but 56px
// wide, not Jupyter's 48px, so the collapsed strip's edge lines up with
// AppTopBar's own .iconBlock (56px, same as Carbon Flows' sidebar —
// app/(app)/[slug]/dataprep/dataprep.module.css). Re-tokenized locally to
// --cds-* rather than importing the Jupyter component. Nothing behind it
// opens yet — every item is inert.
// ============================================================================

function RailItem({
  Icon, label, active, onClick,
}: {
  Icon: ComponentType<{ size?: number }>;
  label: string;
  active?: boolean;
  onClick?: () => void;
}) {
  const disabled = !onClick;
  return (
    <button
      type="button"
      className={`${styles.railItem} ${active ? styles.railItemActive : ''}`}
      title={disabled ? `${label} — coming soon` : label}
      aria-label={label}
      aria-pressed={onClick ? active : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={18} />
    </button>
  );
}

// ============================================================================
// LEFT RAIL — a single anchored sidebar, not a fixed rail + separate
// floating panel. Collapsed it's the 56px icon strip; clicking "Data
// Lineage" widens the SAME pinned element to show the old lineage right
// sidebar's home screen (see components/workspace/tabs/lineage/graph/
// LineageSidebar.tsx, its default "categories" view around line 1259) —
// only that home screen, none of the per-category list views — then
// collapses back to icons-only. Re-tokenized to Carbon. Pinned to the
// left edge of the canvas (moved from the right per feedback).
// ============================================================================

type ArtifactCategoryId =
  | 'object_types' | 'action_types' | 'data_sources' | 'warehouse' | 'datasets'
  | 'projects' | 'recent_files' | 'favorites' | 'shared';

const ARTIFACT_CATEGORIES: { id: ArtifactCategoryId; label: string; Icon: ComponentType<{ size?: number }> }[] = [
  { id: 'object_types', label: 'Object Types', Icon: Cube },
  { id: 'action_types', label: 'Action Types', Icon: Lightning },
  { id: 'data_sources', label: 'Data Sources', Icon: Db2Database },
  { id: 'warehouse', label: 'Warehouse', Icon: Datastore },
  { id: 'datasets', label: 'Datasets', Icon: Table },
  { id: 'projects', label: 'All projects', Icon: Folder },
  { id: 'recent_files', label: 'Recent files', Icon: Time },
  { id: 'favorites', label: 'Favorites', Icon: Star },
  { id: 'shared', label: 'Shared with you', Icon: UserMultiple },
];

function LeftRail({ artifactsOpen, onToggleArtifacts }: { artifactsOpen: boolean; onToggleArtifacts: () => void }) {
  // Mount-through-exit trick (same as the original LineageSidebar) so the
  // content pane's collapse animates instead of popping out instantly.
  const [render, setRender] = useState(artifactsOpen);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (artifactsOpen) {
      setRender(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setShown(true)); });
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }
    setShown(false);
    const tm = setTimeout(() => setRender(false), 300);
    return () => clearTimeout(tm);
  }, [artifactsOpen]);

  return (
    <div className={styles.leftRail}>
      <nav className={styles.railStrip} aria-label="Lineage tools">
        <div className={styles.railGroup}>
          <RailItem Icon={Network_3} label="Data Lineage" active={artifactsOpen} onClick={onToggleArtifacts} />
          <RailItem Icon={Layers} label="Layers" />
          <RailItem Icon={Filter} label="Filter" />
        </div>
        <div className={styles.railGroupBottom}>
          <RailItem Icon={Settings} label="Settings" />
        </div>
      </nav>

      {render && (
        <div className={styles.railContent} style={{ width: shown ? 320 : 0, opacity: shown ? 1 : 0 }}>
          <div className={styles.artifactPanelHeader}>
            <div className={styles.artifactPanelTitle}>
              <Network_3 size={16} style={{ color: '#2d72d2' }} />
              <span>Data Lineage</span>
            </div>
            <IconButton kind="ghost" size="sm" label="Collapse" onClick={onToggleArtifacts}>
              <Close size={16} />
            </IconButton>
          </div>
          <div className={styles.artifactPanelBody}>
            {ARTIFACT_CATEGORIES.map(({ id, label, Icon }) => (
              <button key={id} type="button" className={styles.artifactMenuRow}>
                <span className={styles.artifactMenuIcon}><Icon size={16} /></span>
                <span className={styles.artifactMenuLabel}>{label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

interface LineageShellViewProps {
  /** Deep-link desde Files (openProjectFile, kind='lineage_exploration') —
   *  hoy solo trae el nombre real en vez de "Untitled canvas". No hay carga
   *  del canvas guardado todavia (no hay contenido real que cargar, ver
   *  cabecera del archivo): esto es identidad, no estado. */
  deepState?: { fileId?: string; name?: string } | null;
}

export default function LineageShellView({ deepState }: LineageShellViewProps) {
  // ── Breadcrumb / nombre del canvas (renombrable, sin persistencia) ──
  const [canvasName, setCanvasName] = useState(deepState?.name || 'Untitled exploration');
  const [isEditingName, setIsEditingName] = useState(false);

  // ── Toolbar: dropdowns + toggles ──
  const [openDropdown, setOpenDropdown] = useState<'search' | 'select' | 'layout' | null>(null);
  const [composeActive, setComposeActive] = useState(false);
  const [flowsActive, setFlowsActive] = useState(false);

  // ── Legend placeholder ──
  const [legendOpen, setLegendOpen] = useState(false);

  // ── Vista: toggles + zoom (con una pequena animacion real sobre el
  //    glifo del estado vacio — no hay canvas real que zoomear todavia). ──
  const [lineageToggleActive, setLineageToggleActive] = useState(false);
  const [schedulesToggleActive, setSchedulesToggleActive] = useState(false);
  // Shared by the toolbar button, the rail icon, and the empty-state link —
  // all three open/close the same ArtifactPanel and stay mutually exclusive
  // with Schedules, mirroring the original LineageEditor toggle pair.
  const toggleLineagePanel = () => setLineageToggleActive((v) => { const next = !v; if (next) setSchedulesToggleActive(false); return next; });
  const openLineagePanel = () => { setLineageToggleActive(true); setSchedulesToggleActive(false); };
  const [zoom, setZoom] = useState(1);
  const zoomIn = () => setZoom((z) => Math.min(2, +(z * 1.15).toFixed(2)));
  const zoomOut = () => setZoom((z) => Math.max(0.5, +(z / 1.15).toFixed(2)));
  const zoomFit = () => setZoom(1);

  const toggleDropdown = (key: 'search' | 'select' | 'layout') => {
    setOpenDropdown((prev) => (prev === key ? null : key));
  };

  // ── Guardado real — abre el mismo FolderPickerModal que el paso 2 del
  //    wizard de New Source (mode="files", vivo contra /api/files) y crea la
  //    fila file_items con kind='lineage_exploration' al confirmar. El canvas
  //    en si sigue sin persistirse (no hay artefactos todavia que guardar en
  //    metadata) — esto guarda la ENTIDAD, no su contenido. Nombre y
  //    descripcion se piden en el propio picker (nameField/descriptionField)
  //    en vez de asumir el "Untitled canvas" generico del breadcrumb. ──
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveDescription, setSaveDescription] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [savedPath, setSavedPath] = useState<string | null>(null);

  const openSavePicker = () => {
    setSaveState('idle');
    setSaveName(canvasName === 'Untitled canvas' ? '' : canvasName);
    setSaveDescription('');
    setPickerOpen(true);
  };

  const handleConfirmSave = async (folder: FolderPickerResult) => {
    const name = saveName.trim();
    if (!name) return;
    setPickerOpen(false);
    setSaveState('saving');
    try {
      const resp = await fetch('/api/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          kind: 'lineage_exploration',
          parentId: folder.id,
          metadata: saveDescription.trim() ? { description: saveDescription.trim() } : undefined,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.message || data?.error || 'Failed to save');
      setCanvasName(name);
      setSavedPath(folder.path || 'Files');
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  };

  return (
    <div className={styles.container}>
      <div className={styles.topBarTint}>
        <AppTopBar
          iconNode={<IbmCloudPakMantaAutomatedDataLineage size={24} style={{ fill: '#C9A227' }} />}
          iconColor="#C9A227"
          iconBg="rgba(255,196,0,0.12)"
          content={
            <Breadcrumb noTrailingSlash className={styles.breadcrumb}>
              <BreadcrumbItem href="#" onClick={(e: React.MouseEvent) => e.preventDefault()}>Lineage</BreadcrumbItem>
              {isEditingName ? (
                <input
                  className={styles.nameInput}
                  value={canvasName}
                  onChange={(e) => setCanvasName(e.target.value)}
                  onBlur={() => setIsEditingName(false)}
                  onKeyDown={(e) => { if (e.key === 'Enter') setIsEditingName(false); }}
                  autoFocus
                />
              ) : (
                <BreadcrumbItem href="#" isCurrentPage onClick={(e: React.MouseEvent) => e.preventDefault()}>
                  <span onDoubleClick={() => setIsEditingName(true)}>{canvasName}</span>
                </BreadcrumbItem>
              )}
            </Breadcrumb>
          }
          right={
            saveState === 'saved' ? (
              <span className={styles.savedStatus}>
                <Checkmark size={14} />
                Saved to {savedPath}
              </span>
            ) : (
              <>
                {saveState === 'error' && <span className={styles.saveError}>Save failed</span>}
                <TopBarButton
                  variant="primary"
                  disabled={saveState === 'saving'}
                  onClick={openSavePicker}
                >
                  {saveState === 'saving' ? 'Saving…' : 'Save new…'}
                </TopBarButton>
              </>
            )
          }
        />
      </div>

      <div className={styles.body}>
        <LeftRail artifactsOpen={lineageToggleActive} onToggleArtifacts={toggleLineagePanel} />

        <div className={styles.canvas}>
          {/* ── Toolbar flotante centrada ── */}
          <div className={styles.toolbar}>
            <div className={styles.toolbarGroup}>
              <ToolbarChip Icon={Add} label="Add" />
              <div className={styles.chipAnchor}>
                <ToolbarChip Icon={Search} label="Search" hasCaret active={openDropdown === 'search'} onClick={() => toggleDropdown('search')} />
                {openDropdown === 'search' && (
                  <div className={styles.dropdownPanel}>
                    <p className={styles.dropdownPlaceholder}>Search Around looks for objects connected to the current selection.</p>
                  </div>
                )}
              </div>
            </div>

            <div className={styles.toolbarDivider} />

            <div className={styles.toolbarGroup}>
              <div className={styles.chipAnchor}>
                <ToolbarChip Icon={Cursor_1} label="Select" hasCaret active={openDropdown === 'select'} onClick={() => toggleDropdown('select')} />
                {openDropdown === 'select' && (
                  <div className={styles.dropdownPanel}>
                    <p className={styles.dropdownPlaceholder}>Choose how clicking and dragging selects nodes on the canvas.</p>
                  </div>
                )}
              </div>
              <div className={styles.chipAnchor}>
                <ToolbarChip Icon={Grid} label="Layout" hasCaret active={openDropdown === 'layout'} onClick={() => toggleDropdown('layout')} />
                {openDropdown === 'layout' && (
                  <div className={styles.dropdownPanel}>
                    <div className={styles.dropdownHeader}>Layout all nodes</div>
                    <div className={styles.dropdownDivider} />
                    {LAYOUT_OPTIONS.map((opt) => (
                      <button key={opt.id} type="button" className={styles.dropdownItem} disabled>
                        <opt.Icon size={16} />
                        <span className={styles.dropdownItemLabel}>{opt.label}</span>
                        <span className={styles.dropdownItemShortcut}>{opt.shortcut}</span>
                      </button>
                    ))}
                    <div className={styles.dropdownFootnote}>Select 3+ objects to enable</div>
                  </div>
                )}
              </div>
            </div>

            <div className={styles.toolbarDivider} />

            <div className={styles.toolbarGroup}>
              <ToolbarChip Icon={Draw} label="Compose" active={composeActive} onClick={() => setComposeActive((v) => !v)} />
              <ToolbarChip Icon={TrashCan} label="Remove" disabled />
            </div>

            <div className={styles.toolbarDivider} />

            <div className={styles.toolbarGroup}>
              <ToolbarChip Icon={Undo} label="Undo" disabled />
              <ToolbarChip Icon={Redo} label="Redo" disabled />
            </div>

            <div className={styles.toolbarDivider} />

            <ToolbarChip Icon={Flow} label="Flows" active={flowsActive} onClick={() => setFlowsActive((v) => !v)} />
          </div>

          {/* ── Legend + toggle de vista (arriba-derecha) ── */}
          <div className={styles.legendCluster}>
            <div className={styles.chipAnchor}>
              <button type="button" className={styles.legendPill} onClick={() => setLegendOpen((v) => !v)}>
                Legend
                <ChevronDown size={14} />
              </button>
              {legendOpen && (
                <div className={styles.dropdownPanel}>
                  <p className={styles.dropdownPlaceholder}>No color groups yet.</p>
                </div>
              )}
            </div>
            <button
              type="button"
              className={`${styles.viewBtn} ${lineageToggleActive ? styles.viewBtnActive : ''}`}
              title="Data Lineage"
              onClick={toggleLineagePanel}
            >
              <Network_3 size={15} />
            </button>
          </div>

          <div className={styles.scheduleCluster}>
            <button
              type="button"
              className={`${styles.viewBtn} ${schedulesToggleActive ? styles.viewBtnActive : ''}`}
              title="Schedules"
              onClick={() => setSchedulesToggleActive((v) => { const next = !v; if (next) setLineageToggleActive(false); return next; })}
            >
              <Calendar size={15} />
            </button>
          </div>

          <div className={styles.zoomCluster}>
            <button type="button" className={styles.viewBtn} title="Fit to view" onClick={zoomFit}>
              <FitToScreen size={15} />
            </button>
            <button type="button" className={styles.viewBtn} title="Zoom in" disabled={zoom >= 2} onClick={zoomIn}>
              <ZoomIn size={15} />
            </button>
            <button type="button" className={styles.viewBtn} title="Zoom out" disabled={zoom <= 0.5} onClick={zoomOut}>
              <ZoomOut size={15} />
            </button>
          </div>

          {/* ── Estado vacio ── */}
          <div className={styles.canvasEmpty} style={{ transform: `translate(-50%, -50%) scale(${zoom})` }}>
            <IbmCloudPakMantaAutomatedDataLineage size={64} className={styles.emptyGlyph} style={{ fill: '#8b8b96' }} />
            <p className={styles.canvasEmptyPhrase}>
              <button type="button" className={styles.canvasEmptyLink}>Add objects</button>
              {' '}or{' '}
              <button type="button" className={styles.canvasEmptyLink} onClick={openLineagePanel}>add artifacts</button>
              {' '}to start exploring.
            </p>
          </div>
        </div>
      </div>

      <FolderPickerModal
        open={pickerOpen}
        itemCount={1}
        itemLabel="lineage exploration"
        confirmLabel="Save here"
        nameField={{
          value: saveName,
          onChange: setSaveName,
          label: 'Name',
          placeholder: 'e.g. Customer churn lineage',
        }}
        descriptionField={{
          value: saveDescription,
          onChange: setSaveDescription,
          label: 'Description (optional)',
          placeholder: 'What does this exploration trace?',
        }}
        onCancel={() => setPickerOpen(false)}
        onConfirm={handleConfirmSave}
      />
    </div>
  );
}
