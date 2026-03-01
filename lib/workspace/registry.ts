// ═══════════════════════════════════════════════════════════════════
// lib/workspace/registry.ts — Ciro's Native Capability Registry
//
// This is the catalog of EVERYTHING Ciro can do beyond connecting
// APIs. Every action is defined here with its metadata, parameters,
// keywords, and search tokens.
//
// The registry is lazy-loaded and cached, just like NodeRegistry.
// It produces IndexedActions that the capability resolver consumes.
//
// To add a new action:
//   1. Define it in the ACTIONS array below
//   2. Create its executor in actions/{name}.ts
//   3. Register the executor in executor.ts
//   4. Done — Ciro can now discover and use it
// ═══════════════════════════════════════════════════════════════════

import type {
  WorkspaceAction,
  IndexedAction,
  ActionCategory,
  RegisteredAction,
  ActionExecutor,
} from './types';

// ============================================================================
// STOP WORDS — Same filtering as capability-resolver
// ============================================================================

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'shall',
  'should', 'may', 'might', 'must', 'can', 'could', 'and', 'but', 'or',
  'not', 'no', 'nor', 'for', 'of', 'to', 'in', 'on', 'at', 'by', 'with',
  'from', 'up', 'about', 'into', 'through', 'during', 'before', 'after',
  'all', 'each', 'every', 'both', 'few', 'more', 'most', 'other', 'some',
  'such', 'than', 'too', 'very', 'just', 'that', 'this', 'these', 'those',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1 && !STOP_WORDS.has(w));
}

function splitCamel(s: string): string[] {
  return s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/\s+/).filter(p => p.length > 1);
}

// ============================================================================
// ACTION DEFINITIONS — The complete catalog
// ============================================================================

