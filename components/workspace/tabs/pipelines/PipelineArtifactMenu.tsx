'use client';

// Official right-click context menu for pipeline artifacts. Each artifact
// kind composes its menu from shared sections; the renderer is the generic
// PipelineNodeContextMenu.

import React from 'react';
import { Check, PlusCircle, AlertCircle } from 'lucide-react';
import PipelineNodeContextMenu, { type PipelineContextMenuItem } from './PipelineNodeContextMenu';
import ColorEditorPanel from '@/components/workspace/tabs/lineage/graph/ColorEditorPanel';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { parseClipboardImport, type ClipboardImport } from '@/lib/pipelines/parseClipboardImport';
import type { ReadMode } from '@/lib/pipelines/readMode';
import { CHECKPOINT_STRATEGY_LABEL, type CheckpointStrategy } from '@/lib/pipelines/checkpointStrategy';
import type { ColorGroup } from './PipelineLegend';
import menuStyles from './pipelineNodeContextMenu.module.css';

const NEW_COLOR_PALETTE = [
  '#d9822b', '#2d72d2', '#15803d', '#8b5cf6',
  '#db2777', '#0891b2', '#ca8a04', '#dc2626',
];

export type ArtifactKind =
  | 'dataset'
  | 'transform_path'
  | 'pipeline_split'
  | 'pipeline_join'
  | 'model'
  | 'pipeline_output'
  | 'source';

const RENAME_ICON = 'text-highlight';

const divider = (id: string): PipelineContextMenuItem => ({ id, label: '', divider: true });

// Copy + Paste are available on every artifact; Duplicate is gated —
// datasets and source connectors don't duplicate (`canDuplicate=false`).
const clipboard = (canDuplicate: boolean): PipelineContextMenuItem[] => [
  { id: 'copy', label: 'Copy', iconName: 'duplicate' },
  { id: 'paste', label: 'Paste', iconName: 'clipboard', submenu: true, flyoutWidth: 262 },
  { id: 'duplicate', label: 'Duplicate', iconName: 'duplicate', disabled: !canDuplicate },
];

const READ_MODE: PipelineContextMenuItem = { id: 'read-mode', label: 'Read mode', iconName: 'th', submenu: true };
const COLOR: PipelineContextMenuItem[] = [
  { id: 'color-nodes', label: 'Color nodes', iconName: 'tint', submenu: true },
  // Single toggling entry — label/icon/action flip to Expand when the
  // node's color group is already collapsed (resolved at render below).
  { id: 'collapse-colors', label: 'Collapse colors', iconName: 'collapse-all' },
];
const HIDE: PipelineContextMenuItem = { id: 'hide-nodes', label: 'Hide nodes', iconName: 'eye-off' };
const REMOVE: PipelineContextMenuItem = { id: 'remove', label: 'Remove node', iconName: 'remove' };

const DATASET_MENU: PipelineContextMenuItem[] = [
  { id: 'open', label: 'Open', iconName: 'document-open' },
  { id: 'actions', label: 'Actions', submenu: true },
  { id: 'rename', label: 'Rename', iconName: RENAME_ICON },
  { id: 'copy-rid', label: 'Copy RID' },
  divider('d1'),
  ...clipboard(false),
  divider('d2'),
  READ_MODE,
  ...COLOR,
  divider('d3'),
  HIDE,
  divider('d4'),
  REMOVE,
];

const SOURCE_MENU: PipelineContextMenuItem[] = [
  { id: 'open-source', label: 'Open source in Data Gateway', iconName: 'database' },
  { id: 'rename', label: 'Rename', iconName: RENAME_ICON, submenu: true, disabled: true },
  divider('s1'),
  ...clipboard(false),
  divider('s2'),
  { id: 'color-nodes', label: 'Color nodes', iconName: 'tint', submenu: true },
  { id: 'collapse-colors', label: 'Collapse colors', iconName: 'collapse-all' },
  divider('s3'),
  HIDE,
  divider('s4'),
  REMOVE,
];

// transform_path / pipeline_split / pipeline_join / model / pipeline_output share
// this shape; only the artifact-specific item before Remove differs.
function operatorMenu(special: PipelineContextMenuItem): PipelineContextMenuItem[] {
  return [
    { id: 'edit', label: 'Edit', iconName: 'edit' },
    { id: 'rename', label: 'Rename', iconName: RENAME_ICON, submenu: true },
    divider('o1'),
    ...clipboard(true),
    divider('o2'),
    ...COLOR,
    divider('o3'),
    HIDE,
    divider('o4'),
    special,
    divider('o5'),
    REMOVE,
  ];
}

