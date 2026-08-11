// app/(app)/[slug]/dataprep/components/UnionStage.tsx
// The "Union" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'join-union' now carries empty
// sections, same pattern as join-append-columns). Union keeps the shell's
// default single input port (unlike Append columns' named Target/Source),
// but that one port can carry more than one incoming edge — each connected
// edge is one "connection"/"stream" (#1, #2, …), same idea the reference
// screenshots (Downloads/output order.PNG, Downloads/manual
// configuration.PNG) show as "#1" rows and "x of x Stream(s)" counters.
//
// Four sections, the middle two of which vanish once "Manual Configuration"
// is picked (per the reference: choosing it from the start leaves only
// "Output order" behind, since a per-connection column mapping makes both
// "when columns differ" and "all vs. common columns" moot):
//   1. Stack columns vertically using — Name / Position / Manual
//      configuration (genuine radios, per the screenshot — not the
//      Checkbox-as-radio pattern used elsewhere in this stage set).
//      Manual configuration swaps in a per-connection Col1..ColN mapping
//      table, paged one connection at a time.
//   2. When columns differ — Warn / Error / Ignore (hidden in manual mode).
//   3. Output options — All columns / Only common columns (hidden in
//      manual mode).
//   4. Output order — "Specify" unlocks a reorderable connection list
//      (select a row, Move up/down).
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) stands in for every connection's schema alike (there's
// no second/third fake dataset to make each connection distinct), and
// every field here is local component state, not wired to the node's
// `properties`.

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox, RadioButtonGroup, RadioButton, Dropdown, IconButton } from '@carbon/react';
import { ChevronLeft, ChevronRight, Renew, Draggable, ArrowUp, ArrowDown, Information } from '@carbon/icons-react';
import { MOCK_COLUMNS } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type StackUsing = 'name' | 'position' | 'manual';
type ColumnsDiffer = 'warn' | 'error' | 'ignore';
type OutputOptions = 'all' | 'common';

interface Stream {
  edgeId: string;
  label: string;
}

