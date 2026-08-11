// app/(app)/[slug]/dataprep/components/ExplodeFlattenStage.tsx
// The "Explode / Flatten" artifact's dedicated Stage content — not the
// generic field-schema form (see nodeConfig.ts: 'parse-explode' now
// carries empty sections, same pattern as every other custom-stage
// operator). Unlike RegexStage/DateTimeStage/TextToColumnsStage/
// XmlParseStage (dictated) or JsonParseStage (one vendor's own tool docs),
// this operator has no single-vendor reference — "unnest array or struct
// columns into rows or columns" (operators.ts's own description) is a
// warehouse-engine primitive, not an Alteryx tool. Researched across the
// three engines this workspace actually touches or is adjacent to
// (Trino/Presto UNNEST, Snowflake FLATTEN, Spark explode) and converged on
// where they agree:
//
// "Column structure" (Array / Struct) is the fork every engine makes,
// under different names — Snowflake's FLATTEN literally has a MODE =>
// 'ARRAY' | 'OBJECT' | 'BOTH' parameter for exactly this. Array explodes
// into ROWS (one row per element); Struct explodes into COLUMNS (one
// column per field) — matching operators.ts's "into rows or columns"
// verbatim.
//
// Array mode: "Include element position" + its "Position column name"
// mirrors Trino's `UNNEST ... WITH ORDINALITY` (appends an ordinality
// column), Spark's `posexplode` (position alongside each element), and
// Snowflake FLATTEN's INDEX output column — three engines, one concept.
// "Keep rows for empty or null arrays" mirrors Spark's `explode` (drops
// them) vs `explode_outer` (keeps one null-valued row) and Snowflake's
// OUTER => TRUE|FALSE parameter, same semantics under a third name.
// "Output column name" mirrors Trino's `AS t(colname)` aliasing and
// Snowflake's VALUE output column.
//
// Struct mode: "Field name prefix" is the general warehouse-ETL convention
// for promoted struct fields (avoids colliding with existing columns —
// same motivation as JsonParseStage's JSON_Name path notation, just
// applied as a literal column-name prefix instead of a value string).
// "Flatten nested structs recursively" mirrors Snowflake FLATTEN's
// RECURSIVE => TRUE|FALSE and is the generalization of JsonParseStage's
// "Unnest JSON field", which is deliberately one level only — off here
// keeps that same one-level behavior; on walks all the way down. "If
// column name already exists" is this stage's own overflow-policy
// dropdown, same shape as RegexStage's Tokenize "extra columns" policy and
// TextToColumnsStage's "Extra characters" policy — no single engine
// documents this exact wording, it's this UI's own naming for a rename-
// or-overwrite-or-error choice every promotion has to make somehow.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// (mockSchema.ts) has no dedicated array/struct type, so — same reasoning
// as JsonParseStage — "Column to explode" filters to the `unknown`-typed
// columns (raw_metadata, preferences), the mock schema's stand-in for
// not-yet-typed nested payloads. Nothing here explodes real data.

'use client';

import { useEffect, useRef, useState } from 'react';
import { Dropdown, TextInput, Checkbox } from '@carbon/react';
import type { CustomStageProps } from '../types';
import { MOCK_COLUMNS } from '../mockSchema';
import styles from '../dataprep.module.css';

type ColumnStructure = 'array' | 'struct';

const EXPLODE_COLUMNS = MOCK_COLUMNS.filter((c) => c.type === 'unknown').map((c) => c.name);

const NAME_COLLISION_POLICIES = ['Rename with a numeric suffix', 'Overwrite existing column', 'Error'];

