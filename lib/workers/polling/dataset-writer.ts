// lib/workers/polling/dataset-writer.ts
/**
 * Dataset Writer v2.0 — Universal dataset persistence for ALL workers
 *
 * Used by:
 * - BasePollingWorker (DB services: postgresql, mysql, oracle, supabase, etc.)
 * - Standalone workers (Notion, Drive)
 * - Any future worker that needs to write structured data
 *
 * WRITES TO: datasets + dataset_transactions + dataset_rows + project_files
 *
 * INIT MODES:
 *   // From credential metadata (DB services via BasePollingWorker)
 *   const writer = new DatasetWriter(userId, 'cred-uuid', 'postgresql');
 *   await writer.init(credentialMetadata);
 *
 *   // Direct (OAuth services like Notion, Drive)
 *   const writer = new DatasetWriter(userId, null, 'notion');
 *   await writer.initDirect(projectId, folderId);
 *
 *   // Then write:
 *   await writer.writeDataset('emails', schema, rows, 'SNAPSHOT');
 */

import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

interface DatasetMeta {
  id: string;
  fileId: string;
  projectId: string;
}

export interface ColumnSchema {
  name: string;
  type: string;
  nullable?: boolean;
}

export interface WriteResult {
  datasetId: string;
  transactionId: string;
  rowsWritten: number;
  sizeBytes: number;
  isNew: boolean;
}

// ============================================================================
// DATASET WRITER
// ============================================================================

export class DatasetWriter {
  private userId: string;
  private credentialId: string | null;
  private serviceType: string;
  private projectId: string | null = null;
  private folderId: string | null = null;
  private datasetCache: Map<string, DatasetMeta> = new Map();

  constructor(userId: string, credentialId: string | null, serviceType: string) {
    this.userId = userId;
    this.credentialId = credentialId;
    this.serviceType = serviceType;
  }

  /** Init from metadata object (reads output_folder key) */
  async init(metadata: Record<string, any> | null): Promise<void> {
    const of = metadata?.output_folder;
    if (of) {
      this.projectId = of.projectId || of.project_id || null;
      this.folderId = of.folderId || of.folder_id || null;
    }
    if (!this.projectId) {
      workerLogger.warn({ userId: this.userId, service: this.serviceType },
        `⚠️ [DatasetWriter] No output_folder — datasets won't be created`);
    }
  }

  /** Init with explicit projectId/folderId */
  async initDirect(projectId: string, folderId: string | null): Promise<void> {
    this.projectId = projectId;
    this.folderId = folderId;
  }

  get hasOutputFolder(): boolean {
    return !!this.projectId;
  }

  // ============================================================================
  // MAIN: writeDataset
  // ============================================================================

  async writeDataset(
    datasetName: string,
    columns: ColumnSchema[],
    rows: Record<string, any>[],
    txnType: 'SNAPSHOT' | 'APPEND' = 'SNAPSHOT',
    metadata?: Record<string, any>
  ): Promise<WriteResult | null> {
    if (!this.hasOutputFolder) return null;
    if (rows.length === 0) return null;

    try {
      const isNew = !this.datasetCache.has(datasetName);
      const displayName = metadata?.display_name as string | undefined;
      const contentType = (metadata?.content_type as 'table' | 'page' | 'file') || 'table';
      const dataset = await this.findOrCreateDataset(datasetName, columns, displayName, contentType);

      // SNAPSHOT → replace all existing rows
      if (txnType === 'SNAPSHOT') {
        await supabaseAdmin.from('dataset_rows').delete().eq('dataset_id', dataset.id);
      }

      // Open transaction
      const { data: txn, error: txnErr } = await supabaseAdmin
        .from('dataset_transactions')
        .insert({
          dataset_id: dataset.id, type: txnType, status: 'open',
          metadata: {
            service: this.serviceType, credential_id: this.credentialId,
            triggered_at: new Date().toISOString(), ...metadata,
          },
        })
        .select('id').single();

      if (txnErr) throw new Error(`Transaction open failed: ${txnErr.message}`);

      // Insert rows in batches
      const BATCH = 500;
      let totalBytes = 0;

      for (let i = 0; i < rows.length; i += BATCH) {
        const batch = rows.slice(i, i + BATCH).map((row, idx) => ({
          dataset_id: dataset.id,
          transaction_id: txn!.id,
          row_index: i + idx,
          data: row,
        }));

        const { error: insertErr } = await supabaseAdmin.from('dataset_rows').insert(batch);

        if (insertErr) {
          await supabaseAdmin.from('dataset_transactions')
            .update({ status: 'aborted' }).eq('id', txn!.id);
          throw new Error(`Row insert failed at batch ${i}: ${insertErr.message}`);
        }

        totalBytes += batch.reduce((sum, r) => sum + JSON.stringify(r.data).length, 0);
      }

      // Commit
      await supabaseAdmin.from('dataset_transactions').update({
        status: 'committed', row_count: rows.length,
        size_bytes: totalBytes, committed_at: new Date().toISOString(),
      }).eq('id', txn!.id);

      // Update dataset stats
      await supabaseAdmin.from('datasets').update({
        row_count: rows.length, size_bytes: totalBytes,
        column_count: columns.length, schema: columns,
        last_sync_at: new Date().toISOString(),
        status: 'active', sync_error: null,
      }).eq('id', dataset.id);

      workerLogger.info({
        datasetName, datasetId: dataset.id, rows: rows.length,
        bytes: totalBytes, type: txnType, isNew,
      }, `✅ [DatasetWriter] ${txnType}: ${datasetName} (${rows.length} rows)`);

      return {
        datasetId: dataset.id, transactionId: txn!.id,
        rowsWritten: rows.length, sizeBytes: totalBytes, isNew,
      };
    } catch (err: any) {
      workerLogger.error({ datasetName, error: err.message }, `❌ [DatasetWriter] Write failed`);
      const cached = this.datasetCache.get(datasetName);
      if (cached) {
        await supabaseAdmin.from('datasets')
          .update({ status: 'error', sync_error: err.message?.substring(0, 500) })
          .eq('id', cached.id).then(() => {});
      }
      return null;
    }
  }

