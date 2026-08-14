// app/(app)/[slug]/dataprep/nodeConfig.ts
// Per-artifact configuration schemas for the right-side inspector. Every
// operator gets its own dedicated set of fields — this is deliberately not
// one generic "properties" form, since a Filter and a Join have nothing in
// common to configure. Visual-only for this pass: values live on the node
// in client state (ArtifactInspector.tsx), nothing is executed or sent
// anywhere yet.

export type ConfigFieldType = 'text' | 'textarea' | 'select' | 'checkbox' | 'number';

export interface ConfigField {
  key: string;
  label: string;
  type: ConfigFieldType;
  help?: string;
  placeholder?: string;
  options?: string[];
  defaultValue?: string | number | boolean;
}

export interface ConfigSection {
  title?: string;
  fields: ConfigField[];
}

export interface OperatorConfig {
  /** Header sub-line, e.g. "Database connection" — the artifact's kind, not its instance name. */
  kindLabel: string;
  /** The "View connection" row shown above the sections — source artifacts only. */
  connectionField?: ConfigField;
  sections: ConfigSection[];
}

export const NODE_CONFIG: Record<string, OperatorConfig> = {
  // ── I/O ──────────────────────────────────────────────────────────
  // Source's Stage tab is bespoke (ArtifactInspector's CUSTOM_STAGES ->
  // SourceStage.tsx: Add data / Connect a new source / drag-and-drop
  // upload) — no generic fields for this one. kindLabel still drives the
  // inspector header; sections stays empty rather than unused dead config.
  'src-database': {
    kindLabel: 'Index Data',
    sections: [],
  },
  // Placeholder until "External data" gets its own dedicated Stage content
  // (same pattern SourceStage.tsx followed for 'src-database') — an empty
  // section still gives the inspector a header and working Save/Cancel
  // instead of rendering nothing for this operator.
  'src-external': {
    kindLabel: 'External data',
    sections: [],
  },
  'src-sample': {
    kindLabel: 'Sample data',
    sections: [{
      title: 'Dataset',
      fields: [
        { key: 'dataset', label: 'Sample dataset', type: 'select', options: ['Retail orders', 'Mortgage applications', 'Support tickets', 'IoT sensor readings'], defaultValue: 'Retail orders' },
        { key: 'rows', label: 'Row count', type: 'number', defaultValue: 1000 },
      ],
    }],
  },
  'src-output': {
    kindLabel: 'Output',
    sections: [{
      title: 'Destination',
      fields: [
        { key: 'destination', label: 'Destination', type: 'select', options: ['Cloud storage', 'Database table', 'Webhook'], defaultValue: 'Cloud storage' },
        { key: 'format', label: 'Format', type: 'select', options: ['CSV', 'JSON', 'Parquet'], defaultValue: 'CSV' },
      ],
    }],
  },

  // ── Preparation ──────────────────────────────────────────────────
  // Custom stage (AutoColumnsStage.tsx) — a column picker, not a field
  // form. kindLabel still drives the inspector header; sections stays
  // empty rather than unused dead config (same pattern as src-database/
  // src-external).
  'prep-auto-columns': {
    kindLabel: 'Auto columns',
    sections: [],
  },
  // Custom stage (CreateSamplesStage.tsx) — row-allocation percentages +
  // random seed, not the generic field form. kindLabel still drives the
  // inspector header; sections stays empty (same pattern as src-database/
  // src-external/prep-auto-columns).
  'prep-create-samples': {
    kindLabel: 'Create samples',
    sections: [],
  },
  // Custom stage (DataCleansingStage.tsx) — four sections (null handling,
  // column picker, null replacement, unwanted characters), not the generic
  // field form. kindLabel still drives the inspector header; sections
  // stays empty (same pattern as prep-auto-columns/prep-create-samples).
  'prep-data-cleansing': {
    kindLabel: 'Data cleansing',
    sections: [],
  },
  // Custom stage (ExpressionStage.tsx) — modular expression blocks, not the
  // generic field form. kindLabel still drives the inspector header;
  // sections stays empty (same pattern as prep-auto-columns/prep-data-cleansing).
  'prep-expression': {
    kindLabel: 'Expression',
    sections: [],
  },
  // Custom stage (ImputationStage.tsx) — numeric column picker + fill
  // strategy, not the generic field form. kindLabel still drives the
  // inspector header; sections stays empty (same pattern as
  // prep-auto-columns/prep-data-cleansing/prep-expression).
  'prep-imputation': {
    kindLabel: 'Imputation',
    sections: [],
  },
  // Custom stage (MultiColumnBinningStage.tsx) — numeric column picker +
  // tile method, not the generic field form. kindLabel still drives the
  // inspector header; sections stays empty (same pattern as
  // prep-auto-columns/prep-imputation).
  'prep-multi-column-binning': {
    kindLabel: 'Multi column binning',
    sections: [],
  },
  // Custom stage (MultiRowFormulaStage.tsx) — update/create target, formula,
  // non-existent-row fallback, and group-by, not the generic field form.
  // kindLabel still drives the inspector header; sections stays empty (same
  // pattern as prep-expression/prep-multi-column-binning).
  'prep-multi-row-formula': {
    kindLabel: 'Multi row formula',
    sections: [],
  },
  // Custom stage (RankStage.tsx) — ranking type(s), dictionary order, sort
  // columns, and optional group-by, not the generic field form. kindLabel
  // still drives the inspector header; sections stays empty (same pattern
  // as prep-multi-row-formula/prep-multi-column-binning).
  'prep-rank': {
    kindLabel: 'Rank',
    sections: [],
  },
  // Custom stage (RowIdStage.tsx) — new column name, starting value, data
  // type (with a conditional character-count field when type is string),
  // position, and optional group-by, not the generic field form. kindLabel
  // still drives the inspector header; sections stays empty (same pattern
  // as prep-rank/prep-multi-row-formula).
  'prep-row-id': {
    kindLabel: 'Row ID',
    sections: [],
  },
  // Custom stage (SampleStage.tsx) — sample method (checks whose labels
  // share one N value: "First N rows", "Last N rows", "Skip first N rows",
  // "1 of every N rows", "First N% of rows", "1 in N chance to include each
  // row") plus optional group-by, not the generic field form. kindLabel
  // still drives the inspector header; sections stays empty (same pattern
  // as prep-row-id/prep-rank).
  'prep-sample': {
    kindLabel: 'Sample',
    sections: [],
  },
  // Custom stage (SelectStage.tsx) — which columns to include (all
  // selected by default, each with its own editable type dropdown) plus a
  // decimal-separator toggle for string/numeric conversions, not the
  // generic field form. kindLabel still drives the inspector header;
  // sections stays empty (same pattern as prep-sample/prep-row-id).
  'prep-select': {
    kindLabel: 'Select columns',
    sections: [],
  },
  // Custom stage (SortStage.tsx) — dictionary order toggle plus the same
  // sort-column-list pattern as prep-rank's "Select columns" (column left,
  // Ascending/Descending order right), not the generic field form.
  // kindLabel still drives the inspector header; sections stays empty (same
  // pattern as prep-rank/prep-select).
  'prep-sort': {
    kindLabel: 'Sort rows',
    sections: [],
  },
  // Custom stage (UniqueStage.tsx) — which columns to find unique values
  // across (search + select-all + column list, same pattern as prep-data-
  // cleansing's "Select column(s) to cleanse"), not the generic field form.
  // kindLabel still drives the inspector header; sections stays empty (same
  // pattern as prep-sort/prep-select).
  'prep-unique': {
    kindLabel: 'Unique rows',
    sections: [],
  },

  // ── Join ─────────────────────────────────────────────────────────
  // Custom stage (AppendColumnsStage.tsx) — the combined Target + Source
  // column list (which ports are actually connected on the canvas decides
  // what's shown — see CustomStageProps.edges), a decimal separator toggle,
  // and the appended-rows overflow policy, not the generic field form.
  // kindLabel still drives the inspector header; sections stays empty (same
  // pattern as every other custom-stage operator).
  'join-append-columns': {
    kindLabel: 'Append columns',
    sections: [],
  },
  // Custom stage (UnionStage.tsx) — how to stack columns (Name/Position/
  // Manual configuration, with the last swapping in a per-connection
  // column-mapping table and hiding the "when columns differ"/"output
  // options" sections below it), plus an output-order table, not the
  // generic field form. kindLabel still drives the inspector header;
  // sections stays empty (same pattern as every other custom-stage
  // operator).
  'join-union': {
    kindLabel: 'Union tables',
    sections: [],
  },
  // Custom stage (MakeGroupStage.tsx) — the two grouping columns (each a
  // column picker with its base type tagged alongside it, no repeats
  // between the two), not the generic field form. kindLabel still drives
  // the inspector header; sections stays empty (same pattern as every
  // other custom-stage operator).
  'join-make-group': {
    kindLabel: 'Make group',
    sections: [],
  },
  // Custom stage (JoinMultipleStage.tsx) — join options (specific columns
  // vs. record position, the former unlocking a per-connection join-column
  // picker and the cartesian-join overflow policy), output rows, and
  // columns to keep, not the generic field form. kindLabel still drives
  // the inspector header; sections stays empty (same pattern as every
  // other custom-stage operator).
  'join-multiple': {
    kindLabel: 'Join multiple tables',
    sections: [],
  },
  // Custom stage (JoinStage.tsx) — the L/J/R output anchor explainer, join
  // options (specific columns vs. record position, the former unlocking
  // the Left/Right join-column pickers), and columns to keep, not the
  // generic field form. kindLabel still drives the inspector header;
  // sections stays empty (same pattern as every other custom-stage
  // operator).
  'join-join': {
    kindLabel: 'Join tables',
    sections: [],
  },

  // ── Parse ────────────────────────────────────────────────────────
  // Custom stage (DateTimeStage.tsx) — incoming language, which column to
  // convert, the incoming format token, and the output column name, not
  // the generic field form. kindLabel still drives the inspector header;
  // sections stays empty (same pattern as every other custom-stage
  // operator).
  'parse-date-time': {
    kindLabel: 'Date time',
    sections: [],
  },
  // Custom stage (RegexStage.tsx) — column to parse, the regex builder
  // (with an insert-token menu, same pattern as DateTimeStage's custom
  // format), case sensitivity, and the output method (Match/Parse/
  // Replace/Tokenize, Replace unlocking its own "Replace with" + insert
  // menu), not the generic field form. kindLabel still drives the
  // inspector header; sections stays empty (same pattern as every other
  // custom-stage operator).
  'parse-regex': {
    kindLabel: 'Regex',
    sections: [],
  },
  // Custom stage (TextToColumnsStage.tsx) — column to split (any type, not
  // just string), a free-text delimiters field, the split-into-columns-vs-
  // rows radio (columns unlocking output count/name and an extra-characters
  // overflow policy), and a "Delimiters to ignore" section (consecutive
  // delimiters plus the four bracket/quote pairs), not the generic field
  // form. kindLabel still drives the inspector header; sections stays empty
  // (same pattern as every other custom-stage operator).
  'parse-text-to-columns': {
    kindLabel: 'Text to columns',
    sections: [],
  },
  // Custom stage (XmlParseStage.tsx) — column with XML to parse (string
  // only), the XML-element-to-parse radio (Root/Auto detect child/Specify
  // child, the last unlocking a child-element text field), and three
  // independent additional-options checkboxes (Output child values, Output
  // outer XML, Ignore XML errors and continue processing data), not the
  // generic field form. kindLabel still drives the inspector header;
  // sections stays empty (same pattern as every other custom-stage
  // operator).
  'parse-xml': {
    kindLabel: 'XML parse',
    sections: [],
  },
  // Custom stage (JsonParseStage.tsx) — JSON field (filtered to the
  // `unknown`-typed columns, the mock schema's stand-in for not-yet-typed
  // JSON payloads), an optional start path, an "Include in output"
  // checkbox, the four-way parsing-method radio (Output values into a
  // single string field / Output values into data type specific fields /
  // Unnest JSON field (AMP only) / Flatten array (AMP only)) with a
  // dynamic hint documenting each mode's exact output columns, and an "On
  // malformed JSON" three-way policy (null-and-continue, with its own
  // corrupt-record-column field / skip the row / stop and error), not the
  // generic field form. Researched from Alteryx's own JSON Parse tool docs
  // plus a second pass against the wider industry (Snowflake FLATTEN's
  // PATH parameter, Spark's PERMISSIVE/DROPMALFORMED/FAILFAST modes) — see
  // the component's header comment for sourcing. kindLabel still drives
  // the inspector header; sections stays empty (same pattern as every
  // other custom-stage operator).
  'parse-json': {
    kindLabel: 'JSON parse',
    sections: [],
  },
  // Custom stage (ExplodeFlattenStage.tsx) — column to explode (filtered to
  // the `unknown`-typed columns, same stand-in as parse-json) plus a
  // "Column structure" radio (Array/Struct) that forks the rest of the
  // form: Array unlocks output column name, an element-position toggle
  // (+ its own column name), and the keep-vs-drop policy for empty/null
  // arrays; Struct unlocks a field-name prefix, a recursive-flatten
  // toggle, and a column-name-collision policy. Researched across Trino
  // UNNEST/WITH ORDINALITY, Snowflake FLATTEN (MODE/OUTER/RECURSIVE), and
  // Spark explode/explode_outer/posexplode — see the component's header
  // comment for the mapping. kindLabel still drives the inspector header;
  // sections stays empty (same pattern as every other custom-stage
  // operator).
  'parse-explode': {
    kindLabel: 'Explode / Flatten',
    sections: [],
  },

  // ── Transformation ───────────────────────────────────────────────
  // Custom stage (AggregateStage.tsx) — the first Transformation-category
  // stage, and a different shape than every Parse/Prep/Join stage so far:
  // two panes instead of one form (researched from Power Query's Group By
  // dialog and Tableau Prep's Aggregate step, both converging on the same
  // split). "Aggregations" is a repeatable row list (column, function,
  // output name, plus Concatenate's own Start/Separator/End sub-fields),
  // each function restricting which columns it accepts the way the
  // underlying SQL actually would (Sum/Average/Median/Standard deviation/
  // Variance: numeric only; Concatenate: string only; Count/Count
  // distinct/Min/Max/First/Last: any type, Count's column itself optional
  // for COUNT(*)). "Group by" reuses RankStage's own column-list picker,
  // optional — empty means the whole input summarizes to one row. Not the
  // generic field form; kindLabel still drives the inspector header;
  // sections stays empty (same pattern as every other custom-stage
  // operator).
  'tx-aggregate': {
    kindLabel: 'Aggregate',
    sections: [],
  },
  // Custom stage (CombineStage.tsx) — built from Downloads/union.png, a
  // screenshot of this exact operator: a Union/Intersect/Except mode
  // switcher (Carbon's ContentSwitcher, not the screenshot's bespoke icon
  // pills), a Distinct/All merge-strategy radio (genuine RadioButtonGroup,
  // same precedent as join-union's "Stack columns vertically using"), and
  // an Advanced section (Union by name / Allow missing columns, the latter
  // disabled until the former is checked — a 1:1 match to Spark's
  // unionByName(df, allowMissingColumns) API) that only renders for Union,
  // since Trino/Spark's INTERSECT/EXCEPT have no by-name equivalent. Not
  // the generic field form; kindLabel still drives the inspector header;
  // sections stays empty (same pattern as every other custom-stage
  // operator).
  'tx-combine': {
    kindLabel: 'Combine',
    sections: [],
  },
  // Custom stage (FilterStage.tsx) — built from Downloads/filter.png (the
  // list view: "Filter if All/Any conditions are met" + a clickable
  // one-line summary per condition + "Add condition") and Downloads/
  // filteredicion de condicion.png (the per-condition "Edit condition"
  // view it drills into: Column/Operator/Enter value(s), a UI/Code
  // switcher, and a delete button), not the generic field form. The
  // operator's own True/False output ports live in operators.ts's
  // tx-filter entry (`outputs: ['True', 'False']`), not here. kindLabel
  // still drives the inspector header; sections stays empty (same pattern
  // as every other custom-stage operator).
  'tx-filter': {
    kindLabel: 'Filter',
    sections: [],
  },
  // Custom stage (LimitStage.tsx) — a single NumberInput, "Limit", default
  // 1000, not the generic field form's old two-field version (Row count +
  // a Top/Bottom/Random sample "Starting from" dropdown). kindLabel still
  // drives the inspector header; sections stays empty (same pattern as
  // every other custom-stage operator).
  'tx-limit': {
    kindLabel: 'Limit',
    sections: [],
  },
  // Custom stage (ArrangeStage.tsx) — built from Downloads/arrange 1.PNG
  // and Downloads/arrange new column.PNG: a manual melt/unpivot builder —
  // optional Columns to Group By, then 1+ Output columns each created via
  // a drill-down sub-view (Output Column Name, Populate with Values From,
  // Add Label Column), not the generic field form. kindLabel still drives
  // the inspector header; sections stays empty (same pattern as every
  // other custom-stage operator).
  'tx-arrange': {
    kindLabel: 'Arrange',
    sections: [],
  },
  // Custom stage (MakeColumnsStage.tsx) — Number of columns (default 2),
  // an Arrange columns radio (Horizontally/Vertically — row-major vs.
  // column-major fill order), and an optional Columns to group by, not the
  // generic field form. kindLabel still drives the inspector header;
  // sections stays empty (same pattern as every other custom-stage
  // operator).
  'tx-make-columns': {
    kindLabel: 'Make columns',
    sections: [],
  },
  // Custom stage (PivotStage.tsx) — built from Downloads/pivot
  // rows---columns.PNG and Downloads/pivot columns---rows.PNG: a Rows →
  // Columns / Columns → Rows switcher forking the whole form between PIVOT
  // (Pivot Column, Value & Aggregation reusing AggregateStage's own
  // function vocabulary, Include Columns, a Missing Values policy) and
  // UNPIVOT (Pivot Columns checklist, Output Column Names, Include
  // Columns), not the generic field form. kindLabel still drives the
  // inspector header; sections stays empty (same pattern as every other
  // custom-stage operator).
  'tx-pivot': {
    kindLabel: 'Pivot',
    sections: [],
  },
  // Custom stage (SqlStage.tsx) — built from Downloads/param3.PNG and
  // Downloads/paramconfig.png: a taller-than-usual SQL TextArea plus 0+
  // parameters, each rendered as its own widget (Text/Number/Checkbox/
  // Date) with a gear icon opening that parameter's own config (name,
  // widget label, widget type, parameter type, default value, remove),
  // not the generic field form. kindLabel still drives the inspector
  // header; sections stays empty (same pattern as every other
  // custom-stage operator).
  'tx-sql': {
    kindLabel: 'SQL',
    sections: [],
  },
  // Custom stage (PythonStage.tsx) — same shape as tx-sql: a tall code
  // editor plus parameters, with its own top hint documenting Databricks'
  // own inputs["data"]/result contract instead of a SQL FROM clause, not
  // the generic field form. kindLabel still drives the inspector header;
  // sections stays empty (same pattern as every other custom-stage
  // operator).
  'tx-python': {
    kindLabel: 'Python',
    sections: [],
  },
  // Both reuse PythonStage's same tall-code-editor-plus-parameters shape
  // (see CUSTOM_STAGES in ArtifactInspector.tsx) — kindLabel here is what
  // differentiates them in the inspector header.
  'code-pyspark': {
    kindLabel: 'PySpark',
    sections: [],
  },
  'code-r': {
    kindLabel: 'R',
    sections: [],
  },
  'tx-ai-function': {
    kindLabel: 'AI Function',
    sections: [{
      title: 'Analysis',
      fields: [
        { key: 'prompt', label: 'What should the AI analyze?', type: 'textarea', placeholder: 'e.g. Summarize sentiment from the review_text column' },
        { key: 'model', label: 'Model', type: 'select', options: ['Balanced', 'Fast', 'Most accurate'], defaultValue: 'Balanced' },
        { key: 'outputColumn', label: 'Output column name', type: 'text', placeholder: 'e.g. sentiment_score' },
      ],
    }],
  },

  // ── AI ───────────────────────────────────────────────────────────
  'ai-transform': {
    kindLabel: 'AI transform',
    sections: [{
      title: 'Prompt',
      fields: [
        { key: 'prompt', label: 'Describe the transformation', type: 'textarea', placeholder: 'e.g. Standardize phone numbers to E.164 format' },
        { key: 'model', label: 'Model', type: 'select', options: ['Balanced', 'Fast', 'Most accurate'], defaultValue: 'Balanced' },
      ],
    }],
  },
  'ai-classify': {
    kindLabel: 'AI classify',
    sections: [{
      title: 'Classification',
      fields: [
        { key: 'column', label: 'Column to classify', type: 'text', placeholder: 'e.g. support_ticket_text' },
        { key: 'labels', label: 'Labels', type: 'textarea', placeholder: 'One per line: Billing, Technical, Other' },
        { key: 'outputColumn', label: 'Output column name', type: 'text', placeholder: 'e.g. category' },
      ],
    }],
  },

  // ── Dataset ──────────────────────────────────────────────────────
  // Custom stage (DatasetStage.tsx) — read-only for now: the catalog path
  // it was pulled from and its real medallion tier (TierBadge, same
  // component/colors the Warehouse Explorer uses). kindLabel still drives
  // the inspector header; sections stays empty (same pattern as every
  // other custom-stage operator).
  'dataset': {
    kindLabel: 'Dataset',
    sections: [],
  },
};

export type FieldValue = string | number | boolean;

export function defaultValuesFor(config: OperatorConfig): Record<string, FieldValue> {
  const values: Record<string, FieldValue> = {};
  if (config.connectionField && config.connectionField.defaultValue !== undefined) {
    values[config.connectionField.key] = config.connectionField.defaultValue;
  }
  for (const section of config.sections) {
    for (const field of section.fields) {
      if (field.defaultValue !== undefined) values[field.key] = field.defaultValue;
    }
  }
  return values;
}
