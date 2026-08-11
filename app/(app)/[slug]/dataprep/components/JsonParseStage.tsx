// app/(app)/[slug]/dataprep/components/JsonParseStage.tsx
// The "JSON parse" artifact's dedicated Stage content — not the generic
// field-schema form (see nodeConfig.ts: 'parse-json' now carries empty
// sections, same pattern as every other custom-stage operator). Unlike
// RegexStage/DateTimeStage/TextToColumnsStage/XmlParseStage, this one
// wasn't dictated field-by-field — it's built from Alteryx's own JSON
// Parse tool documentation (help.alteryx.com/current/en/designer/tools/
// developer/json-parse-tool.html), cross-checked against a second
// walkthrough (The Data School's "JSON Parse Tool in Alteryx 2024.2")
// rather than a screenshot/video or a spoken spec:
//
// "JSON Field" requires "valid JSON with all the text for a record in a
// single cell" (the doc's own wording, kept as the field's hint). MOCK_COLUMNS
// (mockSchema.ts) has no dedicated JSON type — the closest stand-in isn't
// the `string` columns RegexStage/DateTimeStage/XmlParseStage use (those
// are plain human text, e.g. email/customer_id), it's the `unknown`-typed
// ones (raw_metadata, preferences), since those are the mock schema's own
// placeholders for not-yet-typed structured payloads. "Include in output"
// (its own checkbox, default off) controls whether that source JSON column
// rides along in the output stream — the doc calls this "Input in Output"
// in one scrape and "Include in Output" in another; used the latter as the
// more likely real label, and defaulted it off absent a documented default.
//
// "Parsing method" is a four-way radio (same mutually-exclusive-checkboxes
// shape as every other Parse stage's mode switch), defaulting to Output
// values into a single string field — the tool's original/simplest mode.
// The doc documents each mode's exact output columns, reproduced here as a
// dynamic hint below the selected option rather than invented: single
// string field emits JSON_Name/JSON_ValueString; data type specific fields
// emits JSON_Name plus one JSON_Value* column per type (JSON_ValueString/
// Int/Float/Bool), each showing "[Null]" when the value isn't that type;
// Unnest JSON field expands one nesting level, leaving deeper objects as
// JSON text in their own columns; Flatten array expands a JSON array
// column into one row per element, emitting a "{column}_flatten" value
// column and a "{column}_idx" sequential-index column, and only applies to
// array-valued columns. The last two are AMP-only in the real tool — kept
// as a static "(AMP only)" label suffix plus a hint above the radio, not
// wired to any actual engine toggle since this pass has no engine at all.
//
// Two fields added on a second pass, after checking this stage against the
// wider industry (not just Alteryx's one tool) — both real gaps, both
// grounded rather than invented:
//
// "Start path" mirrors Snowflake FLATTEN's own PATH parameter (flatten
// from a nested path instead of the document root) — every other Parse
// stage that can target something narrower than "the whole field" already
// does (XmlParseStage's Root/Auto detect child/Specify child), JSON parse
// had no equivalent until now. Optional, blank means "parse from the root"
// — the behavior this stage had before this field existed.
//
// "On malformed JSON" reproduces the exact three-way split every major
// JSON reader converges on under different names — Spark's own `mode`
// option (PERMISSIVE/DROPMALFORMED/FAILFAST, PERMISSIVE being Spark's
// documented default), and Snowflake's PARSE_JSON (errors) vs
// TRY_PARSE_JSON (returns NULL) split for the same two ends of that
// spectrum. "Set values to null and continue" is PERMISSIVE and this
// stage's own default; its "Corrupt record column name" (default
// `_corrupt_record`) mirrors Spark's `columnNameOfCorruptRecord` option,
// which captures the raw malformed text for later inspection instead of
// silently discarding it. "Skip the row" is DROPMALFORMED. "Stop and
// error" is FAILFAST. XmlParseStage already had this same concept
// ("Ignore XML errors and continue processing data") as a single checkbox
// — JSON parse gets the fuller three-way version instead of collapsing it,
// since "null the bad fields" and "drop the whole row" are genuinely
// different recovery strategies, not one on/off switch.
//
// UI only, same scope as every other artifact stage so far: MOCK_COLUMNS
// stands in for a real input schema; nothing here parses real JSON.

'use client';

import { useEffect, useState } from 'react';
import { Dropdown, TextInput, Checkbox } from '@carbon/react';
import { MOCK_COLUMNS } from '../mockSchema';
import type { CustomStageProps } from '../types';
import styles from '../dataprep.module.css';

type ParsingMethod = 'single-string-field' | 'data-type-specific-fields' | 'unnest-json-field' | 'flatten-array';
type MalformedPolicy = 'null-and-continue' | 'skip-row' | 'stop-and-error';

const JSON_COLUMNS = MOCK_COLUMNS.filter((c) => c.type === 'unknown').map((c) => c.name);

const PARSING_METHOD_HINTS: Record<ParsingMethod, string> = {
  'single-string-field': 'Produces two output fields: JSON_Name (the hierarchical key path) and JSON_ValueString (the corresponding value).',
  'data-type-specific-fields': "Produces five output fields: JSON_Name, JSON_ValueString, JSON_ValueInt, JSON_ValueFloat, and JSON_ValueBool — each populated according to the value's type ([Null] otherwise).",
  'unnest-json-field': 'Creates columns one level deeper into the JSON structure; nested objects remain as JSON text in their own output columns.',
  'flatten-array': 'Expands a JSON array column into a separate row per element. Applies only to columns with array values. Produces two output fields: {column}_flatten and {column}_idx.',
};