export default function UnionStage({ node, edges, value, onChange }: CustomStageProps) {
  const streams = useMemo<Stream[]>(
    () => edges.filter((e) => e.toNodeId === node.id).map((e, i) => ({ edgeId: e.id, label: `#${i + 1}` })),
    [edges, node.id],
  );
  const streamKey = streams.map((s) => s.edgeId).join(',');

  // 1. Stack columns vertically using
  const [stackUsing, setStackUsing] = useState<StackUsing>(() => (value?.stackUsing as StackUsing) ?? 'name');
  const isManual = stackUsing === 'manual';

  // Manual configuration's own "Output" mapping table — one connection's
  // Col1..ColN mapping visible at a time, paged with the chevrons.
  const [streamIndex, setStreamIndex] = useState(0);
  useEffect(() => {
    setStreamIndex((i) => Math.min(i, Math.max(0, streams.length - 1)));
  }, [streamKey, streams.length]);
  const currentStream = streams[streamIndex];

  const defaultMapping = () => MOCK_COLUMNS.map((c) => c.name);
  const [mapping, setMapping] = useState<Record<string, string[]>>(() => (value?.mapping as Record<string, string[]>) ?? {});
  const currentMapping = currentStream ? (mapping[currentStream.edgeId] ?? defaultMapping()) : [];
  const updateMappingCell = (colIndex: number, value: string | null) => {
    if (!currentStream || !value) return;
    setMapping((prev) => {
      const row = prev[currentStream.edgeId] ?? defaultMapping();
      const next = row.slice();
      next[colIndex] = value;
      return { ...prev, [currentStream.edgeId]: next };
    });
  };
  const resetCurrentMapping = () => {
    if (!currentStream) return;
    setMapping((prev) => {
      const next = { ...prev };
      delete next[currentStream.edgeId];
      return next;
    });
  };

  // 2. When columns differ
  const [columnsDiffer, setColumnsDiffer] = useState<ColumnsDiffer>(() => (value?.columnsDiffer as ColumnsDiffer) ?? 'warn');

  // 3. Output options
  const [outputOptions, setOutputOptions] = useState<OutputOptions>(() => (value?.outputOptions as OutputOptions) ?? 'all');

  // 4. Output order
  const [specifyOrder, setSpecifyOrder] = useState(() => Boolean(value?.specifyOrder));
  const [orderedIds, setOrderedIds] = useState<string[]>(() => (Array.isArray(value?.orderedIds) ? (value.orderedIds as string[]) : streams.map((s) => s.edgeId)));
  const didMountOrderedIds = useRef(false);
  useEffect(() => {
    if (!didMountOrderedIds.current) { didMountOrderedIds.current = true; return; }
    setOrderedIds(streams.map((s) => s.edgeId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamKey]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const orderedStreams = orderedIds
    .map((id) => streams.find((s) => s.edgeId === id))
    .filter((s): s is Stream => Boolean(s));
  const selectedIndex = selectedOrderId ? orderedIds.indexOf(selectedOrderId) : -1;
  const moveSelected = (dir: -1 | 1) => {
    if (selectedIndex < 0) return;
    const newIndex = selectedIndex + dir;
    if (newIndex < 0 || newIndex >= orderedIds.length) return;
    setOrderedIds((prev) => {
      const next = prev.slice();
      [next[selectedIndex], next[newIndex]] = [next[newIndex], next[selectedIndex]];
      return next;
    });
  };

  // Passed downstream regardless of stack-using mode.
  const [passDownstream, setPassDownstream] = useState(() => Boolean(value?.passDownstream));

  // streamIndex/selectedOrderId are which-connection-is-currently-being-
  // viewed navigation state, not configuration — same treatment as
  // FilterStage's editingId, not reported here.
  useEffect(() => {
    onChange?.({ stackUsing, mapping, columnsDiffer, outputOptions, specifyOrder, orderedIds, passDownstream });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stackUsing, mapping, columnsDiffer, outputOptions, specifyOrder, orderedIds, passDownstream]);

  return (
    <div className={styles.unionStage}>
      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Stack columns vertically using</span>
        <RadioButtonGroup
          name="union-stack-using"
          orientation="vertical"
          valueSelected={stackUsing}
          onChange={(value) => setStackUsing(value as StackUsing)}
        >
          <RadioButton id="union-stack-name" labelText="Name" value="name" />
          <RadioButton id="union-stack-position" labelText="Position" value="position" />
          <RadioButton id="union-stack-manual" labelText="Manual configuration" value="manual" />
        </RadioButtonGroup>

        {isManual && (
          <>
            <div className={styles.unionOutputHeader}>
              <span className={styles.configSectionTitle}>Output</span>
              <div className={styles.unionOutputNav}>
                <IconButton
                  kind="ghost"
                  size="sm"
                  label="Previous connection"
                  disabled={streamIndex <= 0}
                  onClick={() => setStreamIndex((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={16} />
                </IconButton>
                <IconButton
                  kind="ghost"
                  size="sm"
                  label="Next connection"
                  disabled={streamIndex >= streams.length - 1}
                  onClick={() => setStreamIndex((i) => Math.min(streams.length - 1, i + 1))}
                >
                  <ChevronRight size={16} />
                </IconButton>
                <IconButton kind="ghost" size="sm" label="Reset mapping" disabled={!currentStream} onClick={resetCurrentMapping}>
                  <Renew size={16} />
                </IconButton>
              </div>
            </div>

            {currentStream ? (
              <div className={styles.unionOutputTableWrap}>
                <div className={styles.unionOutputTable}>
                  <div className={styles.unionOutputRow}>
                    <span className={styles.unionOutputHeadCell}>Connection</span>
                    {MOCK_COLUMNS.map((_, i) => (
                      <span key={i} className={styles.unionOutputHeadCell}>Col{i + 1}</span>
                    ))}
                  </div>
                  <div className={styles.unionOutputRow}>
                    <span className={styles.unionOutputConnectionCell}>{currentStream.label}</span>
                    {MOCK_COLUMNS.map((_, i) => (
                      <Dropdown
                        key={i}
                        id={`union-map-${currentStream.edgeId}-${i}`}
                        size="sm"
                        titleText=""
                        hideLabel
                        label="Column"
                        items={MOCK_COLUMNS.map((c) => c.name)}
                        selectedItem={currentMapping[i]}
                        onChange={(d: { selectedItem: string | null }) => updateMappingCell(i, d.selectedItem)}
                        className={styles.unionOutputCell}
                      />
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <p className={styles.stageHint}>Connect at least 1 input to configure the output mapping.</p>
            )}
            <span className={styles.autoColumnsCount}>
              {streams.length > 0 ? streamIndex + 1 : 0} of {streams.length} Stream{streams.length === 1 ? '' : 's'}
            </span>
          </>
        )}

        <Checkbox
          id="union-pass-data-downstream"
          labelText={
            <>
              Pass data downstream without waiting for all inputs to process.{' '}
              <Information size={14} className={styles.fieldHelp} />
            </>
          }
          helperText="Column names are taken from the first connection (alphabetical order)."
          checked={passDownstream}
          onChange={(_e, { checked }) => setPassDownstream(checked)}
        />
      </div>

      {!isManual && (
        <div className={styles.configSection}>
          <span className={styles.configSectionTitle}>When columns differ</span>
          <div className={styles.checkboxStack}>
            <Checkbox
              id="union-differ-warn"
              labelText="Warn"
              checked={columnsDiffer === 'warn'}
              onChange={(_e, { checked }) => checked && setColumnsDiffer('warn')}
            />
            <Checkbox
              id="union-differ-error"
              labelText="Error"
              checked={columnsDiffer === 'error'}
              onChange={(_e, { checked }) => checked && setColumnsDiffer('error')}
            />
            <Checkbox
              id="union-differ-ignore"
              labelText="Ignore"
              checked={columnsDiffer === 'ignore'}
              onChange={(_e, { checked }) => checked && setColumnsDiffer('ignore')}
            />
          </div>
        </div>
      )}

      {!isManual && (
        <div className={styles.configSection}>
          <span className={styles.configSectionTitle}>Output options</span>
          <div className={styles.checkboxStack}>
            <Checkbox
              id="union-output-all"
              labelText="All columns"
              checked={outputOptions === 'all'}
              onChange={(_e, { checked }) => checked && setOutputOptions('all')}
            />
            <Checkbox
              id="union-output-common"
              labelText="Only common columns"
              checked={outputOptions === 'common'}
              onChange={(_e, { checked }) => checked && setOutputOptions('common')}
            />
          </div>
        </div>
      )}

      <div className={styles.configSection}>
        <span className={styles.configSectionTitle}>Output order</span>
        <Checkbox
          id="union-specify-output-order"
          labelText="Specify"
          checked={specifyOrder}
          onChange={(_e, { checked }) => setSpecifyOrder(checked)}
        />

        {specifyOrder && (
          <>
            <div className={styles.unionOrderToolbar}>
              <IconButton kind="ghost" size="sm" label="Move up" disabled={selectedIndex <= 0} onClick={() => moveSelected(-1)}>
                <ArrowUp size={16} />
              </IconButton>
              <IconButton
                kind="ghost"
                size="sm"
                label="Move down"
                disabled={selectedIndex < 0 || selectedIndex >= orderedStreams.length - 1}
                onClick={() => moveSelected(1)}
              >
                <ArrowDown size={16} />
              </IconButton>
            </div>

            <div className={styles.unionOrderTable}>
              <div className={styles.unionOrderHeadRow}>
                <span className={styles.unionOrderHandleSpacer} />
                <span className={styles.unionOrderHeadCell}>Order</span>
                <span className={styles.unionOrderHeadCell}>Connection name</span>
              </div>

              {orderedStreams.map((s, i) => (
                <div
                  key={s.edgeId}
                  className={`${styles.unionOrderRow} ${selectedOrderId === s.edgeId ? styles.unionOrderRowSelected : ''}`}
                  onClick={() => setSelectedOrderId(s.edgeId)}
                >
                  <Draggable size={16} className={styles.unionOrderHandle} />
                  <span className={styles.unionOrderCell}>{i + 1}</span>
                  <span className={styles.unionOrderCell}>{s.label}</span>
                </div>
              ))}

              {orderedStreams.length === 0 && (
                <p className={styles.stageHint}>Connect at least 1 input to order connections.</p>
              )}
            </div>
            <span className={styles.autoColumnsCount}>
              {orderedStreams.length} of {orderedStreams.length} Connection{orderedStreams.length === 1 ? '' : 's'}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
