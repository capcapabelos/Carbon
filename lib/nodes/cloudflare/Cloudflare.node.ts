// lib/nodes/cloudflare/Cloudflare.node.ts
// Definición completa del nodo Cloudflare para n8n
// v1.0: Gestión de certificados de zona
// Integra ZoneCertificateDescription inline

import type { INodeTypeDescription } from '@/lib/ai/tools/n8n/types';

// 🔥 Importar SVG directamente
import cloudflareIcon from './cloudflare.svg';

/**
 * Cloudflare Node - Gestiona certificados y zonas en Cloudflare
 * Soporta: API Token
 */
export const cloudflareNode: INodeTypeDescription = {
  displayName: 'Cloudflare',
  name: 'n8n-nodes-base.cloudflare',
  icon: cloudflareIcon,
  iconColor: '#F6821F',
  group: ['input'],
  version: [1],
  defaultVersion: 1,
  subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
  description: 'Consume Cloudflare API',
  defaults: {
    name: 'Cloudflare',
  },

  // Credentials
  credentials: [
    {
      name: 'cloudflareApi',
      displayName: 'Cloudflare API',
      required: true,
    },
  ],

  inputs: ['main'],
  outputs: ['main'],

  codex: {
    categories: ['Development'],
    alias: ['cdn', 'dns', 'ssl', 'certificate', 'domain', 'zone'],
  },

  // ============================================================================
  // PROPERTIES
  // ============================================================================
  properties: [
    // ---------- Resource ----------
    {
      displayName: 'Resource',
      name: 'resource',
      type: 'options',
      noDataExpression: true,
      options: [
        {
          name: 'Zone Certificate',
          value: 'zoneCertificate',
          description: 'Manage zone-level TLS certificates',
        },
      ],
      default: 'zoneCertificate',
    },

    // ============================================================================
    // ZONE CERTIFICATE OPERATIONS
    // ============================================================================
    {
      displayName: 'Operation',
      name: 'operation',
      type: 'options',
      noDataExpression: true,
      displayOptions: {
        show: {
          resource: ['zoneCertificate'],
        },
      },
      options: [
        {
          name: 'Delete',
          value: 'delete',
          description: 'Delete a certificate',
          action: 'Delete a certificate',
        },
        {
          name: 'Get',
          value: 'get',
          description: 'Get a certificate',
          action: 'Get a certificate',
        },
        {
          name: 'Get Many',
          value: 'getMany',
          description: 'Get many certificates',
          action: 'Get many certificates',
        },
        {
          name: 'Upload',
          value: 'upload',
          description: 'Upload a certificate',
          action: 'Upload a certificate',
        },
      ],
      default: 'upload',
    },

    // ============================================================================
    // ZONE CERTIFICATE FIELDS
    // ============================================================================

    // Zone ID — común a todas las operaciones
    {
      displayName: 'Zone ID',
      name: 'zoneId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. 023e105f4ecef8ad9ca31a8372d0c353',
      description: 'The ID of the Cloudflare zone. Find it in your Cloudflare dashboard overview.',
      displayOptions: {
        show: {
          resource: ['zoneCertificate'],
          operation: ['upload', 'getMany', 'get', 'delete'],
        },
      },
    },

    // ---- certificate:upload ----
    {
      displayName: 'Certificate Content',
      name: 'certificate',
      type: 'string',
      required: true,
      default: '',
      description: "The zone's leaf certificate (PEM format)",
      typeOptions: {
        rows: 5,
      },
      displayOptions: {
        show: {
          resource: ['zoneCertificate'],
          operation: ['upload'],
        },
      },
    },
    {
      displayName: 'Private Key',
      name: 'privateKey',
      type: 'string',
      required: true,
      default: '',
      description: 'The private key for the certificate (PEM format)',
      typeOptions: {
        rows: 5,
        password: true,
      },
      displayOptions: {
        show: {
          resource: ['zoneCertificate'],
          operation: ['upload'],
        },
      },
    },

    // ---- certificate:getMany ----
    {
      displayName: 'Return All',
      name: 'returnAll',
      type: 'boolean',
      default: false,
      description: 'Whether to return all results or only up to a given limit',
      displayOptions: {
        show: {
          resource: ['zoneCertificate'],
          operation: ['getMany'],
        },
      },
    },
    {
      displayName: 'Limit',
      name: 'limit',
      type: 'number',
      default: 25,
      description: 'Max number of results to return',
      typeOptions: {
        minValue: 1,
        maxValue: 50,
      },
      displayOptions: {
        show: {
          resource: ['zoneCertificate'],
          operation: ['getMany'],
          returnAll: [false],
        },
      },
    },
    {
      displayName: 'Filters',
      name: 'filters',
      type: 'collection',
      placeholder: 'Add Field',
      default: {},
      displayOptions: {
        show: {
          resource: ['zoneCertificate'],
          operation: ['getMany'],
        },
      },
      options: [
        {
          displayName: 'Status',
          name: 'status',
          type: 'options',
          options: [
            { name: 'Active', value: 'active' },
            { name: 'Expired', value: 'expired' },
            { name: 'Deleted', value: 'deleted' },
            { name: 'Pending', value: 'pending' },
          ],
          default: 'active',
          description: "Status of the zone's custom SSL",
        },
      ],
    },

    // ---- certificate:get / certificate:delete ----
    {
      displayName: 'Certificate ID',
      name: 'certificateId',
      type: 'string',
      required: true,
      default: '',
      placeholder: 'e.g. 2458ce5a-0c35-4c7f-82c7-8e9487d3ff60',
      description: 'The ID of the certificate',
      displayOptions: {
        show: {
          resource: ['zoneCertificate'],
          operation: ['get', 'delete'],
        },
      },
    },
  ],
};

export default cloudflareNode;