const MALFORMED_POLICY_HINTS: Record<MalformedPolicy, string> = {
  'null-and-continue': 'Fields that fail to parse are set to null; the row is kept and the rest of its fields parse normally.',
  'skip-row': 'A row with malformed JSON is dropped from the output entirely.',
  'stop-and-error': 'Processing stops and the flow errors on the first malformed row.',
};

export default function JsonParseStage({ value, onChange }: CustomStageProps) {
  const [column, setColumn] = useState<string | null>(() => (value?.column as string) ?? null);
  const [startPath, setStartPath] = useState(() => (value?.startPath as string) ?? '');
  const [includeInOutput, setIncludeInOutput] = useState(() => Boolean(value?.includeInOutput));

  const [parsingMethod, setParsingMethod] = useState<ParsingMethod>(() => (value?.parsingMethod as ParsingMethod) ?? 'single-string-field');

  const [malformedPolicy, setMalformedPolicy] = useState<MalformedPolicy>(() => (value?.malformedPolicy as MalformedPolicy) ?? 'null-and-continue');
  const [corruptRecordColumnName, setCorruptRecordColumnName] = useState(() => (value?.corruptRecordColumnName as string) ?? '_corrupt_record');

  useEffect(() => {
    onChange?.({ column, startPath, includeInOutput, parsingMethod, malformedPolicy, corruptRecordColumnName });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [column, startPath, includeInOutput, parsingMethod, malformedPolicy, corruptRecordColumnName]);

  return (
    <div className={styles.jsonParseStage}>
      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>JSON Field*</span>
        </div>
        <Dropdown
          id="json-parse-column"
          size="md"
          titleText=""
          hideLabel
          label="Select a column"
          items={JSON_COLUMNS}
          selectedItem={column}
          onChange={(d: { selectedItem: string | null }) => setColumn(d.selectedItem)}
        />
        <p className={styles.stageHint}>The field must contain valid JSON with all the text for a record in a single cell.</p>

        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Start path</span>
        </div>
        <TextInput
          id="json-parse-start-path"
          hideLabel
          labelText="Start path"
          placeholder="e.g. results.items (optional)"
          value={startPath}
          onChange={(e) => setStartPath(e.target.value)}
        />
        <p className={styles.stageHint}>Parses from this nested path instead of the document root. Leave blank to parse the entire document.</p>

        <Checkbox
          id="json-parse-include-in-output"
          labelText="Include in output"
          checked={includeInOutput}
          onChange={(_e, { checked }) => setIncludeInOutput(checked)}
        />
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>Parsing method</span>
        </div>
        <p className={styles.stageHint}>Unnest JSON field and Flatten array require the AMP engine.</p>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="json-parse-method-single-string"
            labelText="Output values into a single string field"
            checked={parsingMethod === 'single-string-field'}
            onChange={(_e, { checked }) => checked && setParsingMethod('single-string-field')}
          />
          <Checkbox
            id="json-parse-method-data-type-specific"
            labelText="Output values into data type specific fields"
            checked={parsingMethod === 'data-type-specific-fields'}
            onChange={(_e, { checked }) => checked && setParsingMethod('data-type-specific-fields')}
          />
          <Checkbox
            id="json-parse-method-unnest"
            labelText="Unnest JSON field (AMP only)"
            checked={parsingMethod === 'unnest-json-field'}
            onChange={(_e, { checked }) => checked && setParsingMethod('unnest-json-field')}
          />
          <Checkbox
            id="json-parse-method-flatten-array"
            labelText="Flatten array (AMP only)"
            checked={parsingMethod === 'flatten-array'}
            onChange={(_e, { checked }) => checked && setParsingMethod('flatten-array')}
          />
        </div>
        <p className={styles.stageHint}>{PARSING_METHOD_HINTS[parsingMethod]}</p>
      </div>

      <div className={styles.configSection}>
        <div className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>On malformed JSON</span>
        </div>
        <div className={styles.checkboxStack}>
          <Checkbox
            id="json-parse-malformed-null"
            labelText="Set values to null and continue"
            checked={malformedPolicy === 'null-and-continue'}
            onChange={(_e, { checked }) => checked && setMalformedPolicy('null-and-continue')}
          />
          <Checkbox
            id="json-parse-malformed-skip"
            labelText="Skip the row"
            checked={malformedPolicy === 'skip-row'}
            onChange={(_e, { checked }) => checked && setMalformedPolicy('skip-row')}
          />
          <Checkbox
            id="json-parse-malformed-error"
            labelText="Stop and error"
            checked={malformedPolicy === 'stop-and-error'}
            onChange={(_e, { checked }) => checked && setMalformedPolicy('stop-and-error')}
          />
        </div>
        <p className={styles.stageHint}>{MALFORMED_POLICY_HINTS[malformedPolicy]}</p>

        {malformedPolicy === 'null-and-continue' && (
          <>
            <div className={styles.fieldLabelRow}>
              <span className={styles.fieldLabel}>Corrupt record column name</span>
            </div>
            <TextInput
              id="json-parse-corrupt-record-column"
              hideLabel
              labelText="Corrupt record column name"
              value={corruptRecordColumnName}
              onChange={(e) => setCorruptRecordColumnName(e.target.value)}
            />
            <p className={styles.stageHint}>Captures the original malformed text for rows that failed to parse.</p>
          </>
        )}
      </div>
    </div>
  );
}