const ACTIONS: WorkspaceAction[] = [

  // ════════════════════════════════════════════════════════════════════
  // TRANSFORMERS → ANALYSIS (read-only, deterministic)
  // ════════════════════════════════════════════════════════════════════

  {
    id: 'workspace.transformer.field_distribution',
    displayName: 'Field Distribution',
    description: 'Analyze value distribution, frequency, and statistics of any field in any type',
    longDescription: 'Computes histogram, min/max/mean/median, null rate, cardinality, and top values for a given field. Works on any data type in the canvas.',
    category: 'transformer',
    subcategory: 'analysis',
    effect: 'read',
    scope: 'field',
    complexity: 'trivial',
    keywords: ['distribution', 'histogram', 'frequency', 'stats', 'statistics', 'values', 'field', 'analyze', 'count', 'average', 'mean', 'median', 'min', 'max', 'cardinality', 'unique'],
    exampleQueries: ['show me the distribution of status field', 'what values does priority have', 'analyze the price field', 'stats for arrival_time'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type to analyze', type: 'typeName', required: true, autoResolvable: true, inferenceHint: 'Infer from context or ask user which type' },
      { name: 'fieldName', displayName: 'Field', description: 'The field to analyze', type: 'fieldName', required: true, autoResolvable: true, inferenceHint: 'Infer from user mention or ask' },
      { name: 'buckets', displayName: 'Buckets', description: 'Number of histogram buckets for numeric fields', type: 'number', required: false, default: 10 },
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: false,
    outputDescription: 'Distribution object with histogram, statistics, null rate, and top values',
    outputSchema: { histogram: 'Array<{bucket, count}>', min: 'number', max: 'number', mean: 'number', median: 'number', nullRate: 'number', topValues: 'Array<{value, count}>' },
    icon: '📊',
    tags: ['analysis', 'data-quality'],
  },

  {
    id: 'workspace.transformer.cross_tabulation',
    displayName: 'Cross Tabulation',
    description: 'Analyze the relationship and correlation between two fields in the same type',
    category: 'transformer',
    subcategory: 'analysis',
    effect: 'read',
    scope: 'type',
    complexity: 'light',
    keywords: ['correlation', 'crosstab', 'cross', 'tabulation', 'relationship', 'compare', 'fields', 'versus', 'vs', 'between', 'association'],
    exampleQueries: ['is there a correlation between price and rating', 'compare region vs revenue', 'cross-tabulate status and priority'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type', type: 'typeName', required: true, autoResolvable: true },
      { name: 'fieldA', displayName: 'Field A', description: 'First field', type: 'fieldName', required: true },
      { name: 'fieldB', displayName: 'Field B', description: 'Second field', type: 'fieldName', required: true },
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: false,
    outputDescription: 'Correlation matrix, strength score, and breakdown by value pairs',
    icon: '🔀',
    tags: ['analysis', 'correlation'],
  },

  {
    id: 'workspace.transformer.segment_profile',
    displayName: 'Segment Profile',
    description: 'Generate a complete statistical profile of a data segment filtered by criteria',
    category: 'transformer',
    subcategory: 'analysis',
    effect: 'read',
    scope: 'type',
    complexity: 'light',
    keywords: ['segment', 'profile', 'filter', 'subset', 'group', 'cohort', 'where', 'breakdown', 'slice'],
    exampleQueries: ['profile users where country is Spain', 'show me the segment of orders above $100', 'break down premium users'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type', type: 'typeName', required: true, autoResolvable: true },
      { name: 'criteria', displayName: 'Filter Criteria', description: 'How to filter the segment (field=value or expression)', type: 'segmentCriteria', required: true, inferenceHint: 'Build from user description like "where status is active"' },
      { name: 'metricsFields', displayName: 'Metrics', description: 'Specific fields to profile (empty = all)', type: 'json', required: false, default: [] },
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: false,
    outputDescription: 'Segment size, field statistics, distribution, outliers, and comparison to full population',
    icon: '🎯',
    tags: ['analysis', 'segmentation'],
  },

  {
    id: 'workspace.transformer.temporal_trend',
    displayName: 'Temporal Trend',
    description: 'Analyze how a field changes over time — detect trends, seasonality, and anomalies',
    category: 'transformer',
    subcategory: 'analysis',
    effect: 'read',
    scope: 'type',
    complexity: 'light',
    keywords: ['trend', 'temporal', 'time', 'series', 'evolution', 'over time', 'growth', 'decline', 'seasonal', 'timeline', 'history'],
    exampleQueries: ['how has revenue changed over time', 'show me the trend of signups', 'is there seasonality in orders'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type', type: 'typeName', required: true, autoResolvable: true },
      { name: 'valueField', displayName: 'Value Field', description: 'The field to track', type: 'fieldName', required: true },
      { name: 'dateField', displayName: 'Date Field', description: 'The timestamp field', type: 'fieldName', required: true, inferenceHint: 'Auto-detect timestamp/date fields' },
      { name: 'interval', displayName: 'Interval', description: 'Aggregation interval', type: 'enum', required: false, default: 'auto', options: [
        { value: 'auto', label: 'Auto-detect' },
        { value: 'hour', label: 'Hourly' },
        { value: 'day', label: 'Daily' },
        { value: 'week', label: 'Weekly' },
        { value: 'month', label: 'Monthly' },
      ]},
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: false,
    outputDescription: 'Time series array, trend direction, growth rate, anomaly points, and optional seasonality pattern',
    icon: '📈',
    tags: ['analysis', 'temporal'],
  },

  {
    id: 'workspace.transformer.completeness_audit',
    displayName: 'Completeness Audit',
    description: 'Audit data completeness — null rates, missing patterns, and quality score per field',
    category: 'transformer',
    subcategory: 'analysis',
    effect: 'read',
    scope: 'type',
    complexity: 'trivial',
    keywords: ['completeness', 'audit', 'null', 'missing', 'empty', 'quality', 'gaps', 'coverage', 'filled', 'blank'],
    exampleQueries: ['how complete is my data', 'which fields have the most nulls', 'audit data quality', 'show me missing data'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type to audit', type: 'typeName', required: true, autoResolvable: true },
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: false,
    outputDescription: 'Per-field completeness percentage, null patterns, overall quality score, and recommendations',
    icon: '🔍',
    tags: ['analysis', 'data-quality'],
  },

  {
    id: 'workspace.transformer.relationship_map',
    displayName: 'Relationship Map',
    description: 'Map all relationships from a type — connections, strength, orphan rate, fan-out patterns',
    category: 'transformer',
    subcategory: 'analysis',
    effect: 'read',
    scope: 'relationship',
    complexity: 'light',
    keywords: ['relationship', 'map', 'connections', 'links', 'graph', 'network', 'references', 'foreign', 'join', 'orphan', 'fan-out'],
    exampleQueries: ['what connects to Orders', 'show me the relationship map', 'which types are linked', 'find orphan records'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The root type to map from', type: 'typeName', required: true, autoResolvable: true },
      { name: 'depth', displayName: 'Depth', description: 'How many hops to traverse', type: 'number', required: false, default: 2 },
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: false,
    outputDescription: 'Connected types, edge counts, orphan rate, fan-out statistics, strongest/weakest links',
    icon: '🕸️',
    tags: ['analysis', 'relationships'],
  },

  // ════════════════════════════════════════════════════════════════════
  // TRANSFORMERS → MUTATION (modifies data, requires confirmation)
  // ════════════════════════════════════════════════════════════════════

  {
    id: 'workspace.transformer.deduplicate',
    displayName: 'Deduplicate',
    description: 'Find and merge duplicate records based on matching fields',
    category: 'transformer',
    subcategory: 'mutation',
    effect: 'write',
    scope: 'type',
    complexity: 'moderate',
    keywords: ['deduplicate', 'duplicate', 'merge', 'unique', 'distinct', 'duplicates', 'remove', 'clean', 'dedup'],
    exampleQueries: ['remove duplicates from contacts', 'find duplicate orders', 'deduplicate by email', 'clean up repeated entries'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type to deduplicate', type: 'typeName', required: true },
      { name: 'matchFields', displayName: 'Match Fields', description: 'Fields to compare for duplicates', type: 'json', required: true, inferenceHint: 'Suggest natural key fields like email, name, id' },
      { name: 'strategy', displayName: 'Strategy', description: 'How to handle duplicates', type: 'enum', required: false, default: 'keep_newest', options: [
        { value: 'keep_newest', label: 'Keep Newest', description: 'Keep the most recently updated record' },
        { value: 'keep_oldest', label: 'Keep Oldest', description: 'Keep the oldest record' },
        { value: 'merge', label: 'Merge', description: 'Combine non-null fields from all duplicates' },
      ]},
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: true,
    outputDescription: 'Preview of found duplicates, groups, merge plan. Executes on confirmation.',
    icon: '🧹',
    tags: ['mutation', 'data-quality'],
  },

  {
    id: 'workspace.transformer.normalize_field',
    displayName: 'Normalize Field',
    description: 'Standardize formats — dates, phone numbers, currencies, casing, trimming',
    category: 'transformer',
    subcategory: 'mutation',
    effect: 'write',
    scope: 'field',
    complexity: 'light',
    keywords: ['normalize', 'standardize', 'format', 'clean', 'trim', 'case', 'uppercase', 'lowercase', 'date', 'phone', 'currency'],
    exampleQueries: ['normalize phone numbers', 'standardize date formats', 'trim all email fields', 'fix casing on names'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type', type: 'typeName', required: true },
      { name: 'fieldName', displayName: 'Field', description: 'The field to normalize', type: 'fieldName', required: true },
      { name: 'format', displayName: 'Format', description: 'Target format', type: 'enum', required: true, options: [
        { value: 'trim', label: 'Trim whitespace' },
        { value: 'lowercase', label: 'Lowercase' },
        { value: 'uppercase', label: 'Uppercase' },
        { value: 'titlecase', label: 'Title Case' },
        { value: 'iso_date', label: 'ISO 8601 Date' },
        { value: 'e164_phone', label: 'E.164 Phone' },
        { value: 'decimal_2', label: 'Decimal (2 places)' },
      ]},
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: true,
    outputDescription: 'Before/after samples, count of records that would change',
    icon: '✨',
    tags: ['mutation', 'normalization'],
  },

  {
    id: 'workspace.transformer.fill_missing',
    displayName: 'Fill Missing Values',
    description: 'Fill null or empty values using statistical methods or inference',
    category: 'transformer',
    subcategory: 'mutation',
    effect: 'write',
    scope: 'field',
    complexity: 'light',
    keywords: ['fill', 'missing', 'null', 'empty', 'impute', 'infer', 'default', 'backfill'],
    exampleQueries: ['fill missing prices with average', 'impute null values', 'set default for empty status'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type', type: 'typeName', required: true },
      { name: 'fieldName', displayName: 'Field', description: 'The field with missing values', type: 'fieldName', required: true },
      { name: 'strategy', displayName: 'Strategy', description: 'How to fill missing values', type: 'enum', required: true, options: [
        { value: 'mean', label: 'Mean (numeric)' },
        { value: 'median', label: 'Median (numeric)' },
        { value: 'mode', label: 'Mode (most frequent)' },
        { value: 'constant', label: 'Constant value' },
        { value: 'forward_fill', label: 'Forward fill (time series)' },
      ]},
      { name: 'constantValue', displayName: 'Constant Value', description: 'Value to use when strategy is "constant"', type: 'string', required: false },
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: true,
    outputDescription: 'Count of nulls found, fill preview with before/after samples',
    icon: '🩹',
    tags: ['mutation', 'data-quality'],
  },

  {
    id: 'workspace.transformer.merge_types',
    displayName: 'Merge Types',
    description: 'Join two data types by a common field into a combined view',
    category: 'transformer',
    subcategory: 'mutation',
    effect: 'create',
    scope: 'relationship',
    complexity: 'moderate',
    keywords: ['merge', 'join', 'combine', 'cross', 'link', 'enrich', 'lookup', 'foreign key'],
    exampleQueries: ['join orders with customers', 'merge users with their purchases', 'combine products and inventory'],
    params: [
      { name: 'typeA', displayName: 'Type A', description: 'First data type', type: 'typeName', required: true },
      { name: 'typeB', displayName: 'Type B', description: 'Second data type', type: 'typeName', required: true },
      { name: 'joinField', displayName: 'Join Field', description: 'Common field to join on', type: 'fieldName', required: true, inferenceHint: 'Look for matching field names or foreign key patterns' },
      { name: 'joinType', displayName: 'Join Type', description: 'How to join', type: 'enum', required: false, default: 'inner', options: [
        { value: 'inner', label: 'Inner (only matches)' },
        { value: 'left', label: 'Left (all from Type A)' },
        { value: 'full', label: 'Full (all from both)' },
      ]},
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: true,
    outputDescription: 'Merged schema preview, match count, unmatched count',
    icon: '🔗',
    tags: ['mutation', 'enrichment'],
  },

  {
    id: 'workspace.transformer.derive_field',
    displayName: 'Derive Field',
    description: 'Create a computed field from an expression over existing fields',
    category: 'transformer',
    subcategory: 'enrichment',
    effect: 'write',
    scope: 'type',
    complexity: 'light',
    keywords: ['derive', 'compute', 'calculate', 'formula', 'expression', 'new field', 'add column', 'transform'],
    exampleQueries: ['create a total_price field from price * quantity', 'add a full_name field', 'compute age from birthdate'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type', type: 'typeName', required: true },
      { name: 'newFieldName', displayName: 'New Field Name', description: 'Name for the derived field', type: 'string', required: true },
      { name: 'expression', displayName: 'Expression', description: 'Formula: "price * quantity", "firstName + \\" \\" + lastName"', type: 'expression', required: true, inferenceHint: 'Build from user description using available field names' },
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: true,
    outputDescription: 'Sample computed values, validation result, affected record count',
    icon: '🧮',
    tags: ['enrichment', 'transformation'],
  },

  {
    id: 'workspace.transformer.split_type',
    displayName: 'Split Type',
    description: 'Split a data type into segments based on a field value',
    category: 'transformer',
    subcategory: 'mutation',
    effect: 'create',
    scope: 'type',
    complexity: 'moderate',
    keywords: ['split', 'partition', 'segment', 'divide', 'bucket', 'group', 'separate'],
    exampleQueries: ['split orders by status', 'partition users by region', 'separate premium from free'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type to split', type: 'typeName', required: true },
      { name: 'splitField', displayName: 'Split Field', description: 'Field to split by', type: 'fieldName', required: true },
      { name: 'buckets', displayName: 'Buckets', description: 'Specific values to split into (empty = auto)', type: 'json', required: false, default: [] },
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: true,
    outputDescription: 'Segment names, record counts per segment, schema',
    icon: '✂️',
    tags: ['mutation', 'segmentation'],
  },

  // ════════════════════════════════════════════════════════════════════
  // REASONERS → INSIGHT (AI-powered understanding)
  // ════════════════════════════════════════════════════════════════════

  {
    id: 'workspace.reasoner.explain_pattern',
    displayName: 'Explain Pattern',
    description: 'Use AI to explain WHY a pattern or anomaly exists in the data — root cause analysis',
    category: 'reasoner',
    subcategory: 'insight',
    effect: 'read',
    scope: 'canvas',
    complexity: 'moderate',
    keywords: ['explain', 'why', 'reason', 'cause', 'root cause', 'understand', 'pattern', 'anomaly', 'because', 'happening'],
    exampleQueries: ['why are there so many nulls in device_id', 'explain the spike in errors', 'what is causing the churn pattern', 'why did revenue drop in March'],
    params: [
      { name: 'patternDescription', displayName: 'Pattern', description: 'What Ciro should explain (auto-filled from detected patterns)', type: 'string', required: true, autoResolvable: true },
      { name: 'relevantTypes', displayName: 'Relevant Types', description: 'Types to examine for evidence', type: 'json', required: false, autoResolvable: true, inferenceHint: 'Auto-detect from pattern context' },
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 2000,
    requiresConfirmation: false,
    outputDescription: 'Natural language explanation with evidence chains, confidence score, and suggested fixes',
    icon: '🧠',
    tags: ['insight', 'ai'],
  },

  {
    id: 'workspace.reasoner.predict_trend',
    displayName: 'Predict Trend',
    description: 'AI-powered trend prediction — where is this data going?',
    category: 'reasoner',
    subcategory: 'insight',
    effect: 'read',
    scope: 'type',
    complexity: 'heavy',
    keywords: ['predict', 'forecast', 'future', 'trend', 'projection', 'estimate', 'will', 'going', 'next', 'expect'],
    exampleQueries: ['where is revenue heading', 'predict churn next quarter', 'forecast order volume', 'what will happen next month'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type', type: 'typeName', required: true },
      { name: 'field', displayName: 'Field', description: 'The metric to predict', type: 'fieldName', required: true },
      { name: 'horizon', displayName: 'Horizon', description: 'How far to predict', type: 'enum', required: false, default: 'month', options: [
        { value: 'week', label: '1 week' },
        { value: 'month', label: '1 month' },
        { value: 'quarter', label: '1 quarter' },
      ]},
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 3000,
    requiresConfirmation: false,
    outputDescription: 'Predicted values, confidence intervals, driving factors, risk assessment',
    icon: '🔮',
    tags: ['insight', 'prediction', 'ai'],
  },

  {
    id: 'workspace.reasoner.classify_records',
    displayName: 'Classify Records',
    description: 'Use AI to automatically categorize or label records based on their content',
    category: 'reasoner',
    subcategory: 'classification',
    effect: 'write',
    scope: 'type',
    complexity: 'heavy',
    keywords: ['classify', 'categorize', 'label', 'tag', 'sentiment', 'sort', 'bucket', 'auto-tag', 'ai classify'],
    exampleQueries: ['classify support tickets by urgency', 'tag products by category', 'detect sentiment in reviews', 'auto-label feedback'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type', type: 'typeName', required: true },
      { name: 'sourceField', displayName: 'Source Field', description: 'Field containing the text/data to classify', type: 'fieldName', required: true },
      { name: 'categories', displayName: 'Categories', description: 'Target categories (empty = auto-discover)', type: 'json', required: false, default: [], inferenceHint: 'If empty, Ciro discovers categories from data' },
      { name: 'outputField', displayName: 'Output Field', description: 'Name for the classification field', type: 'string', required: false, default: 'ai_category' },
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 5000,
    requiresConfirmation: true,
    outputDescription: 'Classification results with distribution, confidence per record, sample outputs',
    icon: '🏷️',
    tags: ['classification', 'ai', 'enrichment'],
  },

  {
    id: 'workspace.reasoner.suggest_schema',
    displayName: 'Suggest Schema',
    description: 'AI analyzes current schema and suggests improvements — missing fields, types, indexes, relationships',
    category: 'reasoner',
    subcategory: 'suggestion',
    effect: 'read',
    scope: 'canvas',
    complexity: 'moderate',
    keywords: ['schema', 'suggest', 'improve', 'structure', 'redesign', 'optimize', 'missing fields', 'best practice'],
    exampleQueries: ['how should my data be structured', 'suggest schema improvements', 'what fields am I missing', 'optimize my data model'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'Specific type to analyze (empty = entire canvas)', type: 'typeName', required: false },
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 2500,
    requiresConfirmation: false,
    outputDescription: 'Current schema, suggested schema, specific changes with reasoning',
    icon: '📐',
    tags: ['suggestion', 'schema', 'ai'],
  },

  {
    id: 'workspace.reasoner.find_hidden_segments',
    displayName: 'Find Hidden Segments',
    description: 'AI discovers non-obvious segments, clusters, or cohorts in the data',
    category: 'reasoner',
    subcategory: 'insight',
    effect: 'read',
    scope: 'type',
    complexity: 'heavy',
    keywords: ['segment', 'cluster', 'hidden', 'discover', 'cohort', 'group', 'pattern', 'find', 'unsupervised'],
    exampleQueries: ['find hidden customer segments', 'discover cohorts in my users', 'what groups exist in my data', 'cluster products'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'The data type', type: 'typeName', required: true },
      { name: 'maxSegments', displayName: 'Max Segments', description: 'Maximum segments to discover', type: 'number', required: false, default: 5 },
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 4000,
    requiresConfirmation: false,
    outputDescription: 'Discovered segments with defining criteria, size, distinguishing features, and significance',
    icon: '🔬',
    tags: ['insight', 'segmentation', 'ai'],
  },

  {
    id: 'workspace.reasoner.anomaly_explain',
    displayName: 'Explain Anomaly',
    description: 'Deep-dive into a specific anomaly — what it is, why it happened, what to do',
    category: 'reasoner',
    subcategory: 'insight',
    effect: 'read',
    scope: 'canvas',
    complexity: 'moderate',
    keywords: ['anomaly', 'explain', 'outlier', 'unusual', 'unexpected', 'strange', 'weird', 'investigate', 'deep dive'],
    exampleQueries: ['explain the anomaly in orders', 'investigate the outlier spike', 'why is this record unusual', 'deep dive into the error spike'],
    params: [
      { name: 'anomalyDescription', displayName: 'Anomaly', description: 'What to investigate', type: 'string', required: true, autoResolvable: true },
      { name: 'context', displayName: 'Context', description: 'Additional context', type: 'string', required: false },
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 2000,
    requiresConfirmation: false,
    outputDescription: 'Root cause analysis, evidence, impact assessment, suggested resolution',
    icon: '🔎',
    tags: ['insight', 'anomaly', 'ai'],
  },

  // ════════════════════════════════════════════════════════════════════
  // GENERATORS → Creates tangible artifacts
  // ════════════════════════════════════════════════════════════════════

  {
    id: 'workspace.generator.generate_report',
    displayName: 'Generate Report',
    description: 'AI generates a comprehensive data report in Markdown — executive summaries, charts, recommendations',
    category: 'generator',
    subcategory: 'document',
    effect: 'create',
    scope: 'canvas',
    complexity: 'heavy',
    keywords: ['report', 'generate', 'document', 'pdf', 'markdown', 'summary', 'executive', 'export', 'brief', 'overview'],
    exampleQueries: ['generate a report', 'create an executive summary', 'write a data overview', 'produce a brief for my manager'],
    params: [
      { name: 'scope', displayName: 'Scope', description: 'What to report on', type: 'enum', required: false, default: 'canvas', options: [
        { value: 'canvas', label: 'Full Canvas', description: 'Overview of everything' },
        { value: 'type', label: 'Single Type', description: 'Deep-dive on one type' },
        { value: 'anomalies', label: 'Anomalies Only', description: 'Focus on issues' },
        { value: 'health', label: 'Health Report', description: 'Data quality focus' },
      ]},
      { name: 'typeName', displayName: 'Type', description: 'If scope is "type"', type: 'typeName', required: false },
      { name: 'audience', displayName: 'Audience', description: 'Who is this for', type: 'enum', required: false, default: 'technical', options: [
        { value: 'executive', label: 'Executive', description: 'High-level, business language' },
        { value: 'technical', label: 'Technical', description: 'Detailed, includes schema' },
        { value: 'stakeholder', label: 'Stakeholder', description: 'Balanced depth' },
      ]},
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 6000,
    requiresConfirmation: false,
    outputDescription: 'Structured Markdown report with sections, key metrics, charts, and actionable recommendations',
    icon: '📝',
    tags: ['document', 'ai', 'export'],
  },

  {
    id: 'workspace.generator.write_summary',
    displayName: 'Write Summary',
    description: 'Generate a concise executive summary of a data type or the entire canvas',
    category: 'generator',
    subcategory: 'document',
    effect: 'create',
    scope: 'type',
    complexity: 'moderate',
    keywords: ['summary', 'write', 'brief', 'overview', 'tldr', 'digest', 'concise'],
    exampleQueries: ['summarize my orders data', 'give me a TLDR of this canvas', 'write a brief overview'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'Specific type (empty = canvas)', type: 'typeName', required: false },
      { name: 'audience', displayName: 'Audience', description: 'Who is this for', type: 'enum', required: false, default: 'technical', options: [
        { value: 'executive', label: 'Executive' },
        { value: 'technical', label: 'Technical' },
      ]},
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 2000,
    requiresConfirmation: false,
    outputDescription: 'Concise text summary with key metrics, concerns, and opportunities',
    icon: '📋',
    tags: ['document', 'ai'],
  },

  {
    id: 'workspace.generator.create_monitor_rule',
    displayName: 'Create Monitor Rule',
    description: 'Set up a continuous monitoring rule — get alerts when conditions are met',
    category: 'generator',
    subcategory: 'rule',
    effect: 'create',
    scope: 'type',
    complexity: 'moderate',
    keywords: ['monitor', 'alert', 'watch', 'notify', 'rule', 'threshold', 'trigger', 'warn', 'continuous'],
    exampleQueries: ['alert me when orders drop below 10 per day', 'monitor null rate in emails', 'watch for anomalies in revenue', 'set up an alert'],
    params: [
      { name: 'typeName', displayName: 'Type', description: 'What to monitor', type: 'typeName', required: true },
      { name: 'condition', displayName: 'Condition', description: 'When to trigger', type: 'string', required: true, inferenceHint: 'Build from natural language like "when null rate > 20%"' },
      { name: 'threshold', displayName: 'Threshold', description: 'Numeric threshold value', type: 'number', required: false },
      { name: 'channel', displayName: 'Channel', description: 'How to notify', type: 'enum', required: false, default: 'in_app', options: [
        { value: 'in_app', label: 'In-app notification' },
        { value: 'slack', label: 'Slack' },
        { value: 'email', label: 'Email' },
      ]},
    ],
    requiresCanvas: true,
    requiresAI: false,
    requiresConfirmation: true,
    outputDescription: 'Rule definition with estimated trigger frequency and monitoring schedule',
    icon: '🔔',
    tags: ['rule', 'monitoring'],
  },

  {
    id: 'workspace.generator.draft_communication',
    displayName: 'Draft Communication',
    description: 'AI drafts an email, Slack message, or notification based on data insights',
    category: 'generator',
    subcategory: 'communication',
    effect: 'create',
    scope: 'canvas',
    complexity: 'moderate',
    keywords: ['draft', 'email', 'message', 'communication', 'notify', 'write', 'slack', 'send', 'share'],
    exampleQueries: ['draft an email about the data quality issues', 'write a slack message about the anomaly', 'compose a status update for the team'],
    params: [
      { name: 'topic', displayName: 'Topic', description: 'What to communicate about', type: 'string', required: true, autoResolvable: true },
      { name: 'channel', displayName: 'Channel', description: 'Communication format', type: 'enum', required: false, default: 'email', options: [
        { value: 'email', label: 'Email' },
        { value: 'slack', label: 'Slack message' },
        { value: 'brief', label: 'Brief (internal doc)' },
      ]},
      { name: 'recipientContext', displayName: 'Recipient', description: 'Who is the audience', type: 'string', required: false, default: 'team', inferenceHint: 'manager, team, client, executive' },
      { name: 'tone', displayName: 'Tone', description: 'Communication style', type: 'enum', required: false, default: 'professional', options: [
        { value: 'professional', label: 'Professional' },
        { value: 'casual', label: 'Casual' },
        { value: 'urgent', label: 'Urgent' },
      ]},
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 1500,
    requiresConfirmation: true,
    outputDescription: 'Drafted message with subject, body, key data points embedded',
    icon: '✉️',
    tags: ['communication', 'ai'],
  },

  // ════════════════════════════════════════════════════════════════════
  // META → Ciro reasons about itself, its purpose, its next move
  // ════════════════════════════════════════════════════════════════════

  {
    id: 'workspace.meta.evaluate_data_quality',
    displayName: 'Evaluate Data Quality',
    description: 'Comprehensive data quality score across all dimensions — completeness, consistency, accuracy, freshness',
    category: 'meta',
    subcategory: 'self_assess',
    effect: 'read',
    scope: 'canvas',
    complexity: 'moderate',
    keywords: ['quality', 'score', 'health', 'assessment', 'evaluation', 'grade', 'rating', 'overall'],
    exampleQueries: ['what is my data quality score', 'assess data health', 'rate my data', 'overall quality evaluation'],
    params: [
      { name: 'scope', displayName: 'Scope', description: 'What to evaluate', type: 'enum', required: false, default: 'canvas', options: [
        { value: 'canvas', label: 'Entire Canvas' },
        { value: 'type', label: 'Single Type' },
      ]},
      { name: 'typeName', displayName: 'Type', description: 'If scope is "type"', type: 'typeName', required: false },
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 2000,
    requiresConfirmation: false,
    outputDescription: 'Quality score (0-100), per-dimension scores, worst offenders, improvement roadmap',
    icon: '📊',
    tags: ['meta', 'quality'],
  },

  {
    id: 'workspace.meta.propose_next_action',
    displayName: 'Propose Next Action',
    description: 'Ciro examines intent, data state, and active workflows to propose what to do next',
    category: 'meta',
    subcategory: 'planning',
    effect: 'read',
    scope: 'canvas',
    complexity: 'heavy',
    keywords: ['next', 'suggest', 'propose', 'what should', 'recommend', 'what now', 'help', 'advise', 'priorities'],
    exampleQueries: ['what should I do next', 'suggest priorities', 'what are you thinking Ciro', 'what would you recommend'],
    params: [
      { name: 'focus', displayName: 'Focus Area', description: 'Optional focus', type: 'enum', required: false, options: [
        { value: 'quality', label: 'Data Quality' },
        { value: 'automation', label: 'Automation' },
        { value: 'insights', label: 'Insights' },
        { value: 'monitoring', label: 'Monitoring' },
      ]},
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 3000,
    requiresConfirmation: false,
    outputDescription: 'Prioritized list of proposed actions with reasoning, expected impact, and effort',
    icon: '🧭',
    tags: ['meta', 'planning', 'ai'],
  },

  {
    id: 'workspace.meta.gap_analysis',
    displayName: 'Gap Analysis',
    description: 'Identify gaps between user intent and current state — what workflows are missing, what data needs attention',
    category: 'meta',
    subcategory: 'self_assess',
    effect: 'read',
    scope: 'canvas',
    complexity: 'heavy',
    keywords: ['gap', 'missing', 'incomplete', 'coverage', 'blind spot', 'what am I missing', 'oversight'],
    exampleQueries: ['what am I missing', 'find gaps in my setup', 'what should I add', 'coverage analysis'],
    params: [],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 3000,
    requiresConfirmation: false,
    outputDescription: 'List of gaps, each with description, severity, suggested action, estimated effort',
    icon: '🕳️',
    tags: ['meta', 'assessment', 'ai'],
  },

  {
    id: 'workspace.meta.update_intent',
    displayName: 'Update Intent',
    description: 'Refine Ciro\'s understanding of the user\'s purpose, goals, and constraints',
    category: 'meta',
    subcategory: 'intent',
    effect: 'write',
    scope: 'canvas',
    complexity: 'light',
    keywords: ['intent', 'goal', 'purpose', 'objective', 'want', 'need', 'direction', 'focus', 'configure', 'set up'],
    exampleQueries: ['I want to focus on data quality', 'my goal is real-time monitoring', 'change my focus to customer analytics'],
    params: [
      { name: 'statement', displayName: 'Intent Statement', description: 'What the user wants to achieve', type: 'string', required: true, autoResolvable: true, inferenceHint: 'Extract from conversation context' },
    ],
    requiresCanvas: true,
    requiresAI: true,
    estimatedTokens: 500,
    requiresConfirmation: false,
    outputDescription: 'Updated intent document, confidence level, open questions if any',
    icon: '🎯',
    tags: ['meta', 'intent'],
  },
];

// ============================================================================
// SEARCH INDEX
// ============================================================================

let _indexedActions: IndexedAction[] | null = null;
let _registeredExecutors: Map<string, ActionExecutor> = new Map();

/** Build or return the cached action index */
function getActionIndex(): IndexedAction[] {
  if (_indexedActions) return _indexedActions;

  _indexedActions = ACTIONS.map(action => {
    const tokens = new Set<string>();

    // Tokenize ID parts: "workspace.transformer.field_distribution" → "field", "distribution"
    for (const part of action.id.split(/[._]/)) {
      if (part.length > 1 && part !== 'workspace') tokens.add(part.toLowerCase());
    }

    // Tokenize display name
    for (const w of tokenize(action.displayName)) tokens.add(w);

    // Tokenize description
    for (const w of tokenize(action.description)) tokens.add(w);

    // Add explicit keywords
    for (const kw of action.keywords) tokens.add(kw.toLowerCase());

    // Add category + subcategory
    tokens.add(action.category);
    tokens.add(action.subcategory);

    // Short name: "workspace.transformer.field_distribution" → "field_distribution"
    const shortName = action.id.split('.').pop() || action.id;

    return {
      id: action.id,
      displayName: action.displayName,
      description: action.description,
      category: action.category,
      subcategory: action.subcategory,
      effect: action.effect,
      tokens,
      shortName,
      params: action.params.map(p => ({
        name: p.name,
        type: p.type,
        required: p.required,
      })),
      requiresAI: action.requiresAI,
      requiresConfirmation: action.requiresConfirmation,
    };
  });

  return _indexedActions;
}

// ============================================================================
// PUBLIC API
// ============================================================================

export const WorkspaceRegistry = {

  /** Get all action definitions */
  getAllActions(): WorkspaceAction[] {
    return ACTIONS;
  },

  /** Get the full search index */
  getIndex(): IndexedAction[] {
    return getActionIndex();
  },

  /** Get action by exact ID */
  getById(id: string): WorkspaceAction | undefined {
    return ACTIONS.find(a => a.id === id);
  },

  /** Get action by short name: "field_distribution" */
  getByShortName(shortName: string): WorkspaceAction | undefined {
    const normalized = shortName.toLowerCase().trim();
    return ACTIONS.find(a => {
      const sn = a.id.split('.').pop() || '';
      return sn.toLowerCase() === normalized;
    });
  },

  /** Get all actions in a category */
  getByCategory(category: ActionCategory): WorkspaceAction[] {
    return ACTIONS.filter(a => a.category === category);
  },

  /** Search actions by query (same algorithm as capability resolver) */
  search(query: string, limit: number = 5): IndexedAction[] {
    const index = getActionIndex();
    const queryTokens = new Set(tokenize(query));

    // Also add the raw query as a token
    queryTokens.add(query.toLowerCase().trim());

    // Score each action
    const scored: Array<{ action: IndexedAction; score: number }> = [];

    for (const action of index) {
      let score = 0;

      // Token overlap
      let overlap = 0;
      for (const qt of queryTokens) {
        if (action.tokens.has(qt)) overlap++;
        // Substring match in tokens
        for (const at of action.tokens) {
          if (at.includes(qt) || qt.includes(at)) {
            overlap += 0.5;
            break;
          }
        }
      }
      if (overlap === 0) continue;
      score += overlap * 3;

      // Display name similarity
      const dnLower = action.displayName.toLowerCase();
      const qLower = query.toLowerCase();
      if (dnLower.includes(qLower)) score += 5;
      if (dnLower === qLower) score += 10;

      // Short name match
      if (action.shortName === qLower) score += 8;
      if (action.shortName.includes(qLower)) score += 3;

      scored.push({ action, score });
    }

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(s => s.action);
  },

  /** Count total actions */
  count(): number {
    return ACTIONS.length;
  },

  /** Summary stats */
  stats(): { total: number; transformers: number; reasoners: number; generators: number; meta: number } {
    return {
      total: ACTIONS.length,
      transformers: ACTIONS.filter(a => a.category === 'transformer').length,
      reasoners: ACTIONS.filter(a => a.category === 'reasoner').length,
      generators: ACTIONS.filter(a => a.category === 'generator').length,
      meta: ACTIONS.filter(a => a.category === 'meta').length,
    };
  },

  /** Register an executor function for an action */
  registerExecutor(actionId: string, executor: ActionExecutor): void {
    _registeredExecutors.set(actionId, executor);
  },

  /** Get the executor for an action */
  getExecutor(actionId: string): ActionExecutor | undefined {
    return _registeredExecutors.get(actionId);
  },

  /** Check if an action has a registered executor */
  hasExecutor(actionId: string): boolean {
    return _registeredExecutors.has(actionId);
  },

  /** Build compact schema for LLM prompt — parallel to capability-resolver's buildCompactToolSchema */
  buildCompactSchema(actionIds?: string[]): Record<string, any> {
    const actions = actionIds
      ? ACTIONS.filter(a => actionIds.includes(a.id))
      : ACTIONS;

    const schema: Record<string, any> = {};
    for (const action of actions) {
      const shortName = action.id.split('.').pop() || action.id;
      schema[shortName] = {
        id: action.id,
        display: action.displayName,
        category: action.category,
        effect: action.effect,
        description: action.description,
        params: action.params.filter(p => p.required).map(p => ({
          name: p.name,
          type: p.type,
        })),
        ai: action.requiresAI,
        confirm: action.requiresConfirmation,
      };
    }
    return schema;
  },

  /** Build the service terms for tool mention detection */
  getServiceTerms(): Set<string> {
    const terms = new Set<string>();
    for (const action of getActionIndex()) {
      terms.add(action.shortName);
      for (const token of action.tokens) {
        if (token.length >= 3 && token.length <= 25) {
          terms.add(token);
        }
      }
    }
    return terms;
  },

  /** Invalidate cache (for hot-reload during development) */
  invalidateCache(): void {
    _indexedActions = null;
  },
};