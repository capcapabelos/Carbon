// app/(app)/[slug]/dataprep/operators.ts
// The operator catalog for the Data Prep canvas — original to this shell,
// not copied from any reference. Grouped the way a curation flow actually
// reads: bring data in, clean it, reshape it, then hand off the result.

import {
  Db2Database,
  DocumentImport,
  DataVis_1,
  Column,
  DataRefinery,
  Copy,
  Filter,
  Function as FunctionIcon,
  DataEnrichment,
  DataBin,
  Calculation,
  SortingHighestToLowestNumber,
  Identification,
  ColumnDependency,
  DataAdd,
  Merge,
  FlowConnection,
  ChartVennDiagram,
  Group,
  Calendar,
  CodeBlock,
  Split,
  Xml,
  Json,
  RowExpand,
  DataConnected,
  Arrange,
  Grid,
  Categories,
  SortAscending,
  Shuffle,
  Rule,
  Export,
  AiGenerate,
  DataTable,
} from '@carbon/icons-react';
import { SqlIcon, PythonIcon, SparkIcon, RIcon } from './operatorIcons';
import type { Operator, OperatorCategory } from './types';

export const CATEGORY_LABEL: Record<OperatorCategory, string> = {
  source: 'I/O',
  prep: 'Data prep',
  join: 'Join',
  parse: 'Parse',
  transform: 'Transformation',
  code: 'Code',
  dataset: 'Dataset',
};

export const CATEGORY_COLOR: Record<OperatorCategory, string> = {
  source: '#a2191f', // Carbon red-70 — garnet
  prep: '#0f62fe',
  join: '#ff832b',
  parse: '#0e6027', // Carbon green-70 — deep jungle green
  transform: '#8a3ffc',
  code: '#007d79', // Carbon teal-60
  // The palette swatch only — an actual Dataset node on canvas overrides
  // this with its own real tier color (PrepCanvas reads node.tier), same
  // green lib/datasets/tier.ts's own comment uses for "untiered/normal."
  dataset: '#24a148',
};

