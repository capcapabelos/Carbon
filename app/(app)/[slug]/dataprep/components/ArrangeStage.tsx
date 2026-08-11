// app/(app)/[slug]/dataprep/components/ArrangeStage.tsx
// The "Arrange" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'tx-arrange' now carries empty
// sections, same pattern as every other custom-stage operator). Built
// from two screenshots — Downloads/arrange 1.PNG (the list view) and
// Downloads/arrange new column.PNG (the "Create Column" sub-view a "+"
// drills into) — plus the user's own field-by-field walkthrough of what
// each does, since the screenshots' own "Output" list content ("test" /
// "id" / "[none]") reads as one specific mid-use example, not a spec of
// the row layout itself.
//
// The operation this builds is a manual melt/unpivot: pick 0+ columns to
// keep as-is ("Columns to Group By"), then define 1+ new output columns,
// each populated by stacking the VALUES of one or more existing input
// columns into it — same idea as Power Query's "Unpivot Columns" (its own
// "Attribute"/"Value" column pair), just built one output column at a
// time instead of unpivoting every remaining column at once. "Add Label
// Column" is that same Attribute-column concept under this tool's own
// name: a column to the left of the new one recording which source column
// each stacked value came from (the dictation's own wording: "used to
// describe the arranged data").
//
// Two views, same drill-down shape FilterStage already established
// (local `draft` state standing in for its `editingId`): the list view
// (Columns to Group By + the Output column list + "Add column") and the
// Create/Edit Column view (Output Column Name*, Populate with Values
// From* — both required, so the button stays disabled until a name is
// typed and at least 1 source column is checked — and Add Label Column).
// Both "Columns to Group By" and "Populate with Values From" reuse
// UniqueStage's own search + select-all + column-list primitive verbatim
// (per the dictation: "puedes reutilizarlo de otros operadores") — the
// screenshots show a Search box on both, unlike RankStage's simpler
// search-free group-by variant, so the richer one was the right one to
// copy here.
//
// The screenshot's own "Output" header toolbar (↑ ↓ ← → 🗑, all shown
// disabled, implying a row-selection model this pass doesn't build) was
// translated to this app's own already-established per-row controls
// instead (UnionStage's own reorderable-connections list: a drag handle
// plus Move up/down and delete on each row) — ↑↓ and 🗑 carried over since
// their meaning is unambiguous; ← → were dropped since neither the
// screenshot nor the dictation confirms what they do, and guessing would
// promise behavior nothing here actually specifies. Each row's own
// two-line summary (name, then "N source columns" + whether a label
// column was added) is this stage's own synthesis of what a row needs to
// convey, not a screenshot readout.
//
// "← Back" and the full-width "Create Column" button are plain styled
// <button> elements, not Carbon's Button — same precedent FilterStage
// already set (its own .filterConditionSummary) for when Carbon's stock
// Button styling doesn't match a reference screenshot's actual look.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for a real input schema, and every field here
// is local component state, not wired to the node's `properties`.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox, Search, TextInput, IconButton, Button } from '@carbon/react';
import { Add, ArrowLeft, ArrowUp, ArrowDown, TrashCan, Draggable, Information, ChevronDown, ChevronUp } from '@carbon/icons-react';
import { MOCK_COLUMNS } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

interface OutputColumn {
  id: string;
  name: string;
  sources: Set<string>;
  addLabelColumn: boolean;
}

