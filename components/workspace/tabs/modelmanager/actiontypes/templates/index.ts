// ═══════════════════════════════════════════════════════════════════
// templates/index.ts — Connector Template Registry
//
// Central registry that imports all service templates and exposes
// lookup functions for the mapping step UI.
//
// To add a new service:
//   1. Create templates/<service>.ts exporting a ConnectorTemplate
//   2. Import it here and add to TEMPLATES array
// ═══════════════════════════════════════════════════════════════════

import type {
  ConnectorTemplate,
  ActionTemplate,
  ActionConstraints,
  TemplateField,
  ConnectorMappingRow,
  ConnectorFieldMapping,
  OntologyDataType,
  ExternalFieldType,
  FieldDirection,
} from './types';

// ── Service imports ──
import { airtableTemplate } from './airtable';
import { supabaseTemplate } from './supabase';
import { awsCognitoTemplate } from './awscognito';
import { awsComprehendTemplate } from './awscomprehend';
import { awsDynamoDbTemplate } from './awsdynamodb';
import { awsElbTemplate } from './awselb';
import { awsIamTemplate } from './awsiam';
import { awsLambdaTemplate } from './awslambda';
import { awsRekognitionTemplate } from './awsrekognition';
import { awsS3Template } from './awss3';
import { awsSesTemplate } from './awsses';
import { awsSnsTemplate } from './awssns';
import { awsSqsTemplate } from './awssqs';
import { azureStorageTemplate } from './azurestorage';
import { cortexTemplate } from './cortex';
import { discordTemplate } from './discord';
import { dropboxTemplate } from './dropbox';
import { gitTemplate } from './git';
import { githubTemplate } from './github';
import { gitlabTemplate } from './gitlab';
import { googleBigQueryTemplate } from './googlebigquery';
import { googleCalendarTemplate } from './googlecalendar';
import { googleSheetsTemplate } from './googlesheets';
import { hubspotTemplate } from './hubspot';
import { jiraTemplate } from './jira';
import { kafkaTemplate } from './kafka';
import { linearTemplate } from './linear';
import { mailchimpTemplate } from './mailchimp';
import { microsoftDynamicsTemplate } from './microsoftdynamics';
import { microsoftEntraTemplate } from './microsoftentra';
import { onedriveTemplate } from './onedrive';
import { outlookTemplate } from './outlook';
import { sharepointTemplate } from './sharepoint';
import { microsoftSqlTemplate } from './microsoftsql';
import { teamsTemplate } from './teams';
import { todoTemplate } from './todo';
import { mongodbTemplate } from './mongodb';
import { excelTemplate } from './excel';
import { microsoftGraphSecurityTemplate } from './microsoftgraph';
import { mysqlTemplate } from './mysql';
import { n8nTemplate } from './n8n';
import { npmTemplate } from './npm';
import { oracleTemplate } from './oracle';
import { postgresTemplate } from './postgres';
import { quickbooksTemplate } from './quickbooks';
import { redisTemplate } from './redis';
import { salesforceTemplate } from './salesforce';
import { stripeTemplate } from './stripe';
import { telegramTemplate } from './telegram';
import { whatsappTemplate } from './whatsapp';
import { woocommerceTemplate } from './woocommerce';
import { youtubeTemplate } from './youtube';

// ── Re-exports ──
export type {
  ConnectorTemplate,
  ActionTemplate,
  ActionConstraints,
  TemplateField,
  ConnectorMappingRow,
  ConnectorMappingValue,
  ConnectorFieldMapping,
  FieldDirection,
  ExternalFieldType,
  MappingStrategy,
  OntologyDataType,
  ActionDirection,
  ServiceCategory,
} from './types';

// ============================================================================
// REGISTRY
// ============================================================================

