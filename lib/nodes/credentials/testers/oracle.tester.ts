// Tester de credenciales para Oracle Database
//
// Fase 18.6 — preflight real vía oracledb thin driver. Antes era mock-only
// (string-format check). Ahora abre conexión, ejecuta `SELECT 1 FROM DUAL`,
// y traduce errores ORA-* / NJS-* a mensajes user-friendly. Paridad con
// `mysql.tester.ts` y `microsoftSql.tester.ts`.

import { BaseTester, type TestResult } from './base';
import {
  buildConnectionString,
  closeConnSafely,
  tnsToEasyConnect,
} from '@/lib/services/oracle/schema';

/**
 * Mapeo ORA-/NJS- → mensaje user-friendly. Espejo de
 * `lib/workers/polling/oracle-polling-worker.ts:getFriendlyError` —
 * duplicado intencional (función chica, evita circular import desde
 * polling-worker que importa BullMQ).
 */
function getFriendlyError(message: string): string {
  if (message.includes('ORA-01017')) return 'Usuario o contraseña incorrectos.';
  if (message.includes('ORA-12506') || message.includes('NJS-511'))
    return 'No se pudo conectar al servidor Oracle.';
  if (message.includes('ORA-12541')) return 'Servidor Oracle no encontrado.';
  if (message.includes('ORA-12514')) return 'Service name no encontrado.';
  if (message.includes('NJS-500') || message.includes('timeout'))
    return 'Tiempo de conexión agotado.';
  if (message.includes('decrypt') || message.includes('cipher'))
    return 'Error al descifrar credenciales. Reconecta Oracle.';
  if (message.includes('NJS-515'))
    return 'Formato de connection string no reconocido (auto-conversion attempted).';
  return message.length > 200 ? message.substring(0, 200) + '...' : message;
}

class OracleTester extends BaseTester {
  service = 'oracle';
  supportedTypes = ['oracleDBApi', 'default'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    try {
      return await this.testOracleConnection(credentials);
    } catch (error: any) {
      return { success: false, error: getFriendlyError(String(error?.message ?? 'unknown')) };
    }
  }

  private async testOracleConnection(credentials: Record<string, any>): Promise<TestResult> {
    const { user, password, connectionString, host, serviceName, sid } = credentials;

    if (!user) {
      return { success: false, error: 'Usuario es obligatorio' };
    }
    if (!password) {
      return { success: false, error: 'Contraseña es obligatoria' };
    }
    if (!connectionString && !host) {
      return { success: false, error: 'Connection string o host es obligatorio' };
    }
    if (host && !serviceName && !sid) {
      return { success: false, error: 'Cuando usas host, debes especificar serviceName o sid' };
    }

    let oracledb: any;
    try {
      oracledb = await import('oracledb');
    } catch {
      return {
        success: false,
        error: 'Driver `oracledb` no instalado en el servidor. Contacta soporte.',
      };
    }
    const driver = oracledb.default ?? oracledb;

    const config: Record<string, unknown> = {
      user: String(user),
      password: String(password),
      connectString: buildConnectionString(credentials as any),
    };
    if (credentials.walletLocation) config.walletLocation = String(credentials.walletLocation);
    if (credentials.walletPassword) config.walletPassword = String(credentials.walletPassword);

    let conn: any = null;
    try {
      try {
        conn = await driver.getConnection(config);
      } catch (err: any) {
        if (!err?.message?.includes('NJS-515')) throw err;
        const ec = tnsToEasyConnect(String(config.connectString));
        if (!ec) throw err;
        conn = await driver.getConnection({ ...config, connectString: ec });
      }
      await conn.execute('SELECT 1 FROM DUAL');

      const target = serviceName || sid || connectionString || host || 'oracle';
      let successMessage = `Oracle credentials OK for ${user}@${target}`;
      if (credentials.walletLocation) successMessage += ' (mTLS wallet)';
      else if (credentials.ssl) successMessage += ' (SSL)';

      return {
        success: true,
        data: {
          message: successMessage,
          user,
          target: String(target),
          ssl: !!credentials.ssl,
          wallet: !!credentials.walletLocation,
        },
      };
    } catch (err: any) {
      return { success: false, error: getFriendlyError(String(err?.message ?? 'unknown')) };
    } finally {
      if (conn) await closeConnSafely(conn);
    }
  }
}

export const oracleTester = new OracleTester();
