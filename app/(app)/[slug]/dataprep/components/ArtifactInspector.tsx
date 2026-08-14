// app/(app)/[slug]/dataprep/components/ArtifactInspector.tsx
//
// The right-side detail panel — opens when a node is selected, and shows
// that artifact's own dedicated config (see ../nodeConfig.ts: every
// operator has its own field schema, not a shared generic form). Visual
// only: Apply writes the edited values onto the node's `properties`
// (generic form) or `customState` (CustomStage) in DataPrepClient's state;
// nothing is executed or persisted server-side yet.
//
// The footer (Cancel/Apply) is the same propagated concept for both paths
// now — the generic form's own draft/dirty tracking (a single
// `Record<string, FieldValue>`) was already exactly this;
// CustomStageProps.value/onChange (types.ts) gives every custom stage the
// same contract, keyed off node.customState instead of node.properties
// since a custom stage's own state routinely holds shapes (Sets, row
// arrays) that don't fit FieldValue. Apply and Cancel are gated
// differently, though: Apply is enabled the instant a node that's never
// been applied opens (`!node.properties`/`!node.customState`) — a user has
// to be able to commit a stage's defaults, incomplete required fields and
// all, without a throwaway edit first just to unlock the button — and
// falls back to the plain dirty check once the node has an applied
// baseline to compare against. Cancel only ever needs the plain dirty
// check — there's nothing to revert on a never-touched node regardless of
// whether it's ever been applied. Cancel reverts by forcing the CustomStage
// to remount (see customResetKey below) rather than reaching into its
// internals — the one reliable revert mechanism that works the same way
// regardless of which of the ~30 differently-shaped custom stages is
// mounted. A stage that hasn't been migrated to report its state via
// onChange gets one harmless free Apply (persists `{}`, since it never
// reports anything else) and then reads as clean forever after — see
// LimitStage.tsx for the reference shape a stage follows to opt in for
// real.

'use client';

import { useEffect, useState, type ComponentType } from 'react';
import Image from 'next/image';
import { Tabs, TabList, Tab, TabPanels, TabPanel, TextInput, TextArea, Dropdown, Checkbox, NumberInput, Button, IconButton, SkeletonText } from '@carbon/react';
import { Information, OverflowMenuVertical, ChevronUp, ChevronDown, Close } from '@carbon/icons-react';
import { OPERATOR_BY_ID } from '../operators';
import { NODE_CONFIG, defaultValuesFor, type ConfigField, type FieldValue } from '../nodeConfig';
import { CATEGORY_SHAPE, type CategoryShape } from '../categoryShape';
import type { CustomStageProps, OperatorCategory, PrepEdge, PrepNode } from '../types';
import AppendColumnsStage from './AppendColumnsStage';
import SourceStage from './SourceStage';
import FromSourceStage from './FromSourceStage';
import ExploreSourceStage from './ExploreSourceStage';
import AutoColumnsStage from './AutoColumnsStage';
import CreateSamplesStage from './CreateSamplesStage';
import DataCleansingStage from './DataCleansingStage';
import ExpressionStage from './ExpressionStage';
import ImputationStage from './ImputationStage';
import MultiColumnBinningStage from './MultiColumnBinningStage';
import MultiRowFormulaStage from './MultiRowFormulaStage';
import RankStage from './RankStage';
import RowIdStage from './RowIdStage';
import SampleStage from './SampleStage';
import SelectStage from './SelectStage';
import SortStage from './SortStage';
import UniqueStage from './UniqueStage';
import UnionStage from './UnionStage';
import MakeGroupStage from './MakeGroupStage';
import JoinMultipleStage from './JoinMultipleStage';
import JoinStage from './JoinStage';
import DateTimeStage from './DateTimeStage';
import RegexStage from './RegexStage';
import TextToColumnsStage from './TextToColumnsStage';
import XmlParseStage from './XmlParseStage';
import JsonParseStage from './JsonParseStage';
import ExplodeFlattenStage from './ExplodeFlattenStage';
import AggregateStage from './AggregateStage';
import CombineStage from './CombineStage';
import FilterStage from './FilterStage';
import LimitStage from './LimitStage';
import ArrangeStage from './ArrangeStage';
import MakeColumnsStage from './MakeColumnsStage';
import PivotStage from './PivotStage';
import SqlStage from './SqlStage';
import PythonStage from './PythonStage';
import DatasetStage from './DatasetStage';
import styles from '../dataprep.module.css';

