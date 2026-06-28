// lib/workers/cdc/types.ts
// Shared CDC engine types. Lives apart from activate.ts so the dispatcher and
// the per-mechanism activation modules (postgres / sqlserver) can share the row
// shape without an import cycle.

import type { CdcSchemaCol } from './schema';

/** The full cdc_syncs row the engine reads to activate / stream a sync.
 *  A superset of sink.CdcSyncRow (so it's accepted by ensureCdcOutputDataset). */
export interface CdcSyncConfig {
  id: string;
  workspace_id: string;
  created_by: string | null;
  service: string | null;
  credential_id: string | null;
  table_schema: string | null;
  table_name: string;
  sync_resource_id: string | null;
  schema_columns: CdcSchemaCol[];
  primary_keys: string[];
  slot_name: string | null;
  publication_name: string | null;
  confirmed_lsn: string | null;
  output_dataset_name: string | null;
  output_dataset_id: string | null;
  output_dataset_file_id: string | null;
  output_project_id: string | null;
  output_folder_id: string | null;
  snapshot_completed: boolean;
  config: Record<string, any>;
}