const TEMPLATES: ConnectorTemplate[] = [
  airtableTemplate,
  supabaseTemplate,
  awsCognitoTemplate,
  awsComprehendTemplate,
  awsDynamoDbTemplate,
  awsElbTemplate,
  awsIamTemplate,
  awsLambdaTemplate,
  awsRekognitionTemplate,
  awsS3Template,
  awsSesTemplate,
  awsSnsTemplate,
  awsSqsTemplate,
  azureStorageTemplate,
  cortexTemplate,
  discordTemplate,
  dropboxTemplate,
  gitTemplate,
  githubTemplate,
  gitlabTemplate,
  googleBigQueryTemplate,
  googleCalendarTemplate,
  googleSheetsTemplate,
  hubspotTemplate,
  jiraTemplate,
  kafkaTemplate,
  linearTemplate,
  mailchimpTemplate,
  microsoftDynamicsTemplate,
  microsoftEntraTemplate,
  onedriveTemplate,
  outlookTemplate,
  sharepointTemplate,
  microsoftSqlTemplate,
  teamsTemplate,
  todoTemplate,
  mongodbTemplate,
  excelTemplate,
  microsoftGraphSecurityTemplate,
  mysqlTemplate,
  n8nTemplate,
  npmTemplate,
  oracleTemplate,
  postgresTemplate,
  quickbooksTemplate,
  redisTemplate,
  salesforceTemplate,
  stripeTemplate,
  telegramTemplate,
  whatsappTemplate,
  woocommerceTemplate,
  youtubeTemplate,
];

const byService = new Map<string, ConnectorTemplate>(
  TEMPLATES.map(t => [t.service, t]),
);

// ============================================================================
// LOOKUPS
// ============================================================================