// This header badge's own (24px) shape classes, keyed by the shared
// category→shape kind in categoryShape.ts — PaletteSidebar and PrepCanvas
// each have their own differently-sized set for the same kinds.
const SHAPE_CLASS: Record<CategoryShape, string> = {
  circle: styles.inspectorKindCircle,
  diamond: styles.inspectorKindDiamond,
  tag: styles.inspectorKindTag,
  flag: styles.inspectorKindFlag,
};
const INSPECTOR_SHAPE_CLASS: Partial<Record<OperatorCategory, string>> = Object.fromEntries(
  Object.entries(CATEGORY_SHAPE).map(([cat, shape]) => [cat, SHAPE_CLASS[shape]]),
);

// CustomStageProps itself now lives in types.ts (its own header there has
// the value/onChange contract) — PrepNode.customState is what it reads
// from and writes to, and stage files need to import the same type
// ArtifactInspector uses here, so a shared location beats a local one.

// Artifacts get bespoke content here as it's designed for them; anything
// not listed falls back to the generic Stage/Output tabs + field-schema
// form driven by nodeConfig.ts. Custom-stage artifacts still skip the
// Stage/Output tab bar, but now get the same generic Cancel/Apply footer
// as the generic form (see SELF_FOOTERED_STAGES below for the two
// exceptions that keep rendering their own).
const CUSTOM_STAGES: Record<string, ComponentType<CustomStageProps>> = {
  'join-append-columns': AppendColumnsStage,
  'join-union': UnionStage,
  'join-make-group': MakeGroupStage,
  'join-multiple': JoinMultipleStage,
  'join-join': JoinStage,
  'parse-date-time': DateTimeStage,
  'parse-regex': RegexStage,
  'parse-text-to-columns': TextToColumnsStage,
  'parse-xml': XmlParseStage,
  'parse-json': JsonParseStage,
  'parse-explode': ExplodeFlattenStage,
  'tx-aggregate': AggregateStage,
  'tx-combine': CombineStage,
  'tx-filter': FilterStage,
  'tx-limit': LimitStage,
  'tx-arrange': ArrangeStage,
  'tx-make-columns': MakeColumnsStage,
  'tx-pivot': PivotStage,
  'tx-sql': SqlStage,
  'tx-python': PythonStage,
  'code-pyspark': PythonStage,
  'code-r': PythonStage,
  'src-database': SourceStage,
  'src-external': FromSourceStage,
  'prep-auto-columns': AutoColumnsStage,
  'prep-create-samples': CreateSamplesStage,
  'prep-data-cleansing': DataCleansingStage,
  'prep-expression': ExpressionStage,
  'prep-imputation': ImputationStage,
  'prep-multi-column-binning': MultiColumnBinningStage,
  'prep-multi-row-formula': MultiRowFormulaStage,
  'prep-rank': RankStage,
  'prep-row-id': RowIdStage,
  'prep-sample': SampleStage,
  'prep-select': SelectStage,
  'prep-sort': SortStage,
  'prep-unique': UniqueStage,
  'dataset': DatasetStage,
};

// A 'src-database' node with `logoSrc` isn't the generic "Index Data"
// placeholder anymore — it's the artifact FromSourceStage's Save actually
// dropped on the canvas (handleCreateSourceArtifact in DataPrepClient), so
// it gets the richer explore view instead of SourceStage's plain picker.
function resolveCustomStage(node: PrepNode): ComponentType<CustomStageProps> | undefined {
  if (node.operatorId === 'src-database' && node.logoSrc) return ExploreSourceStage;
  return CUSTOM_STAGES[node.operatorId];
}

