// lib/nodes/cloudflare/Cloudflare.node.ts
// Definición completa del nodo Cloudflare para n8n
// v1.0: Gestión de certificados de zona
// Integra ZoneCertificateDescription inline

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// 🔥 Importar SVG directamente
const cloudflareIcon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMDI0IiBoZWlnaHQ9IjEwMjQiPjxjaXJjbGUgY3g9IjUxMiIgY3k9IjUxMiIgcj0iNTEyIiBzdHlsZT0iZmlsbDojZjM4MDIwIi8+PHBhdGggZD0iTTYwOC4yIDU5Mi40YzMuMS0xMC44IDEuOS0yMC43LTMuMy0yOC4xLTQuOC02LjctMTIuOS0xMC42LTIyLjYtMTEuMWwtMTg0LjctMi40Yy0xLjEgMC0yLjItLjYtMi44LTEuNXMtLjctMi4xLS40LTMuM2MuNi0xLjggMi40LTMuMiA0LjMtMy4zbDE4Ni40LTIuNGMyMi4xLTEgNDYuMS0xOC45IDU0LjUtNDAuOGwxMC42LTI3LjhxLjc1LTEuOC4zLTMuNmMtMTItNTQuMy02MC41LTk0LjgtMTE4LjQtOTQuOC01My40IDAtOTguNyAzNC41LTExNC45IDgyLjQtMTAuNS03LjgtMjMuOS0xMi0zOC4zLTEwLjYtMjUuNyAyLjUtNDYuMiAyMy4xLTQ4LjggNDguOC0uNiA2LjYtLjEgMTMuMSAxLjQgMTkuMS00MS45IDEuMi03NS4zIDM1LjQtNzUuMyA3Ny42IDAgMy43LjMgNy41LjggMTEuMi4zIDEuOCAxLjggMy4xIDMuNiAzLjFoMzQwLjljMS45IDAgMy44LTEuNCA0LjMtMy4zek02NjcgNDczLjdjLTEuNiAwLTMuNCAwLTUuMS4yLTEuMiAwLTIuMi45LTIuNyAyLjFsLTcuMiAyNWMtMy4xIDEwLjgtMiAyMC43IDMuMyAyOC4xIDQuOCA2LjcgMTIuOSAxMC42IDIyLjcgMTEuMWwzOS4zIDIuNGMxLjIgMCAyLjMuNiAyLjggMS41LjYuOS43IDIuMy41IDMuMy0uNiAxLjgtMi40IDMuMi00LjQgMy4zbC00MSAyLjRjLTIyLjIgMS00NiAxOC45LTU0LjUgNDAuOGwtMyA3LjZjLS42IDEuNS41IDMgMi4xIDNoMTQwLjhjMS42IDAgMy4xLTEgMy42LTIuNyAyLjQtOC43IDMuNy0xNy45IDMuNy0yNy4zIDAtNTUuNS00NS4zLTEwMC44LTEwMS0xMDAuOCIgc3R5bGU9ImZpbGw6I2ZmZiIvPjwvc3ZnPg==';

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