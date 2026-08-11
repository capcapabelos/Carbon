// app/(app)/[slug]/dataprep/mockSchema.ts
// Representative "current input" column list, shared by every operator
// stage that needs a column picker (AutoColumnsStage, DataCleansingStage,
// and future ones) — the SAME columns everywhere, so switching between
// operators on a pipeline reads as looking at one coherent upstream
// schema instead of a different fake dataset per operator. No real input
// is wired up yet — see each stage's own header comment for why.

export type ColumnType = 'string' | 'integer' | 'double' | 'boolean' | 'unknown';

export interface MockColumn {
  name: string;
  type: ColumnType;
}

export const MOCK_COLUMNS: MockColumn[] = [
  { name: 'customer_id', type: 'string' },
  { name: 'email', type: 'string' },
  { name: 'signup_date', type: 'string' },
  { name: 'last_login', type: 'string' },
  { name: 'age', type: 'integer' },
  { name: 'orders_count', type: 'integer' },
  { name: 'lifetime_value', type: 'double' },
  { name: 'is_active', type: 'boolean' },
  { name: 'raw_metadata', type: 'unknown' },
  { name: 'preferences', type: 'unknown' },
];

export const TYPE_LABEL: Record<ColumnType, string> = {
  string: 'String',
  integer: 'Integer',
  double: 'Double',
  boolean: 'Boolean',
  unknown: 'Unknown',
};

export const TYPE_TAG: Record<ColumnType, 'blue' | 'purple' | 'teal' | 'green' | 'gray'> = {
  string: 'blue',
  integer: 'purple',
  double: 'teal',
  boolean: 'green',
  unknown: 'gray',
};