// Stages with real (not customState-backed) semantics of their own that the
// generic Cancel/Apply footer would either duplicate or flatly not apply
// to — FromSourceStage's Save connects an actual external source;
// ExploreSourceStage's Sync starts an actual sync job (both render their
// own `.inspectorFooter`, so skipping the generic one avoids two footers
// stacked); SourceStage's own "Pull dataset(s)" is an ACTION (drops new
// 'dataset' nodes on the canvas), not "configuring this node" — Index Data
// itself has nothing to Cancel/Apply, so it gets no footer at all, not a
// competing one.
const SELF_FOOTERED_STAGES: ComponentType<CustomStageProps>[] = [FromSourceStage, ExploreSourceStage, SourceStage];

interface ArtifactInspectorProps {
  node: PrepNode;
  edges: PrepEdge[];
  onSave: (nodeId: string, properties: Record<string, FieldValue>) => void;
  /** Custom-stage counterpart to `onSave` — persists a CustomStage's full
   *  reported state into `node.customState`. See CustomStageProps (types.ts)
   *  for the value/onChange contract that feeds this. */
  onSaveCustomState: (nodeId: string, state: Record<string, unknown>) => void;
  onClose: () => void;
  onCreateSourceArtifact?: (connectorName: string, logoSrc: string, credentialId: string, service: string) => void;
  onPullDatasets?: CustomStageProps['onPullDatasets'];
}

function FieldLabel({ field }: { field: ConfigField }) {
  return (
    <div className={styles.fieldLabelRow}>
      <span className={styles.fieldLabel}>{field.label}</span>
      {field.help && (
        <span className={styles.fieldHelp} title={field.help}>
          <Information size={14} />
        </span>
      )}
    </div>
  );
}

