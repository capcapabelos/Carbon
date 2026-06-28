// lib/nodes/credentials/hbase/ApacheHBase.credentials.ts
// Apache HBase — conexión vía driver JDBC cdata (cdata.jdbc.apachehbase).

import type { ICredentialType, INodeProperties } from '@/lib/canvas/types/index';

// Constantes fijas del driver cdata para Apache HBase. No son configurables por
// conexión — la lógica de negocio las usa para componer la JDBC connection URL:
//   jdbc:apachehbase:Server=...;Port=...;User=...;Password=...;AuthScheme=...
export const HBASE_JDBC_URL_PREFIX = 'jdbc:apachehbase:';
export const HBASE_JDBC_DRIVER_CLASS = 'cdata.jdbc.apachehbase.ApacheHBaseDriver';
export const HBASE_DRIVER_VERSION = '24.0.9175.0';

export const apacheHBaseCredentialsProperties: INodeProperties[] = [
  {
    displayName: 'Server',
    name: 'server',
    type: 'string',
    default: '',
    required: true,
    placeholder: 'https://{serverAddress}',
    description: 'The Apache HBase REST gateway server address.',
    jdbcPropertyRequirement: 'Required',
    // Marks this credential as a JDBC-driver source → JDBC-properties layout.
    jdbcDriverDescriptor: {
      driverVersion: HBASE_DRIVER_VERSION,
      urlPrefix: HBASE_JDBC_URL_PREFIX,
      driverClass: HBASE_JDBC_DRIVER_CLASS,
      helperText:
        'The underlying driver version will automatically upgrade. For many drivers provided by cdata, new driver versions frequently bring in new columns. For these drivers, we recommend [allowing schema changes in sync configuration](https://www.cdata.com/drivers/hbase/jdbc/), or writing batch sync queries to select specific columns.',
      propertiesDocUrl: 'https://www.cdata.com/drivers/hbase/jdbc/',
    },
  },
  {
    displayName: 'User',
    name: 'user',
    type: 'string',
    default: '',
    required: true,
    description: 'The username used to authenticate against HBase.',
    jdbcPropertyRequirement: 'Required',
  },
  {
    displayName: 'Password',
    name: 'password',
    type: 'string',
    typeOptions: { password: true },
    default: '',
    required: true,
    description: 'The password used to authenticate against HBase.',
    jdbcPropertyRequirement: 'Required',
  },
  {
    displayName: 'AuthScheme',
    name: 'authScheme',
    type: 'options',
    options: [
      { name: 'None', value: 'None' },
      { name: 'Basic', value: 'Basic' },
      { name: 'Negotiate', value: 'Negotiate' },
    ],
    default: 'Basic',
    description: 'The authentication scheme used to connect to the Stargate REST server.',
    jdbcPropertyRequirement: 'Recommended',
  },
  {
    displayName: 'Port',
    name: 'port',
    type: 'number',
    default: 8080,
    description: 'The port the HBase REST (Stargate) server is listening on (default 8080).',
    jdbcPropertyRequirement: 'Recommended',
  },
];

export class ApacheHBase implements ICredentialType {
  name = 'hbase';
  displayName = 'Apache HBase';
  documentationUrl = 'https://www.cdata.com/drivers/hbase/jdbc/';
  authValue = 'hbase';
  properties: INodeProperties[] = apacheHBaseCredentialsProperties;
}

export const apacheHBaseCredentials = new ApacheHBase();