// Shared shape for both "Columns to Group By" and "Populate with Values
// From" — same search + select-all + checklist primitive UniqueStage
// already established, just parameterized over which Set<string> it reads
// and writes.
function ColumnChecklist({
  idPrefix, selected, onToggle, onToggleAll,
}: {
  idPrefix: string;
  selected: Set<string>;
  onToggle: (name: string) => void;
  onToggleAll: (visible: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const visibleColumns = useMemo(
    () => (q ? MOCK_COLUMNS.filter((c) => c.name.toLowerCase().includes(q)) : MOCK_COLUMNS),
    [q],
  );
  const visibleNames = visibleColumns.map((c) => c.name);
  const allVisibleSelected = visibleNames.length > 0 && visibleNames.every((n) => selected.has(n));
  const someVisibleSelected = !allVisibleSelected && visibleNames.some((n) => selected.has(n));

  return (
    <>
      <button type="button" className={styles.autoColumnsSummary} onClick={() => setOpen((v) => !v)}>
        <span>{selected.size} of {MOCK_COLUMNS.length} Columns Selected</span>
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>

      {open && (
        <>
          <Search
            size="sm"
            labelText="Search columns"
            placeholder="Search columns…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className={styles.autoColumnsList}>
            <div className={styles.autoColumnsListHeader}>
              <Checkbox
                id={`${idPrefix}-select-all`}
                labelText="Select All"
                checked={allVisibleSelected}
                indeterminate={someVisibleSelected}
                onChange={() => onToggleAll(visibleNames)}
              />
            </div>
            <div className={styles.autoColumnsScroll}>
              {visibleColumns.map((col) => (
                <div key={col.name} className={styles.autoColumnsRow}>
                  <Checkbox
                    id={`${idPrefix}-${col.name}`}
                    labelText={col.name}
                    checked={selected.has(col.name)}
                    onChange={() => onToggle(col.name)}
                  />
                </div>
              ))}
              {visibleColumns.length === 0 && (
                <p className={styles.stageHint}>No columns match &ldquo;{search}&rdquo;.</p>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

// `value.outputColumns` crosses the wire with `sources` as a plain
// string[] (Sets don't survive JSON.stringify) — rebuilt into real Sets
// here, once, at seed time.
function hydrateOutputColumns(raw: unknown): OutputColumn[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((c) => ({
    id: String(c.id),
    name: String(c.name ?? ''),
    sources: new Set(Array.isArray(c.sources) ? (c.sources as string[]) : []),
    addLabelColumn: Boolean(c.addLabelColumn),
  }));
}

export default function ArrangeStage({ value, onChange }: CustomStageProps) {
  const [groupBy, setGroupBy] = useState<Set<string>>(() => new Set(Array.isArray(value?.groupBy) ? (value.groupBy as string[]) : []));
  const toggleGroupBy = (name: string) => {
    setGroupBy((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };
  const toggleGroupByAll = (visible: string[]) => {
    setGroupBy((prev) => {
      const allSelected = visible.every((n) => prev.has(n));
      const next = new Set(prev);
      visible.forEach((n) => (allSelected ? next.delete(n) : next.add(n)));
      return next;
    });
  };

  const [outputColumns, setOutputColumns] = useState<OutputColumn[]>(() => hydrateOutputColumns(value?.outputColumns));
  const rowSeqRef = useRef(outputColumns.length);
  const [draft, setDraft] = useState<OutputColumn | null>(null);
  const isEditingExisting = draft ? outputColumns.some((c) => c.id === draft.id) : false;

  const startNewColumn = () => {
    rowSeqRef.current += 1;
    setDraft({ id: `arrange-col-${rowSeqRef.current}`, name: '', sources: new Set(), addLabelColumn: false });
  };
  const startEditColumn = (col: OutputColumn) => setDraft({ ...col, sources: new Set(col.sources) });
  const cancelDraft = () => setDraft(null);
  const saveDraft = () => {
    if (!draft) return;
    setOutputColumns((prev) => {
      const exists = prev.some((c) => c.id === draft.id);
      return exists ? prev.map((c) => (c.id === draft.id ? draft : c)) : [...prev, draft];
    });
    setDraft(null);
  };
  const removeColumn = (id: string) => setOutputColumns((prev) => prev.filter((c) => c.id !== id));
  const moveColumn = (id: string, dir: -1 | 1) => {
    setOutputColumns((prev) => {
      const i = prev.findIndex((c) => c.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = prev.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  // `draft` (the in-progress Create/Edit Column view) is transient
  // navigation state, same as FilterStage's own `editingId` — only
  // `groupBy`/`outputColumns` are the operator's actual configuration, so
  // only those get reported. `sources` crosses back out as a plain
  // string[] for the same JSON.stringify(Set) reason it's hydrated above.
  useEffect(() => {
    onChange?.({
      groupBy: Array.from(groupBy),
      outputColumns: outputColumns.map((c) => ({ ...c, sources: Array.from(c.sources) })),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupBy, outputColumns]);

  if (draft) {
    const canSave = draft.name.trim() !== '' && draft.sources.size > 0;
    const toggleSource = (name: string) => {
      setDraft((prev) => {
        if (!prev) return prev;
        const next = new Set(prev.sources);
        if (next.has(name)) next.delete(name); else next.add(name);
        return { ...prev, sources: next };
      });
    };
    const toggleSourceAll = (visible: string[]) => {
      setDraft((prev) => {
        if (!prev) return prev;
        const allSelected = visible.every((n) => prev.sources.has(n));
        const next = new Set(prev.sources);
        visible.forEach((n) => (allSelected ? next.delete(n) : next.add(n)));
        return { ...prev, sources: next };
      });
    };

    return (
      <div className={styles.arrangeStage}>
        <button type="button" className={styles.arrangeBackButton} onClick={cancelDraft}>
          <ArrowLeft size={16} />
          Back
        </button>

        <div className={styles.configSection}>
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Output Column Name*</span>
          </div>
          <TextInput
            id="arrange-output-name"
            hideLabel
            labelText="Output Column Name"
            value={draft.name}
            onChange={(e) => setDraft((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
          />
        </div>

        <div className={styles.configSection}>
          <span className={styles.configSectionTitle}>Populate with Values From*</span>
          <ColumnChecklist idPrefix="arrange-sources" selected={draft.sources} onToggle={toggleSource} onToggleAll={toggleSourceAll} />
        </div>

        <div className={styles.configSection}>
          <Checkbox
            id="arrange-add-label-column"
            labelText={
              <>
                Add Label Column{' '}
                <Information size={14} className={styles.fieldHelp} />
              </>
            }
            helperText="Adds a column to the left of your new column, used to describe the arranged data."
            checked={draft.addLabelColumn}
            onChange={(_e, { checked }) => setDraft((prev) => (prev ? { ...prev, addLabelColumn: checked } : prev))}
          />
        </div>

        <button type="button" className={styles.arrangeCreateButton} disabled={!canSave} onClick={saveDraft}>
          {isEditingExisting ? 'Save changes' : 'Create Column'}
        </button>
      </div>
    );
  }

  return (
    <div className={styles.arrangeStage}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Columns to Group By (Optional)</span>
        <ColumnChecklist idPrefix="arrange-group-by" selected={groupBy} onToggle={toggleGroupBy} onToggleAll={toggleGroupByAll} />
      </div>

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Output</span>

        {outputColumns.length > 0 && (
          <div className={styles.arrangeOutputList}>
            {outputColumns.map((col, i) => (
              <div key={col.id} className={styles.arrangeOutputRow}>
                <Draggable size={16} className={styles.arrangeOutputHandle} />
                <button type="button" className={styles.arrangeOutputInfo} onClick={() => startEditColumn(col)}>
                  <span className={styles.arrangeOutputName}>{col.name || '[Unnamed column]'}</span>
                  <span className={styles.arrangeOutputMeta}>
                    {col.sources.size} source column{col.sources.size === 1 ? '' : 's'}
                    {col.addLabelColumn ? ' · Label column added' : ''}
                  </span>
                </button>
                <div className={styles.arrangeOutputActions}>
                  <IconButton kind="ghost" size="sm" label="Move up" disabled={i === 0} onClick={() => moveColumn(col.id, -1)}>
                    <ArrowUp size={16} />
                  </IconButton>
                  <IconButton kind="ghost" size="sm" label="Move down" disabled={i === outputColumns.length - 1} onClick={() => moveColumn(col.id, 1)}>
                    <ArrowDown size={16} />
                  </IconButton>
                  <IconButton kind="ghost" size="sm" label="Delete column" onClick={() => removeColumn(col.id)}>
                    <TrashCan size={16} />
                  </IconButton>
                </div>
              </div>
            ))}
          </div>
        )}

        <Button kind="ghost" size="sm" renderIcon={Add} onClick={startNewColumn}>
          Add column
        </Button>
      </div>
    </div>
  );
}