const OPERATOR_MENU = operatorMenu({ id: 'checkpoint', label: 'Checkpoint', iconName: 'flag', submenu: true });
const OUTPUT_MENU = operatorMenu({ id: 'assign-job-group', label: 'Assign job group', iconName: 'wrench', submenu: true });

export function artifactMenuItems(kind: ArtifactKind): PipelineContextMenuItem[] {
  switch (kind) {
    case 'dataset':
      return DATASET_MENU;
    case 'source':
      return SOURCE_MENU;
    case 'pipeline_output':
      return OUTPUT_MENU;
    case 'transform_path':
    case 'pipeline_split':
    case 'pipeline_join':
    case 'model':
      return OPERATOR_MENU;
    default:
      return DATASET_MENU;
  }
}

// Dataset ▸ Actions flyout — Foundry-style action list. Each row dispatches
// a distinct action id through the menu's onAction; the canvas owns what each
// one does (navigate / download / etc.).
const DATASET_ACTIONS: { id: string; label: string; iconName: string }[] = [
  { id: 'open',              label: 'Open',                    iconName: 'document-open' },
  { id: 'analyze-jupyter',   label: 'Analyze in Jupyter',      iconName: 'console' },
  { id: 'create-pipeline',   label: 'Create new pipeline',     iconName: 'flow-branch' },
  { id: 'create-object-type', label: 'Create new object type', iconName: 'cube-add' },
  { id: 'download-csv',      label: 'Download as CSV',         iconName: 'download' },
  { id: 'explore-canvas',    label: 'See in lineage',          iconName: 'data-lineage' },
  { id: 'train-studio',      label: 'Train in Training Studio', iconName: 'predictive-analysis' },
];

// A dataset-shaped artifact can be a first-class dataset OR one of two
// "not-yet-first-class" uploads; the Actions list narrows accordingly:
//   · 'dataset'       — full set (a real dataset / a manual table).
//   · 'unstructured'  — a raw upload with a schema: can be analysed /
//                       piped / explored, but NOT promoted to an object
//                       type nor trained on until it's a real dataset.
//   · 'media_set'     — binary blobs, no tabular schema: only open / pipe
//                       / explore make sense.
export type DatasetActionVariant = 'dataset' | 'unstructured' | 'media_set';

const UNSTRUCTURED_ACTIONS = DATASET_ACTIONS.filter(
  (a) => a.id !== 'create-object-type' && a.id !== 'train-studio',
);

const MEDIA_SET_ACTIONS = DATASET_ACTIONS.filter(
  (a) => a.id === 'open' || a.id === 'create-pipeline' || a.id === 'explore-canvas',
);

function datasetActionsFor(variant: DatasetActionVariant) {
  if (variant === 'media_set') return MEDIA_SET_ACTIONS;
  if (variant === 'unstructured') return UNSTRUCTURED_ACTIONS;
  return DATASET_ACTIONS;
}