export const OPERATORS: Operator[] = [
  // ── I/O ──────────────────────────────────────────────────────────
  { id: 'src-database', category: 'source', color: CATEGORY_COLOR.source, icon: Db2Database, title: 'Index Data', description: 'Add data from Index Catalog', hasInput: false },
  { id: 'src-external', category: 'source', color: CATEGORY_COLOR.source, icon: DocumentImport, title: 'External data', description: 'Import data from external source', hasInput: false },
  { id: 'src-sample', category: 'source', color: CATEGORY_COLOR.source, icon: DataVis_1, title: 'Sample data', description: 'Load sample data to get started', hasInput: false },
  { id: 'src-output', category: 'source', color: CATEGORY_COLOR.source, icon: Export, title: 'Output', description: 'Export data outside of Carbon Flows', outputs: [] },

  // ── Preparation ──────────────────────────────────────────────────
  { id: 'prep-auto-columns', category: 'prep', color: CATEGORY_COLOR.prep, icon: ColumnDependency, title: 'Auto columns', description: "Automatically change a column's type" },
  { id: 'prep-create-samples', category: 'prep', color: CATEGORY_COLOR.prep, icon: DataAdd, title: 'Create samples', description: 'Create custom samples from a data stream', outputs: ['Estimation', 'Validation', 'Holdout'] },
  { id: 'prep-data-cleansing', category: 'prep', color: CATEGORY_COLOR.prep, icon: DataRefinery, title: 'Data cleansing', description: 'Replace nulls, remove unwanted characters, and change the case of strings' },
  { id: 'prep-expression', category: 'prep', color: CATEGORY_COLOR.prep, icon: FunctionIcon, title: 'Expression', description: 'Create a new column or update an existing one using an expression' },
  { id: 'prep-imputation', category: 'prep', color: CATEGORY_COLOR.prep, icon: DataEnrichment, title: 'Imputation', description: 'Clean missing values in a dataset' },
  { id: 'prep-multi-column-binning', category: 'prep', color: CATEGORY_COLOR.prep, icon: DataBin, title: 'Multi column binning', description: 'Sort numeric columns into bins for use in statistical modeling' },
  { id: 'prep-multi-row-formula', category: 'prep', color: CATEGORY_COLOR.prep, icon: Calculation, title: 'Multi row formula', description: 'Create a new column or update an existing one using an expression that references multiple rows' },
  { id: 'prep-rank', category: 'prep', color: CATEGORY_COLOR.prep, icon: SortingHighestToLowestNumber, title: 'Rank', description: 'Rank data by selecting one or more ranking types, sorting by columns, specifying order, and optionally grouping by columns' },
  { id: 'prep-row-id', category: 'prep', color: CATEGORY_COLOR.prep, icon: Identification, title: 'Row ID', description: 'Assign a unique identifier to each row in a dataset' },
  { id: 'prep-sample', category: 'prep', color: CATEGORY_COLOR.prep, icon: DataVis_1, title: 'Sample', description: 'Limit the data flow to a set number of rows' },
  { id: 'prep-select', category: 'prep', color: CATEGORY_COLOR.prep, icon: Column, title: 'Select', description: 'Select, rename, and reorder columns' },
  { id: 'prep-sort', category: 'prep', color: CATEGORY_COLOR.prep, icon: SortAscending, title: 'Sort', description: 'Order rows based on column values' },
  { id: 'prep-unique', category: 'prep', color: CATEGORY_COLOR.prep, icon: Copy, title: 'Unique', description: 'Remove duplicate rows' },

  // ── Join ─────────────────────────────────────────────────────────
  { id: 'join-append-columns', category: 'join', color: CATEGORY_COLOR.join, icon: ColumnDependency, title: 'Append columns', description: 'Append every row from a source dataset to every row of a target dataset', inputs: ['Target', 'Source'] },
  { id: 'join-union', category: 'join', color: CATEGORY_COLOR.join, icon: ChartVennDiagram, title: 'Union', description: 'Combine two or more datasets by column name or position — in the output, each column contains the rows from every input' },
  { id: 'join-make-group', category: 'join', color: CATEGORY_COLOR.join, icon: Group, title: 'Make group', description: 'Assemble groups of data' },
  { id: 'join-multiple', category: 'join', color: CATEGORY_COLOR.join, icon: FlowConnection, title: 'Join multiple', description: 'Combine multiple datasets by column or row position — in the joined output, each row contains the columns from every input dataset' },
  { id: 'join-join', category: 'join', color: CATEGORY_COLOR.join, icon: Merge, title: 'Join', description: 'Combine two datasets by column — in the joined output, each row contains the columns from both input datasets', inputs: ['Left', 'Right'], outputs: ['L', 'J', 'R'] },

  // ── Parse ────────────────────────────────────────────────────────
  { id: 'parse-date-time', category: 'parse', color: CATEGORY_COLOR.parse, icon: Calendar, title: 'Date time', description: 'Transform date-time data into a variety of formats' },
  { id: 'parse-regex', category: 'parse', color: CATEGORY_COLOR.parse, icon: CodeBlock, title: 'Regex', description: 'Parse, match, replace, or tokenize string data' },
  { id: 'parse-text-to-columns', category: 'parse', color: CATEGORY_COLOR.parse, icon: Split, title: 'Text to columns', description: 'Split the text of a column into multiple columns or rows' },
  { id: 'parse-xml', category: 'parse', color: CATEGORY_COLOR.parse, icon: Xml, title: 'XML parse', description: 'Parse XML into columns' },
  { id: 'parse-json', category: 'parse', color: CATEGORY_COLOR.parse, icon: Json, title: 'JSON parse', description: 'Parse JSON into a table schema' },
  { id: 'parse-explode', category: 'parse', color: CATEGORY_COLOR.parse, icon: RowExpand, title: 'Explode / Flatten', description: 'Unnest array or struct columns into rows or columns' },

  // ── Transformation ───────────────────────────────────────────────
  { id: 'tx-aggregate', category: 'transform', color: CATEGORY_COLOR.transform, icon: Categories, title: 'Aggregate', description: 'Summarize rows' },
  { id: 'tx-combine', category: 'transform', color: CATEGORY_COLOR.transform, icon: DataConnected, title: 'Combine', description: 'Merge data from two datasets' },
  { id: 'tx-filter', category: 'transform', color: CATEGORY_COLOR.transform, icon: Filter, title: 'Filter', description: 'Select matching rows', outputs: ['True', 'False'] },
  { id: 'tx-limit', category: 'transform', color: CATEGORY_COLOR.transform, icon: Rule, title: 'Limit', description: 'Restrict row count' },
  { id: 'tx-arrange', category: 'transform', color: CATEGORY_COLOR.transform, icon: Arrange, title: 'Arrange', description: 'Manually pivot rows and columns' },
  { id: 'tx-make-columns', category: 'transform', color: CATEGORY_COLOR.transform, icon: Grid, title: 'Make columns', description: 'Arrange rows of data into multiple columns' },
  { id: 'tx-pivot', category: 'transform', color: CATEGORY_COLOR.transform, icon: Shuffle, title: 'Pivot', description: 'Rotate columns and rows' },
  { id: 'tx-ai-function', category: 'transform', color: CATEGORY_COLOR.transform, icon: AiGenerate, title: 'AI Function', description: 'Analyze data with AI' },

  // ── Code ─────────────────────────────────────────────────────────
  // Unlike SQL/Python everywhere else in this file (see operatorIcons.tsx's
  // FileGlyph-derived pair), these badges are NOT plainIcon — they get the
  // same solid color-plate + circle treatment as Preparation, with the
  // brand glyph forced to white so it reads on the fill (see SqlIcon/
  // PythonIcon/SparkIcon's own white-forcing in operatorIcons.tsx).
  { id: 'tx-python', category: 'code', color: CATEGORY_COLOR.code, icon: PythonIcon, title: 'Python', description: 'Write custom Python code' },
  { id: 'tx-sql', category: 'code', color: CATEGORY_COLOR.code, icon: SqlIcon, title: 'SQL', description: 'Write custom SQL code' },
  { id: 'code-pyspark', category: 'code', color: CATEGORY_COLOR.code, icon: SparkIcon, title: 'PySpark', description: 'Write custom PySpark code' },
  { id: 'code-r', category: 'code', color: CATEGORY_COLOR.code, icon: RIcon, title: 'R', description: 'Write custom R code' },

  // ── Dataset ──────────────────────────────────────────────────────
  // The only operator whose canvas color isn't fixed by category — see
  // PrepCanvas's own node-render branch, which reads `node.tier` instead
  // of `op.color` for any node of this operator. Default port behavior
  // (one input, one output) is intentional: this is the one artifact meant
  // to sit anywhere in a flow, not just at its start or end. Usually
  // dropped onto the canvas only via "Pull dataset(s)" (Index Data's
  // catalog browser, SourceStage.tsx) — never dragged from the palette, so
  // 'dataset' stays out of CATEGORY_ORDER below on purpose (PaletteSidebar
  // only renders categories that appear there). The entry itself still has
  // to exist in OPERATORS, though: that's what an existing canvas node's
  // `operatorId` resolves against for its icon/color/ports.
  { id: 'dataset', category: 'dataset', color: CATEGORY_COLOR.dataset, icon: DataTable, title: 'Dataset', description: 'A governed dataset from the Index Catalog, at its current medallion tier' },
];

export const OPERATOR_BY_ID: Record<string, Operator> = Object.fromEntries(
  OPERATORS.map((op) => [op.id, op]),
);

// 'dataset' deliberately omitted — see its own OPERATORS entry above.
export const CATEGORY_ORDER: OperatorCategory[] = ['source', 'prep', 'join', 'parse', 'transform', 'code'];
