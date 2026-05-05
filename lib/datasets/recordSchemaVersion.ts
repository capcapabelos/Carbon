// lib/datasets/recordSchemaVersion.ts
//
// Phase 2 — schema versioning entry point.
//
// Wraps the `record_dataset_schema_version` RPC so writers (polling
// worker, parse route, ingest route, future SDK / UI editors) stay
// out of the SQL plumbing. The RPC itself is the atomicity boundary:
// it locks the dataset row, compares the submitted columns against
// the current head, and either short-circuits (is_new=false) or
// emits a new version + advances the pointer.
//
// Callers pass:
//   · datasetId   — the dataset to version.
//   · workspaceId — the dataset's tenant. Verified inside the RPC.
//   · columns     — canonical schema array; types must already be in
//                   the BASE_TYPES vocabulary (Phase 1 asserts this
//                   at the writer boundary). Order matters; jsonb
//                   array equality is element-wise.
//   · origin      — provenance: 'sync' | 'parse' | 'ingest' | 'sdk'
//                   | 'edit' | 'backfill'. CHECK-constrained server-
//                   side; passing anything else throws.
//   · createdBy   — clerk user id when known. Polling syncs run
//                   unattended and pass null.
//
// Returns:
//   { versionId, versionNumber, isNew }
//
// Failures: this helper is best-effort by design. Writers call it
// AFTER the dataset's `schema` column has already been persisted, so
// a failed version emit doesn't roll back the schema write — the
// dataset just stays without a fresh version-history entry. We log
// loudly and continue. Phase 3+ may tighten this when consumers
// start pinning to versions.

import supabaseAdmin from '@/lib/db/client';
import { getDatasetSchemaImpact } from './schemaDependencies';

export type SchemaVersionOrigin =
  | 'sync'
  | 'parse'
  | 'ingest'
  | 'sdk'
  | 'edit'
  | 'backfill';

export interface RecordSchemaVersionInput {
  datasetId: string;
  workspaceId: string;
  columns: Array<Record<string, unknown>>;
  origin: SchemaVersionOrigin;
  createdBy?: string | null;
}

export interface RecordSchemaVersionResult {
  versionId: string;
  versionNumber: number;
  isNew: boolean;
}

export async function recordSchemaVersion(
  input: RecordSchemaVersionInput,
): Promise<RecordSchemaVersionResult | null> {
  const { datasetId, workspaceId, columns, origin, createdBy } = input;

  if (!Array.isArray(columns)) {
    // Defensive: matches the RPC's INVALID_INPUT check, but bailing
    // here saves a round-trip.
    return null;
  }

  const { data, error } = await supabaseAdmin.rpc(
    'record_dataset_schema_version',
    {
      p_dataset_id: datasetId,
      p_workspace_id: workspaceId,
      p_columns: columns,
      p_origin: origin,
      p_created_by: createdBy ?? null,
    },
  );

  if (error) {
    // Best-effort: log and return null. The schema itself is already
    // persisted on `datasets.schema`; missing the version row only
    // costs us one history entry, not data integrity.
    console.error(
      '[recordSchemaVersion] RPC failed for',
      datasetId,
      origin,
      ':',
      error.message,
    );
    return null;
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.version_id) return null;

  const result: RecordSchemaVersionResult = {
    versionId: String(row.version_id),
    versionNumber: Number(row.version_number ?? 0),
    isNew: Boolean(row.is_new),
  };

  // Phase 3e: when a NEW version lands, compute impact across every
  // registered consumer and log breaking ones. We don't surface this
  // to the user yet — the Impact panel UI fetches the same data on
  // demand. This server-side log means breaking schema changes show
  // up in production logs the moment they're recorded, regardless
  // of whether anyone has the dashboard open.
  if (result.isNew) {
    void emitSchemaImpactLog(datasetId, origin, result.versionId).catch((err) => {
      console.error('[recordSchemaVersion] impact log failed:', err);
    });
  }

  return result;
}

async function emitSchemaImpactLog(
  datasetId: string,
  origin: SchemaVersionOrigin,
  newVersionId: string,
): Promise<void> {
  const report = await getDatasetSchemaImpact(datasetId, {
    toVersionId: newVersionId,
  });
  const breakingCount = report.summary.breaking;
  const compatibleCount = report.summary.compatible;
  if (breakingCount === 0 && compatibleCount === 0) {
    // No registered consumers / no impact — keep the log quiet.
    return;
  }
  const tag = '[schema-impact]';
  if (breakingCount > 0) {
    console.warn(
      `${tag} BREAKING schema change on dataset ${datasetId} ` +
      `(version ${newVersionId.slice(0, 8)}, origin=${origin}): ` +
      `${breakingCount} consumer(s) affected, ${compatibleCount} compatible.`,
    );
    for (const c of report.consumers) {
      if (c.impact.level !== 'breaking') continue;
      console.warn(
        `  - ${c.dependency.consumerKind}/${c.dependency.consumerId}: ` +
        `dropped=[${c.impact.brokenColumns.join(',')}] ` +
        `changed=[${c.impact.changedColumns.map((ch) => `${ch.name}:${ch.from}→${ch.to}`).join(',')}]`,
      );
    }
  } else {
    console.info(
      `${tag} compatible schema change on dataset ${datasetId} ` +
      `(version ${newVersionId.slice(0, 8)}, origin=${origin}): ` +
      `${compatibleCount} consumer(s) auto-compatible.`,
    );
  }
}