// Paste ▸ flyout — a paste field that accepts a `builder-copy-v2`
// envelope (from Copy) OR dataset RIDs, validates the input, and on
// success hands the parsed import up to the canvas. Format errors are
// surfaced inline so the user never leaves the mini menu.
function PastePanel({ onImport, onClose }: { onImport: (value: ClipboardImport) => void; onClose: () => void }) {
  const [value, setValue] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);

  // Focus the field as soon as the flyout opens — the user came here to paste.
  React.useEffect(() => { inputRef.current?.focus(); }, []);

  const submit = () => {
    const res = parseClipboardImport(value);
    if (!res.ok) { setError(res.error); return; }
    onImport(res.value);
    onClose();
  };

  return (
    <div className={menuStyles.pastePanel}>
      <div className={menuStyles.pasteHeader}>Paste transforms or dataset RIDs to import to graph</div>
      <div className={menuStyles.pasteInputRow}>
        <textarea
          ref={inputRef}
          className={`${menuStyles.pasteInput}${error ? ` ${menuStyles.invalid}` : ''}`}
          placeholder="Paste data here"
          rows={1}
          value={value}
          spellCheck={false}
          onChange={(e) => { setValue(e.target.value); if (error) setError(null); }}
          onKeyDown={(e) => {
            // Enter submits; Shift+Enter keeps a newline for multi-line JSON.
            // Escape falls through to the menu's handler (cancels the menu).
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
          }}
        />
        <button
          type="button"
          className={menuStyles.pasteSubmit}
          onClick={submit}
          disabled={!value.trim()}
          aria-label="Import"
        >
          <Check size={15} />
        </button>
      </div>
      {error && (
        <div className={menuStyles.pasteError} role="alert">
          <AlertCircle size={13} />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}

function ActionsSubmenu({ items, onAction }: { items: { id: string; label: string; iconName: string }[]; onAction: (id: string) => void }) {
  return (
    <>
      {items.map((a) => (
        <button key={a.id} type="button" className={menuStyles.colorRow} onClick={() => onAction(a.id)}>
          <span className={menuStyles.icon}>{renderIconByName(a.iconName, 16, 'currentColor')}</span>
          <span className={menuStyles.colorName}>{a.label}</span>
        </button>
      ))}
    </>
  );
}

// Dataset ▸ Read mode flyout — Snapshot vs Incremental input computation.
// The check follows the node's persisted mode; picking a row commits it
// (the canvas writes it to node.data → spec autosave → DB). "Example"
// opens the "Computation modes for inputs" help modal.
function ReadModeSubmenu({ current, onSelect, onShowExample }: {
  current: ReadMode;
  onSelect: (mode: ReadMode) => void;
  onShowExample: () => void;
}) {
  const Row = ({ mode, label }: { mode: ReadMode; label: string }) => (
    <button type="button" className={menuStyles.colorRow} onClick={() => onSelect(mode)}>
      <span className={menuStyles.colorName}>{label}</span>
      {current === mode && <Check size={14} className={menuStyles.colorCheck} />}
    </button>
  );
  return (
    <>
      <Row mode="snapshot" label="Snapshot" />
      <Row mode="incremental" label="Incremental" />
      <div className={menuStyles.divider} />
      <button type="button" className={menuStyles.colorRow} onClick={onShowExample}>
        <span className={menuStyles.icon}>{renderIconByName('help', 16, 'currentColor')}</span>
        <span className={menuStyles.colorName}>Example</span>
      </button>
    </>
  );
}

// Flyout content for "Checkpoint" (transform / split / join / model). A
// checkpoint persists the artifact's output so downstream builds can
// resume from it. "Mark as checkpoint" toggles that; "Configure
// strategy" (the retention / refresh policy) is disabled until the
// checkpoint backend lands.
function CheckpointSubmenu({ isCheckpoint, checkpointStrategy, onAction }: {
  isCheckpoint: boolean;
  checkpointStrategy: CheckpointStrategy;
  onAction: (id: string) => void;
}) {
  return (
    <>
      <button type="button" className={menuStyles.colorRow} onClick={() => onAction('mark-checkpoint')}>
        <span className={menuStyles.icon}>{renderIconByName('flag', 16, 'currentColor')}</span>
        <span className={menuStyles.colorName}>{isCheckpoint ? 'Unmark checkpoint' : 'Mark as checkpoint'}</span>
      </button>
      <button
        type="button"
        className={menuStyles.colorRow}
        disabled={!isCheckpoint}
        style={!isCheckpoint ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
        onClick={isCheckpoint ? () => onAction('configure-strategy') : undefined}
      >
        <span className={menuStyles.icon}>{renderIconByName('cog', 16, 'currentColor')}</span>
        <span className={menuStyles.colorName}>Configure strategy</span>
        {isCheckpoint && <span className={menuStyles.shortcut}>{CHECKPOINT_STRATEGY_LABEL[checkpointStrategy]}</span>}
      </button>
    </>
  );
}

// Flyout content for "Color nodes" — lists the legend's saved colors and a
// "New color" row. Clicking a swatch paints the right-clicked node with that
// group (clicking the assigned color clears it); "New color" swaps in the
// full color+name picker, which creates a group and paints the node on save.
// The picker renders inside the flyout so it stays within the menu's
// click-capture and pointer drags don't dismiss the menu.
function ColorNodesSubmenu({ groups, currentGroupId, onPick, onCreate }: {
  groups: ColorGroup[];
  currentGroupId: string | null;
  onPick: (groupId: string | null) => void;
  onCreate: (name: string, color: string) => void;
}) {
  const [creating, setCreating] = React.useState(false);

  if (creating) {
    return (
      <ColorEditorPanel
        mode="create"
        initialName="New color"
        initialColor={NEW_COLOR_PALETTE[groups.length % NEW_COLOR_PALETTE.length]}
        onSave={(name, color) => onCreate(name, color)}
        onCancel={() => setCreating(false)}
      />
    );
  }

  return (
    <>
      {groups.map((g) => {
        const active = g.id === currentGroupId;
        return (
          <button
            key={g.id}
            type="button"
            className={menuStyles.colorRow}
            onClick={() => onPick(active ? null : g.id)}
          >
            <span className={menuStyles.colorSwatch} style={{ background: g.color }} />
            <span className={menuStyles.colorName}>{g.name}</span>
            {active && <Check size={14} className={menuStyles.colorCheck} />}
          </button>
        );
      })}
      {groups.length > 0 && <div className={menuStyles.divider} />}
      <button type="button" className={menuStyles.colorRow} onClick={() => setCreating(true)}>
        <PlusCircle size={14} className={menuStyles.colorNewIcon} />
        <span className={menuStyles.colorName}>New color</span>
      </button>
    </>
  );
}

interface Props {
  kind: ArtifactKind;
  /** Narrows the Actions flyout for dataset-shaped artifacts. The canvas
   *  resolves it from the right-clicked node's data.kind ('dataset' for a
   *  real dataset / manual table; 'unstructured' / 'media_set' for the two
   *  upload kinds). Defaults to 'dataset'. */
  datasetVariant?: DatasetActionVariant;
  open: boolean;
  position: { x: number; y: number };
  /** Legend color groups exposed by the "Color nodes" flyout. */
  colorGroups: ColorGroup[];
  /** Group currently painted on the right-clicked node (drives the check). */
  currentColorGroupId: string | null;
  /** Whether the right-clicked node is marked as a checkpoint (flips the
   *  Checkpoint flyout's Mark/Unmark label). */
  isCheckpoint: boolean;
  /** The node's resolved checkpoint storage strategy — shown as a chip on
   *  the Configure strategy row. */
  checkpointStrategy: CheckpointStrategy;
  /** Paint the right-clicked node with a group (or null to clear). */
  onPaint: (groupId: string | null) => void;
  /** Create a new legend color and paint the right-clicked node with it. */
  onCreate: (name: string, color: string) => void;
  /** Import a validated clipboard paste (copy envelope or dataset RIDs)
   *  into the graph. */
  onPaste: (value: ClipboardImport) => void;
  /** Dataset ▸ Read mode — the right-clicked dataset's persisted mode
   *  (drives the check) + the commit handler + the "Example" opener. */
  currentReadMode: ReadMode;
  onSelectReadMode: (mode: ReadMode) => void;
  onShowReadModeExample: () => void;
  onAction: (itemId: string) => void;
  onClose: () => void;
}

export default function PipelineArtifactMenu({ kind, datasetVariant = 'dataset', open, position, colorGroups, currentColorGroupId, isCheckpoint, checkpointStrategy, onPaint, onCreate, onPaste, currentReadMode, onSelectReadMode, onShowReadModeExample, onAction, onClose }: Props) {
  // Collapse/expand entries act on the right-clicked node's OWN color
  // group: disabled when the node carries no colour, and otherwise gated
  // by whether that group is already collapsed (you can only collapse an
  // expanded group, only expand a collapsed one).
  const ownGroup = currentColorGroupId ? colorGroups.find((g) => g.id === currentColorGroupId) ?? null : null;
  const hasColor = !!ownGroup;
  const isCollapsed = !!ownGroup?.collapsed;

  const items = React.useMemo(
    () => artifactMenuItems(kind).map((it) => {
      if (it.id === 'color-nodes') {
        return { ...it, renderSubmenu: () => (
          <ColorNodesSubmenu groups={colorGroups} currentGroupId={currentColorGroupId} onPick={onPaint} onCreate={onCreate} />
        ) };
      }
      if (it.id === 'collapse-colors') {
        return {
          ...it,
          label: isCollapsed ? 'Expand colors' : 'Collapse colors',
          iconName: isCollapsed ? 'expand-all' : 'collapse-all',
          disabled: !hasColor,
        };
      }
      if (it.id === 'actions') {
        return { ...it, renderSubmenu: () => <ActionsSubmenu items={datasetActionsFor(datasetVariant)} onAction={onAction} /> };
      }
      if (it.id === 'checkpoint') {
        return { ...it, renderSubmenu: () => <CheckpointSubmenu isCheckpoint={isCheckpoint} checkpointStrategy={checkpointStrategy} onAction={onAction} /> };
      }
      if (it.id === 'paste') {
        return { ...it, renderSubmenu: () => <PastePanel onImport={onPaste} onClose={onClose} /> };
      }
      if (it.id === 'read-mode') {
        return { ...it, renderSubmenu: () => (
          <ReadModeSubmenu
            current={currentReadMode}
            onSelect={(mode) => { onSelectReadMode(mode); onClose(); }}
            onShowExample={() => { onShowReadModeExample(); onClose(); }}
          />
        ) };
      }
      return it;
    }),
    [kind, datasetVariant, colorGroups, currentColorGroupId, hasColor, isCollapsed, isCheckpoint, checkpointStrategy, onPaint, onCreate, onPaste, currentReadMode, onSelectReadMode, onShowReadModeExample, onAction, onClose],
  );
  return (
    <PipelineNodeContextMenu
      open={open}
      position={position}
      items={items}
      onAction={onAction}
      onClose={onClose}
    />
  );
}
