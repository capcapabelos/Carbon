// ═══════════════════════════════════════════════════════════════════
// lib/services/mysql/index.ts — Fase 17.1
//
// Barrel re-export del schema layer MySQL. Consumers (locator API
// routes, backend handshake adapter) importan desde aquí.
// ═══════════════════════════════════════════════════════════════════

export {
  backtickEscape,
  buildConnectionConfig,
  getTableSchema,
  isValidMysqlIdentifier,
  listDatabases,
  listTables,
  mysqlTypeToNativeKey,
} from './schema';

export type {
  MysqlColumnInfo,
  MysqlDatabaseInfo,
  MysqlNativeType,
  MysqlTableInfo,
  MysqlTableSchema,
  ListTablesOptions,
} from './schema';
