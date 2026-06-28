// lib/cdc/source-profiles.ts
// SSOT for the CDC syncs capability per Data Connection source. CDC is modelled
// per relational source: PostgreSQL via logical replication (replication slot +
// publication), SQL Server via Change Data Capture (capture jobs + change
// tables), Oracle via LogMiner (mining redo/archive logs + supplemental
// logging), and MySQL via the binary log (binlog). Two orthogonal facts live here:
//
//   • sourceSupportsCdc  — does the source expose the "CDC syncs" tab/config?
//   • sourceHasCdcEngine — is the streaming engine wired for it?
//
// PostgreSQL/SQL Server/Oracle have a wired engine: PostgreSQL streams via a
// pgoutput replication slot (lib/workers/cdc/cdc-manager.ts), while SQL Server
// (change tables) and Oracle (LogMiner) are polled (lib/workers/cdc/cdc-poller.ts).
// MySQL is UI-first: it exposes the tab/config/notice card but has no engine yet,
// so a saved MySQL sync rests at 'inactive' until one is built. Sources with a
// heavy DBA-side prerequisite (Oracle, MySQL) surface a notice-only card.

export type CdcMechanism = 'postgres' | 'sqlserver' | 'oracle' | 'mysql';

export interface CdcSourceProfile {
  kind: CdcMechanism;
  /** The source's change-capture mechanism, in product copy. */
  mechanism: string;
  docsUrl: string;
  docsLabel: string;
  /**
   * When set, the settings card is notice-only (no configurable fields) — the
   * source's CDC prerequisites are DBA-side. The card renders this sentence
   * followed by a link to `docsUrl`. Used by Oracle (LogMiner / supplemental
   * logging) and MySQL (binlog).
   */
  notice?: string;
}

const POSTGRES_PROFILE: CdcSourceProfile = {
  kind: 'postgres',
  mechanism: 'logical replication',
  docsUrl: 'https://www.postgresql.org/docs/current/logical-replication.html',
  docsLabel: 'PostgreSQL documentation',
};

const SQLSERVER_PROFILE: CdcSourceProfile = {
  kind: 'sqlserver',
  mechanism: 'Change Data Capture',
  docsUrl: 'https://learn.microsoft.com/sql/relational-databases/track-changes/about-change-data-capture-sql-server',
  docsLabel: 'SQL Server documentation',
};

const ORACLE_PROFILE: CdcSourceProfile = {
  kind: 'oracle',
  mechanism: 'LogMiner',
  docsUrl: 'https://docs.oracle.com/en/database/oracle/oracle-database/19/sutil/oracle-logminer-utility.html',
  docsLabel: 'Oracle Database documentation',
  notice: 'Oracle CDC uses Oracle LogMiner and requires supplemental logging to be enabled on the captured tables to log ALL columns for the tables to be captured.',
};

const MYSQL_PROFILE: CdcSourceProfile = {
  kind: 'mysql',
  mechanism: 'binary log (binlog)',
  docsUrl: 'https://dev.mysql.com/doc/refman/8.0/en/binary-log.html',
  docsLabel: 'MySQL documentation',
  notice: 'MySQL CDC reads the binary log (binlog) and requires the server to have binary logging enabled with binlog_format = ROW, plus a user with the REPLICATION SLAVE and REPLICATION CLIENT privileges.',
};

const PROFILES: Record<string, CdcSourceProfile> = {
  postgres: POSTGRES_PROFILE,
  postgresql: POSTGRES_PROFILE,
  sqlserver: SQLSERVER_PROFILE,
  mssql: SQLSERVER_PROFILE,
  oracle: ORACLE_PROFILE,
  mysql: MYSQL_PROFILE,
};

// Services whose CDC engine is actually wired (and therefore auto-activate on
// save): PostgreSQL + MySQL stream (pgoutput / binlog, via cdc-manager), SQL
// Server + Oracle poll (change tables / LogMiner, via cdc-poller).
const ENGINE_SERVICES = new Set(['postgres', 'postgresql', 'sqlserver', 'mssql', 'oracle', 'mysql']);

function norm(serviceId: string | null | undefined): string {
  return (serviceId ?? '').toLowerCase();
}

/** Which sources expose the CDC syncs capability (tab + config + settings card). */
export function sourceSupportsCdc(serviceId: string | null | undefined): boolean {
  return norm(serviceId) in PROFILES;
}

/** Whether the CDC streaming engine is wired for this source (only it auto-activates). */
export function sourceHasCdcEngine(serviceId: string | null | undefined): boolean {
  return ENGINE_SERVICES.has(norm(serviceId));
}

/** Resolve the CDC profile for a source. Defaults to PostgreSQL for unknown ids. */
export function getCdcSourceProfile(serviceId: string | null | undefined): CdcSourceProfile {
  return PROFILES[norm(serviceId)] ?? POSTGRES_PROFILE;
}
