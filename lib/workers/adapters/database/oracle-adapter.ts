// lib/workers/polling/adapters/oracle-adapter.ts
/**
 * Oracle Database Adapter
 * 
 * Soporta:
 * - Oracle ATP (Autonomous Transaction Processing) con TLS
 * - Oracle ADW (Autonomous Data Warehouse) con TLS
 * - Oracle Database On-Premise
 * - Oracle Cloud con mTLS (wallet)
 * 
 * El driver oracledb v6+ usa "thin mode" por defecto:
 * - No requiere Oracle Client
 * - Soporta TLS nativo
 * - Perfecto para serverless
 */

import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface OracleCredentials {
  connectionString: string;  // TNS descriptor completo
  user: string;
  password: string;
  walletPassword?: string;   // Solo para mTLS
  walletLocation?: string;   // Path al wallet (solo mTLS)
}

export interface TableSchema {
  tableName: string;
  schema: string;
  columns: Array<{
    name: string;
    type: string;
    nullable: boolean;
    isPrimaryKey: boolean;
  }>;
  estimatedRows: number;
  hasTimestampColumn: boolean;
  suggestedTimestampColumn?: string;
}

export interface FetchResult {
  rows: Record<string, any>[];
  lastValue: any;
  hasMore: boolean;
}

// ============================================================================
// ORACLE ADAPTER
// ============================================================================

export class OracleAdapter {
  private connection: any = null;
  private oracledb: any = null;
  private credentials: OracleCredentials | null = null;

  /**
   * Conecta a Oracle Database
   * 
   * Para ATP/ADW con TLS:
   * - connectionString: El TNS descriptor de Oracle Cloud
   * - No requiere wallet si TLS está habilitado
   */
  async connect(credentials: OracleCredentials): Promise<void> {
    this.credentials = credentials;
    
    // Lazy load oracledb
    try {
      this.oracledb = await import('oracledb');
    } catch (e) {
      throw new Error('oracledb package not installed. Run: npm install oracledb');
    }

    // Configuración de conexión
    const connectConfig: any = {
      user: credentials.user,
      password: credentials.password,
      connectionString: credentials.connectionString,
    };

    // Si hay wallet (mTLS), configurar
    if (credentials.walletLocation) {
      connectConfig.walletLocation = credentials.walletLocation;
      if (credentials.walletPassword) {
        connectConfig.walletPassword = credentials.walletPassword;
      }
    }

    workerLogger.info({
      user: credentials.user,
      connectionStringPreview: credentials.connectionString.substring(0, 50) + '...',
      hasWallet: !!credentials.walletLocation,
    }, '🔌 [Oracle] Connecting...');

    try {
      this.connection = await this.oracledb.default.getConnection(connectConfig);
      
      // Verificar conexión
      const result = await this.connection.execute('SELECT 1 FROM DUAL');
      
      workerLogger.info('✅ [Oracle] Connected successfully');
    } catch (error: any) {
      workerLogger.error({ error: error.message }, '❌ [Oracle] Connection failed');
      throw new Error(`Oracle connection failed: ${error.message}`);
    }
  }

  /**
   * Cierra la conexión
   */
  async disconnect(): Promise<void> {
    if (this.connection) {
      try {
        await this.connection.close();
        workerLogger.info('🔌 [Oracle] Disconnected');
      } catch (e) {
        // Ignorar errores al cerrar
      }
      this.connection = null;
    }
  }

