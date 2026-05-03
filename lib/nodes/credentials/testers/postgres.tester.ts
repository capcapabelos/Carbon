// Tester de credenciales para PostgreSQL
//
// Fase 19.6 — preflight real vía pg driver. Antes era format-only (string
// validation), preflight real sólo cuando `POSTGRES_TEST_PROXY_URL` env var
// set. Ahora abre conexión, ejecuta `SELECT 1` + `SHOW server_version`,
// y traduce SQLSTATE codes 28P01/3D000/08001/etc a mensajes user-friendly.
// Paridad con `oracle.tester.ts` (18.6) y `mysql.tester.ts`.
//
// Format-only fallback preservado vía `POSTGRES_TESTER_FORMAT_ONLY=1` para
// entornos sin acceso de red (CI sin DB local, etc.).

import { BaseTester, type TestResult } from './base';
import {
  buildConnectionConfig,
  closeConnSafely,
} from '@/lib/services/postgres/schema';

/**
 * Mapeo SQLSTATE / driver errors → mensaje user-friendly. Función chica,
 * standalone — evita circular import desde polling-worker (BullMQ heavy).
 */
function getFriendlyError(message: string, code?: string): string {
  const m = String(message ?? '');
  const c = String(code ?? '');

  if (c === '28P01' || c === '28000' || m.includes('28P01') || m.includes('password authentication failed'))
    return 'Usuario o contraseña incorrectos.';
  if (c === '3D000' || m.includes('3D000') || m.includes('database') && m.includes('does not exist'))
    return 'Base de datos no existe.';
  if (c === '28P02' || c === '28C00' || m.includes('28P02') || m.includes('SCRAM'))
    return 'Error de autenticación SCRAM.';
  if (c === '08001' || m.includes('08001'))
    return 'No se pudo conectar al servidor PostgreSQL.';
  if (c === '08006' || m.includes('08006'))
    return 'Conexión perdida.';
  if (c === '08004' || m.includes('08004'))
    return 'Servidor rechazó la conexión.';
  if (c === '42P01' || m.includes('42P01'))
    return 'Tabla/vista no encontrada.';
  if (m.includes('decrypt') || m.includes('cipher'))
    return 'Error al descifrar credenciales. Reconecta PostgreSQL.';
  if (m.includes('ECONNREFUSED'))
    return 'No se pudo conectar al servidor (connection refused).';
  if (m.includes('ETIMEDOUT') || m.toLowerCase().includes('timeout'))
    return 'Tiempo de conexión agotado.';
  if (m.includes('ENOTFOUND') || m.includes('EAI_AGAIN'))
    return 'Host del servidor PostgreSQL no encontrado (DNS).';
  if (m.includes('self signed') || m.includes('self-signed') || m.includes('UNABLE_TO_VERIFY_LEAF_SIGNATURE'))
    return 'Certificado SSL no confiable (self-signed). Usa Allow Unauthorized Certs si es dev/test.';

  return m.length > 200 ? m.substring(0, 200) + '...' : m;
}

class PostgresTester extends BaseTester {
  service = 'postgres';
  supportedTypes = ['postgres'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    if (normalizedType !== 'postgres') {
      return {
        success: false,
        error: `Unsupported credential type: ${credentialType}. Supported: ${this.supportedTypes.join(', ')}`,
      };
    }

    const formatErr = this.validateFormat(credentials);
    if (formatErr) return { success: false, error: formatErr };

    if (process.env.POSTGRES_TESTER_FORMAT_ONLY === '1') {
      return this.formatOnlyResponse(credentials);
    }

    try {
      return await this.testPostgresConnection(credentials);
    } catch (error: any) {
      return {
        success: false,
        error: getFriendlyError(String(error?.message ?? 'unknown'), error?.code),
      };
    }
  }