  // ============================================================================
  // FIND OR CREATE
  // ============================================================================

  private async findOrCreateDataset(
    datasetName: string, columns: ColumnSchema[], displayName?: string,
    contentType: 'table' | 'page' | 'file' = 'table'
  ): Promise<DatasetMeta> {
    const cached = this.datasetCache.get(datasetName);
    if (cached) return cached;

    // Map content_type → project_files.type
    const fileType = contentType === 'table' ? 'dataset' : contentType; // 'page' | 'file' | 'dataset'

    // DB lookup
    let existing: any = null;
    if (this.credentialId) {
      const { data } = await supabaseAdmin.from('datasets')
        .select('id, file_id, project_id')
        .eq('user_id', this.userId)
        .eq('credential_id', this.credentialId)
        .eq('name', datasetName).single();
      existing = data;
    } else {
      const { data } = await supabaseAdmin.from('datasets')
        .select('id, file_id, project_id')
        .eq('user_id', this.userId)
        .eq('service', this.serviceType)
        .eq('name', datasetName)
        .eq('project_id', this.projectId!).single();
      existing = data;
    }

    if (existing) {
      // Ensure content_type and project_files.type are correct (backfill)
      await supabaseAdmin.from('datasets')
        .update({ content_type: contentType })
        .eq('id', existing.id).then(() => {});
      await supabaseAdmin.from('project_files')
        .update({ type: fileType })
        .eq('id', existing.file_id).then(() => {});

      const meta: DatasetMeta = { id: existing.id, fileId: existing.file_id, projectId: existing.project_id };
      this.datasetCache.set(datasetName, meta);
      return meta;
    }

    // Create project_file + dataset
    const fileDisplayName = displayName || datasetName;
    const { data: file, error: fileErr } = await supabaseAdmin
      .from('project_files')
      .insert({
        project_id: this.projectId!, user_id: this.userId,
        parent_id: this.folderId || null, name: fileDisplayName, type: fileType,
        source_id: this.credentialId || '',
        metadata: { service: this.serviceType, credential_id: this.credentialId, auto_created: true, content_type: contentType, dataset_name: datasetName },
      })
      .select('id').single();

    if (fileErr) throw new Error(`File creation failed: ${fileErr.message}`);

    const { data: dataset, error: dsErr } = await supabaseAdmin
      .from('datasets')
      .insert({
        user_id: this.userId, project_id: this.projectId!, file_id: file!.id,
        credential_id: this.credentialId, service: this.serviceType,
        name: datasetName, display_name: displayName || datasetName,
        schema: columns, column_count: columns.length,
        content_type: contentType,
      })
      .select('id').single();

    if (dsErr) {
      await supabaseAdmin.from('project_files').delete().eq('id', file!.id);
      throw new Error(`Dataset creation failed: ${dsErr.message}`);
    }

    const meta: DatasetMeta = { id: dataset!.id, fileId: file!.id, projectId: this.projectId! };
    this.datasetCache.set(datasetName, meta);

    workerLogger.info({ datasetName, datasetId: meta.id },
      `🆕 [DatasetWriter] Created: ${datasetName}`);

    return meta;
  }

  // ============================================================================
  // CLEANUP HELPERS
  // ============================================================================

  /** Mark dataset as errored */
  async markError(datasetName: string, error: string): Promise<void> {
    const cached = this.datasetCache.get(datasetName);
    if (cached) {
      await supabaseAdmin.from('datasets')
        .update({ status: 'error', sync_error: error.substring(0, 500) })
        .eq('id', cached.id);
    }
  }

  /** Delete all datasets for this service+credential (cleanup handler) */
  async deleteAll(): Promise<number> {
    let query = supabaseAdmin.from('datasets')
      .delete()
      .eq('user_id', this.userId)
      .eq('service', this.serviceType);

    if (this.credentialId) {
      query = query.eq('credential_id', this.credentialId);
    }

    const { data, error } = await query.select('id, file_id');
    if (error || !data) return 0;

    // Also delete project_files entries
    for (const ds of data) {
      await supabaseAdmin.from('project_files').delete().eq('id', ds.file_id).then(() => {});
    }

    this.datasetCache.clear();
    return data.length;
  }
}