  /**
   * Prueba la conexión
   */
  async testConnection(): Promise<boolean> {
    if (!this.connection) return false;
    
    try {
      const result = await this.connection.execute('SELECT 1 FROM DUAL');
      return result.rows?.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Descubre todas las tablas del usuario
   * 
   * Excluye:
   * - Tablas de sistema (SYS%, MLOG$%, etc.)
   * - Tablas temporales
   * - Vistas materializadas de log
   */
  async discoverTables(): Promise<TableSchema[]> {
    workerLogger.info('🔍 [Oracle] Discovering tables...');
    
    const tables: TableSchema[] = [];

    // Obtener tablas del usuario actual
    const tablesResult = await this.connection.execute(`
      SELECT 
        ut.table_name,
        ut.num_rows,
        ut.last_analyzed
      FROM user_tables ut
      WHERE ut.table_name NOT LIKE 'SYS%'
        AND ut.table_name NOT LIKE 'MLOG$%'
        AND ut.table_name NOT LIKE 'RUPD$%'
        AND ut.table_name NOT LIKE 'BIN$%'
        AND ut.table_name NOT LIKE 'DR$%'
        AND ut.table_name NOT LIKE 'AQ$%'
        AND ut.temporary = 'N'
      ORDER BY ut.num_rows DESC NULLS LAST
      FETCH FIRST 100 ROWS ONLY
    `);

    workerLogger.info({ 
      tablesFound: tablesResult.rows?.length || 0 
    }, '📊 [Oracle] Tables query complete');

    for (const row of tablesResult.rows || []) {
      const tableName = row[0];
      const numRows = row[1] || 0;

      // Obtener columnas de la tabla
      const columnsResult = await this.connection.execute(`
        SELECT 
          cols.column_name,
          cols.data_type,
          cols.nullable,
          CASE WHEN pk.column_name IS NOT NULL THEN 1 ELSE 0 END as is_pk,
          cols.data_length
        FROM user_tab_columns cols
        LEFT JOIN (
          SELECT cc.column_name
          FROM user_cons_columns cc
          JOIN user_constraints c ON cc.constraint_name = c.constraint_name
          WHERE c.constraint_type = 'P' AND cc.table_name = :tableName
        ) pk ON pk.column_name = cols.column_name
        WHERE cols.table_name = :tableName
        ORDER BY cols.column_id
      `, { tableName });

      const columns = (columnsResult.rows || []).map((col: any[]) => ({
        name: col[0],
        type: col[1],
        nullable: col[2] === 'Y',
        isPrimaryKey: col[3] === 1,
      }));

      // Detectar columnas de timestamp para incremental sync
      const timestampCols = columns.filter((c: any) =>
        c.type.includes('DATE') || c.type.includes('TIMESTAMP')
      );
      
      // Buscar columna sugerida para tracking de cambios
      const suggestedTimestamp = timestampCols.find((c: any) =>
        ['MODIFIED', 'UPDATED', 'CHANGED', 'LAST_MODIFIED', 
         'UPDATED_AT', 'MODIFIED_AT', 'FECHA_MODIFICACION'].some(
          name => c.name.toUpperCase().includes(name)
        )
      ) || timestampCols.find((c: any) =>
        ['CREATED', 'CREATED_AT', 'FECHA', 'DATE', 'INSERT'].some(
          name => c.name.toUpperCase().includes(name)
        )
      );

      tables.push({
        tableName,
        schema: 'USER',
        columns,
        estimatedRows: numRows,
        hasTimestampColumn: timestampCols.length > 0,
        suggestedTimestampColumn: suggestedTimestamp?.name,
      });
    }

    workerLogger.info({
      totalTables: tables.length,
      tablesWithTimestamp: tables.filter(t => t.hasTimestampColumn).length,
      totalEstimatedRows: tables.reduce((sum, t) => sum + t.estimatedRows, 0),
    }, '✅ [Oracle] Discovery complete');

    return tables;
  }

  /**
   * Obtiene filas de una tabla
   * 
   * @param tableName - Nombre de la tabla
   * @param options - Opciones de fetch
   */
  async fetchRows(options: {
    tableName: string;
    limit?: number;
    offset?: number;
    timestampColumn?: string;
    lastTimestamp?: string;
    orderBy?: string;
  }): Promise<FetchResult> {
    const {
      tableName,
      limit = 1000,
      offset = 0,
      timestampColumn,
      lastTimestamp,
      orderBy,
    } = options;

    let query: string;
    let params: Record<string, any> = { limit };

    // Si hay columna de timestamp y valor anterior, hacer incremental
    if (timestampColumn && lastTimestamp) {
      query = `
        SELECT * FROM ${tableName}
        WHERE ${timestampColumn} > TO_TIMESTAMP(:lastTimestamp, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')
        ORDER BY ${timestampColumn} ASC
        FETCH FIRST :limit ROWS ONLY
      `;
      params.lastTimestamp = lastTimestamp;
    } else if (orderBy) {
      // Order by específico
      query = `
        SELECT * FROM ${tableName}
        ORDER BY ${orderBy}
        OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY
      `;
      params.offset = offset;
    } else {
      // Full scan con paginación
      query = `
        SELECT * FROM ${tableName}
        OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY
      `;
      params.offset = offset;
    }

    workerLogger.info({
      tableName,
      limit,
      offset,
      hasTimestampFilter: !!lastTimestamp,
    }, '📥 [Oracle] Fetching rows...');

    const result = await this.connection.execute(query, params, {
      outFormat: this.oracledb.OUT_FORMAT_OBJECT,
      fetchArraySize: limit,
    });

    const rows = result.rows || [];

    // Determinar último timestamp para siguiente incremental
    let lastValue: any = null;
    if (rows.length > 0 && timestampColumn) {
      const lastRow = rows[rows.length - 1];
      const tsValue = lastRow[timestampColumn] || lastRow[timestampColumn.toUpperCase()];
      if (tsValue instanceof Date) {
        lastValue = tsValue.toISOString();
      } else if (tsValue) {
        lastValue = String(tsValue);
      }
    }

    workerLogger.info({
      tableName,
      rowsFetched: rows.length,
      hasMore: rows.length >= limit,
    }, '✅ [Oracle] Fetch complete');

    return {
      rows,
      lastValue,
      hasMore: rows.length >= limit,
    };
  }

  /**
   * Obtiene el ID de una fila para deduplicación
   */
  getRowId(row: Record<string, any>, tableName: string): string {
    // Buscar columnas que típicamente son IDs
    const idKeys = [
      'ID', 'id',
      'ROWID', 'rowid',
      `${tableName}_ID`, `${tableName.toLowerCase()}_id`,
      `${tableName}_PK`, `${tableName.toLowerCase()}_pk`,
      'UUID', 'uuid',
      'GUID', 'guid',
      'PK', 'pk',
    ];

    for (const key of idKeys) {
      if (row[key] !== undefined && row[key] !== null) {
        return String(row[key]);
      }
    }

    // Fallback: ROWID de Oracle si está disponible
    if (row['ROWID']) {
      return row['ROWID'];
    }

    // Último recurso: hash de primeras columnas
    const keys = Object.keys(row).slice(0, 3);
    return keys.map(k => String(row[k] ?? '')).join('-');
  }

  /**
   * Genera Markdown de una fila para el LLM
   */
  generateRowMarkdown(tableName: string, row: Record<string, any>): string {
    const lines: string[] = [`## ORACLE - ${tableName}`];
    
    for (const [key, value] of Object.entries(row)) {
      if (value !== null && value !== undefined) {
        let displayValue: string;
        
        if (value instanceof Date) {
          displayValue = value.toISOString();
        } else if (typeof value === 'object') {
          // Oracle LOBs y otros objetos complejos
          try {
            displayValue = JSON.stringify(value).substring(0, 200);
          } catch {
            displayValue = '[Complex Object]';
          }
        } else if (typeof value === 'number') {
          // Formatear números grandes
          displayValue = value.toLocaleString();
        } else {
          displayValue = String(value).substring(0, 500);
        }
        
        lines.push(`- **${key}:** ${displayValue}`);
      }
    }
    
    return lines.join('\n');
  }

  /**
   * Ejecuta una query personalizada (para usuarios avanzados)
   */
  async executeQuery(sql: string, params: Record<string, any> = {}): Promise<any[]> {
    const result = await this.connection.execute(sql, params, {
      outFormat: this.oracledb.OUT_FORMAT_OBJECT,
    });
    return result.rows || [];
  }

  /**
   * Obtiene información de la base de datos
   */
  async getDatabaseInfo(): Promise<{
    version: string;
    serviceName: string;
    instanceName: string;
  }> {
    const result = await this.connection.execute(`
      SELECT 
        banner as version,
        SYS_CONTEXT('USERENV', 'SERVICE_NAME') as service_name,
        SYS_CONTEXT('USERENV', 'INSTANCE_NAME') as instance_name
      FROM v$version
      WHERE ROWNUM = 1
    `);

    const row = result.rows?.[0];
    return {
      version: row?.[0] || 'Unknown',
      serviceName: row?.[1] || 'Unknown',
      instanceName: row?.[2] || 'Unknown',
    };
  }
}

export default OracleAdapter;