export default function ExplodeFlattenStage({ value, onChange }: CustomStageProps) {
  const [column, setColumn] = useState<string | null>(() => (value?.column as string) ?? null);
  const [structure, setStructure] = useState<ColumnStructure>(() => (value?.structure as ColumnStructure) ?? 'array');

  // Array mode. Auto-derive effects skip their first run (didMount refs) —
  // the initial useState already seeded the right value, so re-deriving on
  // mount would stomp a persisted, user-customized name (see RegexStage's
  // matchColumnName for the same fix, first applied there).
  const [outputColumnName, setOutputColumnName] = useState(() => (value?.outputColumnName as string) ?? (column ? `${column}_value` : ''));
  const didMountOutputName = useRef(false);
  useEffect(() => {
    if (!didMountOutputName.current) { didMountOutputName.current = true; return; }
    setOutputColumnName(column ? `${column}_value` : '');
  }, [column]);
  const [includePosition, setIncludePosition] = useState(() => Boolean(value?.includePosition));
  const [positionColumnName, setPositionColumnName] = useState(() => (value?.positionColumnName as string) ?? 'index');
  const [keepEmptyOrNullArrays, setKeepEmptyOrNullArrays] = useState(() => Boolean(value?.keepEmptyOrNullArrays));

  // Struct mode
  const [fieldNamePrefix, setFieldNamePrefix] = useState(() => (value?.fieldNamePrefix as string) ?? (column ? `${column}_` : ''));
  const didMountFieldPrefix = useRef(false);
  useEffect(() => {
    if (!didMountFieldPrefix.current) { didMountFieldPrefix.current = true; return; }
    setFieldNamePrefix(column ? `${column}_` : '');
  }, [column]);
  const [flattenRecursively, setFlattenRecursively] = useState(() => Boolean(value?.flattenRecursively));
  const [nameCollisionPolicy, setNameCollisionPolicy] = useState((value?.nameCollisionPolicy as string) ?? NAME_COLLISION_POLICIES[0]);

  useEffect(() => {
    onChange?.({
      column, structure,
      outputColumnName, includePosition, positionColumnName, keepEmptyOrNullArrays,
      fieldNamePrefix, flattenRecursively, nameCollisionPolicy,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    column, structure,
    outputColumnName, includePosition, positionColumnName, keepEmptyOrNullArrays,
    fieldNamePrefix, flattenRecursively, nameCollisionPolicy,
  ]);

  return (
    <div className={styles.explodeFlattenStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Column to explode*</span>
        </div>
        <Dropdown
          id="explode-flatten-column"
          size="md"
          titleText=""
          hideLabel
          label="Select a column"
          items={EXPLODE_COLUMNS}
          selectedItem={column}
          onChange={(d: { selectedItem: string | null }) => setColumn(d.selectedItem)}
        />
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Column structure</span>
        </div>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="explode-flatten-structure-array"
            labelText="Array"
            checked={structure === 'array'}
            onChange={(_e, { checked }) => checked && setStructure('array')}
          />
          <Checkbox
            id="explode-flatten-structure-struct"
            labelText="Struct"
            checked={structure === 'struct'}
            onChange={(_e, { checked }) => checked && setStructure('struct')}
          />
        </div>
        <p className={styles.stageHint}>
          Array columns explode into rows — one row per element. Struct columns explode into columns — one column per field.
        </p>
      </div>

      {structure === 'array' && (
        <div className={styles.configSection}>
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Output column name</span>
          </div>
          <TextInput
            id="explode-flatten-output-column-name"
            hideLabel
            labelText="Output column name"
            value={outputColumnName}
            onChange={(e) => setOutputColumnName(e.target.value)}
          />

          <div>
            <Checkbox
              id="explode-flatten-include-position"
              labelText="Include element position"
              checked={includePosition}
              onChange={(_e, { checked }) => setIncludePosition(checked)}
            />
            <p className={styles.stageHint}>Adds a column with each element's position in the original array, starting at 0.</p>
          </div>
          {includePosition && (
            <>
              <div className={styles.fieldLabelRow}>
                <span className={styles.fieldLabel}>Position column name</span>
              </div>
              <TextInput
                id="explode-flatten-position-column-name"
                hideLabel
                labelText="Position column name"
                value={positionColumnName}
                onChange={(e) => setPositionColumnName(e.target.value)}
              />
            </>
          )}

          <div>
            <Checkbox
              id="explode-flatten-keep-empty-null"
              labelText="Keep rows for empty or null arrays"
              checked={keepEmptyOrNullArrays}
              onChange={(_e, { checked }) => setKeepEmptyOrNullArrays(checked)}
            />
            <p className={styles.stageHint}>
              {keepEmptyOrNullArrays
                ? 'A row with an empty or null array is kept as a single row with a null value.'
                : 'A row with an empty or null array is dropped from the output.'}
            </p>
          </div>
        </div>
      )}

      {structure === 'struct' && (
        <div className={styles.configSection}>
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Field name prefix</span>
          </div>
          <TextInput
            id="explode-flatten-field-prefix"
            hideLabel
            labelText="Field name prefix"
            value={fieldNamePrefix}
            onChange={(e) => setFieldNamePrefix(e.target.value)}
          />

          <div>
            <Checkbox
              id="explode-flatten-recursive"
              labelText="Flatten nested structs recursively"
              checked={flattenRecursively}
              onChange={(_e, { checked }) => setFlattenRecursively(checked)}
            />
            <p className={styles.stageHint}>
              {flattenRecursively
                ? 'Nested struct fields are flattened all the way down, each prefixed by its full path.'
                : 'Only this struct’s direct fields become columns — a nested struct stays as one struct column.'}
            </p>
          </div>

          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>If column name already exists</span>
          </div>
          <Dropdown
            id="explode-flatten-name-collision"
            size="md"
            titleText=""
            hideLabel
            direction="top"
            label="Select a policy"
            items={NAME_COLLISION_POLICIES}
            selectedItem={nameCollisionPolicy}
            onChange={(d: { selectedItem: string | null }) => setNameCollisionPolicy(d.selectedItem ?? NAME_COLLISION_POLICIES[0])}
          />
        </div>
      )}
    </div>
  );
}