function FieldControl({ field, value, onChange }: { field: ConfigField; value: FieldValue | undefined; onChange: (v: FieldValue) => void }) {
  switch (field.type) {
    case 'select':
      return (
        <Dropdown
          id={`field-${field.key}`}
          size="md"
          titleText=""
          hideLabel
          label={field.label}
          items={field.options ?? []}
          itemToString={(item: string | null) => item ?? ''}
          selectedItem={(value as string) ?? field.options?.[0] ?? ''}
          onChange={(d: { selectedItem: string | null }) => onChange(d.selectedItem ?? '')}
        />
      );
    case 'checkbox':
      return (
        <Checkbox
          id={`field-${field.key}`}
          labelText={field.label}
          checked={Boolean(value)}
          onChange={(_e: unknown, { checked }: { checked: boolean }) => onChange(checked)}
        />
      );
    case 'number':
      return (
        <NumberInput
          id={`field-${field.key}`}
          size="md"
          hideLabel
          label={field.label}
          value={typeof value === 'number' ? value : Number(value) || 0}
          onChange={(_e: unknown, { value: v }: { value: string | number }) => onChange(Number(v) || 0)}
        />
      );
    case 'textarea':
      return (
        <TextArea
          id={`field-${field.key}`}
          hideLabel
          labelText={field.label}
          placeholder={field.placeholder}
          rows={3}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case 'text':
    default:
      return (
        <TextInput
          id={`field-${field.key}`}
          size="md"
          hideLabel
          labelText={field.label}
          placeholder={field.placeholder}
          value={(value as string) ?? ''}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}

export default function ArtifactInspector({ node, edges, onSave, onSaveCustomState, onClose, onCreateSourceArtifact, onPullDatasets }: ArtifactInspectorProps) {
  const op = OPERATOR_BY_ID[node.operatorId];
  const config = NODE_CONFIG[node.operatorId];
  const CustomStage = resolveCustomStage(node);

  const [draft, setDraft] = useState<Record<string, FieldValue>>({});
  const [dirty, setDirty] = useState(false);
  const [propertiesOpen, setPropertiesOpen] = useState(true);
  const [tabIndex, setTabIndex] = useState(0);

  useEffect(() => {
    if (!config) return;
    setDraft({ ...defaultValuesFor(config), ...node.properties });
    setDirty(false);
    setTabIndex(0);
  }, [node.id, config, node.properties]);

  // Custom-stage counterpart to draft/dirty above — see CustomStageProps
  // (types.ts) for the value/onChange contract this drives. `customDraft`
  // starts as a copy of the last-applied `node.customState` and only ever
  // changes when the CustomStage itself reports one via onChange, so
  // dirtiness is a plain diff against that same baseline rather than a
  // separately-tracked flag — robust regardless of how many times (or how
  // early) a given stage's own onChange fires, no "skip the first effect
  // run on mount" burden pushed onto every stage file.
  const [customDraft, setCustomDraft] = useState<Record<string, unknown>>(node.customState ?? {});
  // Bumped only by Cancel, folded into the CustomStage's own `key` below so
  // Cancel forces a full remount — the one reliable way to make an
  // uncontrolled stage's internal `useState`s re-seed themselves from
  // `value` again, since this app has no per-field imperative reset handle
  // into 30 differently-shaped components.
  const [customResetKey, setCustomResetKey] = useState(0);
  const customDirty = JSON.stringify(customDraft) !== JSON.stringify(node.customState ?? {});

  // Node-id-only (not node.customState) — re-running this every time Apply
  // itself updates node.customState would bump customResetKey back to 0 and
  // force an unwanted remount (a visible flicker, dropped focus) right
  // after every Apply. Switching to a different node is the only case that
  // should reseed.
  useEffect(() => {
    setCustomDraft(node.customState ?? {});
    setCustomResetKey(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id]);

  if (!op || !config) return null;

  const shapeClass = INSPECTOR_SHAPE_CLASS[op.category] ?? '';
  const isLogo = Boolean(node.logoSrc) || Boolean(op.plainIcon);
  // clip-path (the tag shape) doesn't extend `border` along its diagonal
  // notch the way border-radius does for circle/square — same fix as
  // PrepCanvas's .nodeBackdropLogoTagBorder/Fill, sized for this 24px badge.
  const isTagLogo = isLogo && shapeClass === styles.inspectorKindTag;

  const setField = (key: string, value: FieldValue) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  };

  const handleCancel = () => {
    setDraft({ ...defaultValuesFor(config), ...node.properties });
    setDirty(false);
  };

  const handleSave = () => {
    onSave(node.id, draft);
    setDirty(false);
  };

  const handleCustomChange = (value: Record<string, unknown>) => {
    setCustomDraft(value);
  };

  const handleCustomCancel = () => {
    setCustomDraft(node.customState ?? {});
    setCustomResetKey((k) => k + 1);
  };

  const handleCustomApply = () => {
    onSaveCustomState(node.id, customDraft);
  };

  // Apply and Cancel are NOT the same gate. Cancel only makes sense once
  // there's an actual pending edit to throw away (`dirty`) — on a freshly
  // opened, never-applied node there's nothing to revert to yet, so it
  // stays disabled same as before. Apply is different: a never-applied
  // node (`!node.properties` / `!node.customState`) has to let the user
  // commit its current configuration — defaults and all, incomplete
  // required fields and all — the first time they open it, not only after
  // they've touched something. Otherwise a stage whose defaults are
  // already exactly what the user wants (Limit's 1000, say) could never be
  // applied without a pointless throwaway edit first. Once a node has been
  // applied at least once, `node.properties`/`node.customState` is defined
  // (even `{}` counts) and Apply falls back to the plain dirty check like
  // Cancel — this carve-out only ever fires for the very first Apply.
  const applyEnabled = CustomStage ? (!node.customState || customDirty) : (!node.properties || dirty);
  const cancelEnabled = CustomStage ? customDirty : dirty;
  const handleFooterCancel = CustomStage ? handleCustomCancel : handleCancel;
  const handleFooterApply = CustomStage ? handleCustomApply : handleSave;

  return (
    <aside className={styles.inspector}>
      <div className={styles.inspectorHeader}>
        <div className={styles.inspectorKindRow}>
          {isTagLogo ? (
            <span className={`${styles.inspectorKindIcon} ${styles.inspectorKindTag} ${styles.inspectorKindTagBorder}`}>
              <span className={`${styles.inspectorKindTag} ${styles.inspectorKindTagFill}`} />
              {node.logoSrc ? (
                <Image src={node.logoSrc} alt="" width={16} height={16} className={styles.nodeLogo} />
              ) : (
                <op.icon size={14} className={styles.nodeGlyph} />
              )}
            </span>
          ) : (
            <span
              className={`${styles.inspectorKindIcon} ${isLogo ? styles.inspectorKindIconLogo : ''} ${shapeClass}`}
              style={isLogo ? undefined : { background: op.color }}
            >
              {node.logoSrc ? (
                <Image src={node.logoSrc} alt="" width={16} height={16} className={styles.nodeLogo} />
              ) : (
                <op.icon size={14} />
              )}
            </span>
          )}
          <span className={styles.inspectorKind}>{config.kindLabel}</span>
          <IconButton kind="ghost" size="sm" label="Close" className={styles.inspectorCloseButton} onClick={onClose}>
            <Close size={16} />
          </IconButton>
        </div>
        <h2 className={styles.inspectorName}>{node.label}</h2>
      </div>

      <div className={styles.inspectorScroll}>
        {CustomStage ? (
          <div className={styles.inspectorTabPanel}>
            <CustomStage
              key={`${node.id}-${customResetKey}`}
              node={node}
              edges={edges}
              onCreateSourceArtifact={onCreateSourceArtifact}
              onPullDatasets={onPullDatasets}
              value={node.customState}
              onChange={handleCustomChange}
            />
          </div>
        ) : (
          <Tabs selectedIndex={tabIndex} onChange={({ selectedIndex }: { selectedIndex: number }) => setTabIndex(selectedIndex)}>
            <TabList aria-label="Artifact detail" className={styles.inspectorTabs}>
              <Tab>Stage</Tab>
              <Tab>Output</Tab>
            </TabList>
            <TabPanels>
              <TabPanel className={styles.inspectorTabPanel}>
                {config.connectionField && (
                  <div className={styles.connectionRow}>
                    <FieldLabel field={config.connectionField} />
                    <div className={styles.connectionControl}>
                      <div className={styles.connectionDropdown}>
                        <FieldControl
                          field={config.connectionField}
                          value={draft[config.connectionField.key]}
                          onChange={(v) => setField(config.connectionField!.key, v)}
                        />
                      </div>
                      <IconButton kind="ghost" size="sm" label="More connection options">
                        <OverflowMenuVertical size={16} />
                      </IconButton>
                    </div>
                  </div>
                )}

                <div className={styles.propertiesHeader}>
                  <button type="button" className={styles.propertiesToggle} onClick={() => setPropertiesOpen((v) => !v)}>
                    <span>Properties</span>
                    {propertiesOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </button>
                </div>

                {propertiesOpen && config.sections.map((section, i) => (
                  <div key={section.title ?? i} className={styles.configSection}>
                    {section.title && <p className={styles.configSectionTitle}>{section.title}</p>}
                    {section.fields.map((field) => (
                      <div key={field.key} className={styles.fieldRow}>
                        {field.type !== 'checkbox' && <FieldLabel field={field} />}
                        <FieldControl field={field} value={draft[field.key]} onChange={(v) => setField(field.key, v)} />
                      </div>
                    ))}
                  </div>
                ))}
              </TabPanel>

              <TabPanel className={styles.inspectorTabPanel}>
                <div className={styles.outputPlaceholder}>
                  <p className={styles.outputHint}>Run the flow to preview this artifact&apos;s output.</p>
                  <SkeletonText paragraph lineCount={4} />
                </div>
              </TabPanel>
            </TabPanels>
          </Tabs>
        )}
      </div>

      {!(CustomStage && SELF_FOOTERED_STAGES.includes(CustomStage)) && (
        <div className={styles.inspectorFooter}>
          <Button kind="secondary" size="lg" className={styles.inspectorCancel} onClick={handleFooterCancel} disabled={!cancelEnabled}>
            Cancel
          </Button>
          <Button kind="primary" size="lg" className={styles.inspectorSave} onClick={handleFooterApply} disabled={!applyEnabled}>
            Apply
          </Button>
        </div>
      )}
    </aside>
  );
}
