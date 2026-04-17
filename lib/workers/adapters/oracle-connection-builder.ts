// lib/workers/polling/adapters/oracle-connection-builder.ts

export interface OracleCredentials {
  host: string;
  port: number;
  serviceName: string;
  user: string;
  password: string;
}

export interface OracleConnectionConfig {
  connectionString: string;
  user: string;
  password: string;
}

/**
 * Construye el connection string que Oracle necesita
 * a partir de los campos simples del formulario.
 * 
 * Si el puerto es 1522 y el host contiene "oraclecloud" → TLS (ATP/ADW)
 * Si no → conexión estándar (on-premise)
 */
export function buildOracleConnectionConfig(creds: OracleCredentials): OracleConnectionConfig {
  const host = creds.host.trim();
  const port = creds.port || 1522;
  const serviceName = creds.serviceName.trim();

  // Detectar si es Oracle Cloud (usa TLS en puerto 1522)
  const isCloud = host.includes('oraclecloud') || port === 1522;

  let connectionString: string;

  if (isCloud) {
    // Oracle Cloud ATP/ADW → TNS con TLS
    const fullServiceName = serviceName.includes('.adb.')
      ? serviceName
      : `${serviceName}.adb.oraclecloud.com`;

    connectionString = `(description=(retry_count=20)(retry_delay=3)(address=(protocol=tcps)(port=${port})(host=${host}))(connect_data=(service_name=${fullServiceName}))(security=(ssl_server_dn_match=yes)))`;
  } else {
    // On-premise → formato simple
    connectionString = `${host}:${port}/${serviceName}`;
  }

  return {
    connectionString,
    user: creds.user,
    password: creds.password,
  };
}
