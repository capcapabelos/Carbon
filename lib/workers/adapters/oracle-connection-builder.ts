// lib/workers/polling/adapters/oracle-connection-builder.ts
/**
 * Oracle Connection Builder
 * 
 * Construye el connection string correcto según el modo de conexión:
 * - cloud: Genera TNS con TLS a partir de host + serviceName
 * - onpremise: Genera connection string simple host:port/service
 * - manual: Usa el TNS literal que pegó el usuario
 * 
 * Esto permite que el formulario sea amigable mientras
 * el driver recibe el formato que necesita.
 */

export interface OracleCredentialsRaw {
  connectionMode: 'cloud' | 'onpremise' | 'manual';
  
  // Cloud mode
  host?: string;
  serviceName?: string;
  
  // On-premise mode
  hostOnPremise?: string;
  port?: number;
  sidOrService?: string;
  
  // Manual mode
  connectionString?: string;
  
  // Common
  user: string;
  password: string;
}

export interface OracleConnectionConfig {
  connectionString: string;
  user: string;
  password: string;
}

/**
 * Construye la configuración de conexión a partir de las credenciales del usuario
 */
export function buildOracleConnectionConfig(creds: OracleCredentialsRaw): OracleConnectionConfig {
  let connectionString: string;

  switch (creds.connectionMode) {
    // =========================================================================
    // ORACLE CLOUD (ATP/ADW) - Construir TNS con TLS
    // =========================================================================
    case 'cloud': {
      if (!creds.host || !creds.serviceName) {
        throw new Error('Host y Service Name son requeridos para Oracle Cloud');
      }
      
      const host = creds.host.trim();
      const serviceName = creds.serviceName.trim();
      
      // Añadir sufijo si no lo tiene
      const fullServiceName = serviceName.includes('.adb.')
        ? serviceName
        : `${serviceName}.adb.oraclecloud.com`;

      connectionString = `(description=(retry_count=20)(retry_delay=3)(address=(protocol=tcps)(port=1522)(host=${host}))(connect_data=(service_name=${fullServiceName}))(security=(ssl_server_dn_match=yes)))`;
      break;
    }

    // =========================================================================
    // ON-PREMISE - Connection string simple
    // =========================================================================
    case 'onpremise': {
      if (!creds.hostOnPremise || !creds.sidOrService) {
        throw new Error('Host y SID/Service Name son requeridos');
      }
      
      const host = creds.hostOnPremise.trim();
      const port = creds.port || 1521;
      const service = creds.sidOrService.trim();
      
      // Formato simple: host:port/service
      connectionString = `${host}:${port}/${service}`;
      break;
    }

    // =========================================================================
    // MANUAL - TNS directo
    // =========================================================================
    case 'manual': {
      if (!creds.connectionString) {
        throw new Error('Connection String es requerido');
      }
      connectionString = creds.connectionString.trim();
      break;
    }

    default: {
      // Fallback: intentar con connectionString directo (backward compatible)
      if (creds.connectionString) {
        connectionString = creds.connectionString.trim();
      } else if (creds.host && creds.serviceName) {
        // Parece cloud sin connectionMode
        const fullServiceName = creds.serviceName.includes('.adb.')
          ? creds.serviceName
          : `${creds.serviceName}.adb.oraclecloud.com`;
        connectionString = `(description=(retry_count=20)(retry_delay=3)(address=(protocol=tcps)(port=1522)(host=${creds.host}))(connect_data=(service_name=${fullServiceName}))(security=(ssl_server_dn_match=yes)))`;
      } else {
        throw new Error('No se pudo determinar el connection string. Verifica tus credenciales.');
      }
    }
  }

  return {
    connectionString,
    user: creds.user,
    password: creds.password,
  };
}