  private validateFormat(credentials: Record<string, any>): string | null {
    const { connectionString, host, port, database, user, password } = credentials;

    if (connectionString && typeof connectionString === 'string' && connectionString.trim()) {
      return null;
    }

    if (!host || typeof host !== 'string' || host.trim() === '') {
      return 'Host es obligatorio (o provee Connection String).';
    }
    if (host.includes('://')) {
      return 'Host no debe incluir protocolo (usa Connection String para URI).';
    }

    const portNum = port ? Number(port) : 5432;
    if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
      return 'Port debe ser un número entre 1 y 65535.';
    }
    if (!database || typeof database !== 'string' || database.trim() === '') {
      return 'Database es obligatorio.';
    }
    if (!user || typeof user !== 'string' || user.trim() === '') {
      return 'User es obligatorio.';
    }
    if (password === undefined) {
      return 'Password es obligatorio (puede ser string vacío para trust auth).';
    }

    const ssl = credentials.ssl;
    const validSslModes = ['disable', 'allow', 'require', 'verify-ca', 'verify-full'];
    if (ssl && typeof ssl === 'string' && !validSslModes.includes(ssl)) {
      return `SSL mode inválido. Valid: ${validSslModes.join(', ')}.`;
    }

    return null;
  }

  private async testPostgresConnection(credentials: Record<string, any>): Promise<TestResult> {
    let pg: any;
    try {
      pg = await import('pg');
    } catch {
      return {
        success: false,
        error: 'Driver `pg` no instalado en el servidor. Contacta soporte.',
      };
    }
    const driver = pg.default ?? pg;

    const config = buildConnectionConfig(credentials as any, undefined);
    const client = new driver.Client(config);

    try {
      await client.connect();
      await client.query('SELECT 1');

      let serverVersion: string | undefined;
      try {
        const res = await client.query('SHOW server_version');
        serverVersion = res?.rows?.[0]?.server_version;
      } catch {
        // ignore — not critical
      }

      const target =
        (credentials.connectionString && String(credentials.connectionString).trim()) ||
        credentials.host ||
        'postgres';
      const dbName = credentials.database || 'postgres';
      let successMessage = `Postgres credentials OK for ${credentials.user ?? 'user'}@${target}/${dbName}`;
      if (credentials.sslcert || credentials.sslkey) successMessage += ' (mTLS)';
      else if (credentials.ssl && credentials.ssl !== 'disable') successMessage += ' (SSL)';

      return {
        success: true,
        data: {
          message: successMessage,
          user: credentials.user,
          database: dbName,
          host: credentials.host ?? null,
          ssl: credentials.ssl ?? 'disable',
          mtls: !!(credentials.sslcert && credentials.sslkey),
          serverVersion,
        },
      };
    } catch (err: any) {
      return {
        success: false,
        error: getFriendlyError(String(err?.message ?? 'unknown'), err?.code),
      };
    } finally {
      await closeConnSafely(client);
    }
  }

  private formatOnlyResponse(credentials: Record<string, any>): TestResult {
    return {
      success: true,
      data: {
        message: 'Credentials format is valid',
        note: 'Connection test skipped (POSTGRES_TESTER_FORMAT_ONLY=1)',
        config: {
          host: credentials.host ?? null,
          port: credentials.port ? Number(credentials.port) : 5432,
          database: credentials.database ?? null,
          user: credentials.user ?? null,
          ssl: credentials.ssl || 'disable',
          hasPassword: !!credentials.password,
          hasConnectionString: !!(
            credentials.connectionString && String(credentials.connectionString).trim()
          ),
        },
      },
    };
  }

  private normalizeCredentialType(type: string): string {
    const lower = type.toLowerCase().replace(/[^a-z0-9]/g, '');
    const typeMap: Record<string, string> = {
      postgres: 'postgres',
      postgresql: 'postgres',
      postgresdb: 'postgres',
      postgresapi: 'postgres',
    };
    return typeMap[lower] || lower;
  }
}

export const postgresTester = new PostgresTester();
export default postgresTester;