export function getAllTemplates(): ConnectorTemplate[] {
  return [...TEMPLATES].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export function getTemplate(service: string): ConnectorTemplate | null {
  return byService.get(service.toLowerCase()) ?? null;
}

export function getActionTemplate(
  service: string,
  resource: string,
  operation: string,
): ActionTemplate | null {
  const tmpl = byService.get(service.toLowerCase());
  if (!tmpl) return null;
  return tmpl.actions.find(
    a => a.resource === resource && a.operation === operation,
  ) ?? null;
}

export function getFieldsForAction(
  service: string,
  resource: string,
  operation: string,
): TemplateField[] {
  return getActionTemplate(service, resource, operation)?.fields ?? [];
}

export function hasTemplate(service: string): boolean {
  return byService.has(service.toLowerCase());
}

// ============================================================================
// TYPE COMPATIBILITY
// ============================================================================

const TYPE_COMPAT: Record<string, OntologyDataType[]> = {
  string:   ['text', 'uuid'],
  number:   ['number', 'decimal'],
  boolean:  ['boolean'],
  date:     ['date', 'datetime'],
  datetime: ['datetime', 'date'],
  email:    ['email'],
  url:      ['url'],
  json:     ['json'],
  enum:     ['text'],
  richtext: ['text'],
  file:     ['url'],
};

export function getCompatibleOntologyTypes(field: TemplateField): OntologyDataType[] {
  if (field.compatibleOntologyTypes?.length) return field.compatibleOntologyTypes;
  return TYPE_COMPAT[field.type] ?? ['text'];
}

export function isTypeCompatible(field: TemplateField, ontologyType: string): boolean {
  const compatible = getCompatibleOntologyTypes(field);
  const ALIASES: Record<string, OntologyDataType> = {
    text: 'text', varchar: 'text', char: 'text', string: 'text',
    integer: 'number', int: 'number', bigint: 'number', smallint: 'number',
    float: 'decimal', double: 'decimal', numeric: 'decimal', money: 'decimal',
    bool: 'boolean',
    timestamp: 'datetime', timestamptz: 'datetime',
    uuid: 'uuid', jsonb: 'json',
  };
  const mapped = ALIASES[ontologyType.toLowerCase()] ?? ontologyType.toLowerCase();
  return compatible.includes(mapped as OntologyDataType);
}

// ============================================================================
// MAPPING HELPERS
// ============================================================================

export function seedMappingRows(
  fields: TemplateField[],
  generateId: () => string,
): ConnectorMappingRow[] {
  return fields.map(field => ({
    id: generateId(),
    field,
    mapping: { strategy: 'unmapped' as const },
  }));
}

export function getMappingLabel(mapping: ConnectorFieldMapping): string {
  switch (mapping.strategy) {
    case 'unmapped':     return 'Not mapped';
    case 'direct':       return mapping.propertyDisplayName;
    case 'static':       return `"${mapping.value}"`;
    case 'contextual':
      if (mapping.source === 'current_user') return 'Current user';
      if (mapping.source === 'current_date') return 'Current date';
      return 'Current workspace';
    case 'transformed':  return `${mapping.propertyDisplayName} → ${mapping.transform}`;
    case 'computed':     return `ƒ(${mapping.expression})`;
  }
}

/**
 * Finds the output row that establishes identity by mapping DIRECTLY
 * to the OT's primary key column.  Returns null if none exists.
 */
export function findIdentityAnchor(
  rows: ConnectorMappingRow[],
  pkColumn: string | null,
): ConnectorMappingRow | null {
  if (!pkColumn) return null;
  return rows.find(r =>
    (r.field.direction === 'output' || r.field.direction === 'bidirectional') &&
    r.mapping.strategy === 'direct' &&
    r.mapping.propertyColumn === pkColumn,
  ) ?? null;
}

export function validateMapping(
  rows: ConnectorMappingRow[],
): { fieldKey: string; message: string }[] {
  const issues: { fieldKey: string; message: string }[] = [];
  for (const row of rows) {
    if (row.field.required && row.mapping.strategy === 'unmapped') {
      issues.push({
        fieldKey: row.field.key,
        message: `${row.field.displayName} is required`,
      });
    }
  }
  return issues;
}

// ============================================================================
// CONSTRAINT HELPERS
// ============================================================================

/**
 * Resolves the effective constraints for an action.
 * Actions without explicit constraints get sensible defaults
 * derived from the action direction.
 */
export function getEffectiveConstraints(
  action: ActionTemplate,
): Required<ActionConstraints> {
  const c = action.constraints ?? {};
  return {
    forbiddenFieldTypes: c.forbiddenFieldTypes ?? [],
    maxCustomFields: c.maxCustomFields ?? Infinity,
    fixedInputSchema: c.fixedInputSchema ?? false,
    fixedOutputSchema: c.fixedOutputSchema ?? false,
  };
}

/**
 * Which directions can accept custom fields for this action?
 *
 * Direction gates what makes semantic sense:
 *   • read      → only output (the service returns data)
 *   • write     → only input  (the service receives data)
 *   • readwrite → both        (e.g. upsert/update with echo)
 *
 * An explicit constraint (`fixedInputSchema` / `fixedOutputSchema`)
 * can narrow things further when the API really locks one side.
 */
export function getAllowedCustomDirections(
  action: ActionTemplate,
): { input: boolean; output: boolean } {
  const c = getEffectiveConstraints(action);
  const dirInput  = action.direction === 'read'  ? false : !c.fixedInputSchema;
  const dirOutput = action.direction === 'write' ? false : !c.fixedOutputSchema;
  return { input: dirInput, output: dirOutput };
}

/**
 * Returns the field types a user can pick when adding a custom field.
 * Filters out forbidden types declared by the action constraints.
 */
export function getAllowedFieldTypes(
  action: ActionTemplate,
): ExternalFieldType[] {
  const ALL: ExternalFieldType[] = [
    'string', 'number', 'boolean', 'date', 'datetime',
    'email', 'url', 'json', 'enum', 'richtext', 'file',
  ];
  const forbidden = new Set(getEffectiveConstraints(action).forbiddenFieldTypes);
  return ALL.filter(t => !forbidden.has(t));
}

/**
 * How many more custom fields can the user add?
 */
export function getRemainingCustomSlots(
  action: ActionTemplate,
  currentRows: ConnectorMappingRow[],
  templateFields: TemplateField[],
): number {
  const max = getEffectiveConstraints(action).maxCustomFields;
  if (max === Infinity) return Infinity;
  const templateKeys = new Set(templateFields.map(f => f.key));
  const customCount = currentRows.filter(r => !templateKeys.has(r.field.key)).length;
  return Math.max(0, max - customCount);
}
