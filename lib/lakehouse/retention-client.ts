// lib/lakehouse/retention-client.ts
//
// R·3 — cliente de la retención de snapshots del lakehouse.
//
// Conservar el linaje (el `replace` que no destruye historia) tiene una factura
// MEDIDA: +2 snapshots por operación. Esto es lo que le pone techo.
//
// La política NO vive aquí: vive DECLARADA en las propiedades estándar de cada
// tabla Iceberg (`history.expire.max-snapshot-age-ms` /
// `history.expire.min-snapshots-to-keep`), que es lo que hace que cualquier otro
// motor que recolecte honre la misma regla sin que nadie se la cuente. Este
// cliente solo dispara al ejecutor.
//
// ⚠️ Expirar NO recupera almacenamiento: en pyiceberg 0.11.1 es metadata-only.
// Acota la ventana recuperable y el tamaño de `metadata.json`; los ficheros que
// ya no referencia nadie siguen en R2 hasta que algo los recoja. Ver
// docs/architecture/junction-replace-lineage.md §7.

import { runnerConfig } from './runner-fetch';
import { resolveDatasetNamespace } from './dataset-namespace';

/** Lo que la política decidió para UNA tabla. */
export interface TableRetentionReport {
  identifier: string;
  dryRun: boolean;
  policy: {
    maxSnapshotAgeMs: number;
    minSnapshotsToKeep: number;
    /** `table` = la tabla lo declara · `default` = nació antes de la política ·
     *  `override` = barrido puntual con la política que pidió el operador. */
    source: 'table' | 'default' | 'override';
  };
  snapshotsBefore: number;
  snapshotsAfter: number;
  expired: number[];
  expiredCount: number;
  /** Salvados por el mínimo, y salvados por llevar tag / ser cabeza de rama. */
  keptRecent: number;
  keptPinnedByRef: number;
}

export interface RetentionSweep {
  namespace: string;
  dryRun: boolean;
  tablesScanned: number;
  expiredTotal: number;
  /** Solo las tablas donde hubo algo que expirar. */
  tables: TableRetentionReport[];
  errors: Array<{ identifier: string; error: string }>;
}

export interface ExpireOptions {
  /** Una sola tabla. Sin esto se barre TODO el namespace (el modo del job). */
  datasetId?: string;
  namespace?: string;
  /** Por defecto **true**: barrer historia no debe dispararse por omisión. */
  dryRun?: boolean;
  limit?: number;
  /** Barrido puntual con la política que pide el operador, en vez de la que
   *  declara la tabla. El reporte lo marca como `override` para que no se
   *  confunda con la política vigente. */
  maxAgeMs?: number;
  minToKeep?: number;
  signal?: AbortSignal;
}

function tableReport(r: any): TableRetentionReport {
  return {
    identifier: String(r.identifier ?? ''),
    dryRun: Boolean(r.dry_run),
    policy: {
      maxSnapshotAgeMs: r.policy?.max_snapshot_age_ms ?? 0,
      minSnapshotsToKeep: r.policy?.min_snapshots_to_keep ?? 0,
      source:
        r.policy?.source === 'table' || r.policy?.source === 'override'
          ? r.policy.source
          : 'default',
    },
    snapshotsBefore: r.snapshots_before ?? 0,
    snapshotsAfter: r.snapshots_after ?? 0,
    expired: Array.isArray(r.expired) ? r.expired : [],
    expiredCount: r.expired_count ?? 0,
    keptRecent: r.kept_recent ?? 0,
    keptPinnedByRef: r.kept_pinned_by_ref ?? 0,
  };
}

/** Aplica (o planifica, con `dryRun`) la retención declarada en las tablas. */
export async function expireSnapshots(opts: ExpireOptions = {}): Promise<RetentionSweep> {
  const { url, token } = runnerConfig();
  // Para UNA tabla, el namespace se RESUELVE por dataset: es por dataset
  // (`datasets.iceberg_namespace`), no el default global. Barrer el namespace
  // equivocado no da error — da "0 tablas", que se lee como «nada que expirar»
  // en vez de como «miré donde no era». Ver dataset-namespace.ts.
  // Sin dataset y sin namespace explícito se manda `null`: el runner barre TODOS
  // los namespaces del catálogo. El warehouse usa varios (`main.default`,
  // `main.test`, …) y cubrir solo el default los dejaría fuera en silencio.
  const namespace = opts.namespace
    ?? (opts.datasetId ? await resolveDatasetNamespace(opts.datasetId) : null);
  const dryRun = opts.dryRun ?? true;

  const res = await fetch(`${url}/lakehouse/expire-snapshots`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      dataset_id: opts.datasetId ?? null,
      namespace,
      dry_run: dryRun,
      limit: opts.limit ?? null,
      max_age_ms: opts.maxAgeMs ?? null,
      min_to_keep: opts.minToKeep ?? null,
    }),
    signal: opts.signal,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    // Fail-LOUD: un barrido que no se pudo hacer NO es "no había nada que expirar".
    throw new Error(`ml-runner /lakehouse/expire-snapshots ${res.status}: ${body.slice(0, 300)}`);
  }

  const b = (await res.json()) as Record<string, any>;
  const tables = Array.isArray(b.tables) ? b.tables.map(tableReport) : [];
  return {
    namespace: String(b.namespace ?? namespace ?? '(todos)'),
    dryRun,
    tablesScanned: b.tables_scanned ?? tables.length,
    expiredTotal: b.expired_total ?? tables.reduce((s, t) => s + t.expiredCount, 0),
    tables,
    errors: Array.isArray(b.errors) ? b.errors : [],
  };
}
