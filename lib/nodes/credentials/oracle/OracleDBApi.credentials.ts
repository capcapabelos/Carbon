// lib/nodes/credentials/oracle/OracleDBApi.credentials.ts

import type { ICredentialType, INodeProperties } from '@/lib/ai/tools/n8n/types';

export class OracleDBApi implements ICredentialType {
  name = 'oracleDBApi';
  displayName = 'Oracle Database';
  documentationUrl = 'https://docs.oracle.com/en/cloud/paas/autonomous-database/';
  authValue = 'oracleDBApi';
  
  properties: INodeProperties[] = [
    {
      displayName: 'Tipo de conexión',
      name: 'connectionMode',
      type: 'options',
      options: [
        { 
          name: 'Oracle Cloud (ATP/ADW)', 
          value: 'cloud',
          description: 'Autonomous Database en Oracle Cloud',
        },
        { 
          name: 'Servidor propio (On-Premise)', 
          value: 'onpremise',
          description: 'Oracle Database instalado en tu servidor',
        },
        { 
          name: 'Connection String (avanzado)', 
          value: 'manual',
          description: 'Pega directamente el TNS connection string',
        },
      ],
      default: 'cloud',
      description: '¿Dónde está tu base de datos Oracle?',
    },

    // =========================================================================
    // ORACLE CLOUD (ATP/ADW) - Campos simples
    // =========================================================================
    {
      displayName: 'Host',
      name: 'host',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'adb.us-phoenix-1.oraclecloud.com',
      description: 'Oracle Cloud → Database Connection → Busca el host en el connection string',
      displayOptions: {
        show: {
          connectionMode: ['cloud'],
        },
      },
    },
    {
      displayName: 'Nombre del servicio',
      name: 'serviceName',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'g2642b07964db24_midb_medium',
      description: 'Oracle Cloud → Database Connection → El service_name (antes de .adb.oraclecloud.com)',
      displayOptions: {
        show: {
          connectionMode: ['cloud'],
        },
      },
    },

    // =========================================================================
    // ON-PREMISE - Campos clásicos
    // =========================================================================
    {
      displayName: 'Host',
      name: 'hostOnPremise',
      type: 'string',
      default: '',
      required: true,
      placeholder: '192.168.1.100',
      description: 'IP o hostname del servidor Oracle',
      displayOptions: {
        show: {
          connectionMode: ['onpremise'],
        },
      },
    },
    {
      displayName: 'Puerto',
      name: 'port',
      type: 'number',
      default: 1521,
      placeholder: '1521',
      description: 'Puerto del listener Oracle (por defecto 1521)',
      displayOptions: {
        show: {
          connectionMode: ['onpremise'],
        },
      },
    },
    {
      displayName: 'SID o Service Name',
      name: 'sidOrService',
      type: 'string',
      default: '',
      required: true,
      placeholder: 'ORCL',
      description: 'Nombre del servicio o SID de tu base de datos',
      displayOptions: {
        show: {
          connectionMode: ['onpremise'],
        },
      },
    },

    // =========================================================================
    // MANUAL - TNS string directo
    // =========================================================================
    {
      displayName: 'Connection String',
      name: 'connectionString',
      type: 'string',
      default: '',
      required: true,
      placeholder: '(description= (retry_count=20)...)',
      description: 'TNS connection string completo de Oracle Cloud o tu servidor',
      typeOptions: {
        rows: 3,
      },
      displayOptions: {
        show: {
          connectionMode: ['manual'],
        },
      },
    },

    // =========================================================================
    // COMUNES - Siempre visibles
    // =========================================================================
    {
      displayName: 'Usuario',
      name: 'user',
      type: 'string',
      default: 'ADMIN',
      required: true,
      placeholder: 'ADMIN',
      description: 'Usuario de la base de datos (ADMIN para Oracle Cloud)',
    },
    {
      displayName: 'Contraseña',
      name: 'password',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      required: true,
      description: 'Contraseña de la base de datos',
    },
  ];
}

export const oracleDBApiCredentials = new OracleDBApi();