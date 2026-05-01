// ═══════════════════════════════════════════════════════════════════
// lib/services/microsoftSql/index.ts — Fase 16.1
//
// Barrel re-export del schema layer Microsoft SQL Server. Consumers
// (locator API routes, backend handshake adapter) importan desde aquí.
// ═══════════════════════════════════════════════════════════════════

export {
  bracketEscape,
  buildConnectionConfig,
  getTableSchema,
  isValidSqlIdentifier,
  listDatabases,
  listSchemas,
  listTables,
  mssqlTypeToNativeKey,
} from './schema';

export type {
  MssqlColumnInfo,
  MssqlDatabaseInfo,
  MssqlNativeType,
  MssqlSchemaInfo,
  MssqlTableInfo,
  MssqlTableSchema,
  ListTablesOptions,
} from './schema';
