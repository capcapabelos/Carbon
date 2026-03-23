// lib/executors/registry.ts
// ============================================================================
// Executor Registry — maps node names to their server-side executors
// ============================================================================

import type { ServiceExecutor } from './types';

// ── Import all executors ────────────────────────────────────────────────────

// Social / Messaging
import { discordExecutor } from './services/discord.executor';
import { slackExecutor } from './services/slack.executor';
import { telegramExecutor } from './services/telegram.executor';
import { whatsappExecutor } from './services/whatsapp.executor';

// Git / Code
import { githubExecutor } from './services/github.executor';
import { gitlabExecutor } from './services/gitlab.executor';
import { gitExecutor } from './services/git.executor';

// Google
import { googleCalendarExecutor } from './services/googleCalendar.executor';
import { googleSheetsExecutor } from './services/googleSheets.executor';
import { googleBigQueryExecutor } from './services/googleBigQuery.executor';
import { gmailExecutor } from './services/gmail.executor';

// Microsoft
import { microsoftEntraExecutor } from './services/microsoftEntra.executor';
import { microsoftExcelExecutor } from './services/microsoftExcel.executor';
import { microsoftDynamicsCrmExecutor } from './services/microsoftDynamicsCrm.executor';
import { microsoftGraphSecurityExecutor } from './services/microsoftGraphSecurity.executor';
import { microsoftSharePointExecutor } from './services/microsoftSharePoint.executor';
import { microsoftSqlExecutor } from './services/microsoftSql.executor';
import { microsoftTeamsExecutor } from './services/microsoftTeams.executor';
import { microsoftToDoExecutor } from './services/microsoftToDo.executor';
import { microsoftOneDriveExecutor } from './services/microsoftOneDrive.executor';
import { microsoftOutlookExecutor } from './services/microsoftOutlook.executor';

// AWS
import { awsS3Executor } from './services/awss3.executor';
import { awsCertificateManagerExecutor } from './services/awscertificatemanager.executor';
import { awsCognitoExecutor } from './services/awscognito.executor';
import { awsComprehendExecutor } from './services/awscomprehend.executor';
import { awsElbExecutor } from './services/awselb.executor';
import { awsIamExecutor } from './services/awsiam.executor';
import { awsLambdaExecutor } from './services/awslambda.executor';
import { awsRekognitionExecutor } from './services/awsrekognition.executor';
import { awsSesExecutor } from './services/awsses.executor';
import { awsSnsExecutor } from './services/awssns.executor';
import { awsSqsExecutor } from './services/awssqs.executor';
import { awsDynamoDbExecutor } from './services/awsDynamoDb.executor';

// Azure
import { azureStorageExecutor } from './services/azurestorage.executor';

// Cloud Storage
import { boxExecutor } from './services/box.executor';
import { dropboxExecutor } from './services/dropbox.executor';

// CRM / Productivity
import { airtableExecutor } from './services/airtable.executor';
import { hubspotExecutor } from './services/hubspot.executor';
import { jiraExecutor } from './services/jira.executor';
import { salesforceExecutor } from './services/salesforce.executor';
import { linearExecutor } from './services/linear.executor';
import { notionExecutor } from './services/notion.executor';

// Design
import { figmaExecutor } from './services/figma.executor';

// Facebook
import { facebookGraphExecutor } from './services/facebookGraph.executor';

// Infrastructure
import { cloudflareExecutor } from './services/cloudflare.executor';

// Video
import { youtubeExecutor } from './services/youtube.executor';

// E-Commerce
import { shopifyExecutor } from './services/shopify.executor';
import { woocommerceExecutor } from './services/woocommerce.executor';
import { quickbooksExecutor } from './services/quickbooks.executor';

// Databases
import { mysqlExecutor } from './services/mysql.executor';
import { postgresExecutor } from './services/postgres.executor';
import { microsoftSqlExecutor as mssqlRef } from './services/microsoftSql.executor';
import { oracleSqlExecutor } from './services/oracleSql.executor';
import { redisExecutor } from './services/redis.executor';
import { supabaseExecutor } from './services/supabase.executor';

// Email / Marketing
import { mailchimpExecutor } from './services/mailchimp.executor';

// Streaming / Queues
import { kafkaExecutor } from './services/kafka.executor';

// Developer Tools
import { npmExecutor } from './services/npm.executor';
import { n8nExecutor } from './services/n8n.executor';

// Core / Generic
import { httpRequestExecutor } from './services/httpRequest.executor';
import { setExecutor } from './services/set.executor';
import { codeExecutor } from './services/code.executor';

// In-Suite (StorelyAI platform automation)
import { insuiteExecutor } from './services/insuite.executor';

// ============================================================================
// REGISTRY MAP
// ============================================================================

/**
 * Maps normalized node names to their executor.
 *
 * Keys should be lowercase, without the 'n8n-nodes-base.' prefix.
 * The normalizeNodeType() helper handles all variations:
 *   'n8n-nodes-base.discord' → 'discord'
 *   'Discord'                → 'discord'
 *   'discord'                → 'discord'
 *
 * To add a new executor:
 *   1. Create lib/executors/services/yourservice.executor.ts
 *   2. Import it above
 *   3. Add the entry below
 *   4. Done — no frontend changes needed
 */
const executorMap = new Map<string, ServiceExecutor>([

  // ═══════════════════════════════════════════════════════════════════════════
  // SOCIAL / MESSAGING
  // ═══════════════════════════════════════════════════════════════════════════
  ['discord', discordExecutor],
  ['slack', slackExecutor],
  ['slacktrigger', slackExecutor],                        // trigger uses same executor
  ['telegram', telegramExecutor],
  ['telegramtrigger', telegramExecutor],                  // trigger uses same executor
  ['whatsapp', whatsappExecutor],
  ['whatsapptrigger', whatsappExecutor],                  // trigger uses same executor

  // ═══════════════════════════════════════════════════════════════════════════
  // GIT / CODE
  // ═══════════════════════════════════════════════════════════════════════════
  ['github', githubExecutor],
  ['gitlab', gitlabExecutor],
  ['git', gitExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // GOOGLE
  // ═══════════════════════════════════════════════════════════════════════════
  ['googlecalendar', googleCalendarExecutor],
  ['googlesheets', googleSheetsExecutor],
  ['googlesheetstrigger', googleSheetsExecutor],          // trigger uses same executor
  ['googlebigquery', googleBigQueryExecutor],
  ['gmail', gmailExecutor],
  ['gmailtrigger', gmailExecutor],                        // trigger uses same executor

  // ═══════════════════════════════════════════════════════════════════════════
  // MICROSOFT
  // ═══════════════════════════════════════════════════════════════════════════
  ['microsoftentra', microsoftEntraExecutor],
  ['microsoftexcel', microsoftExcelExecutor],
  ['microsoftdynamicscrm', microsoftDynamicsCrmExecutor],
  ['microsoftdynamics', microsoftDynamicsCrmExecutor],    // alias
  ['microsoftgraphsecurity', microsoftGraphSecurityExecutor],
  ['microsoftsharepoint', microsoftSharePointExecutor],
  ['microsoftsql', microsoftSqlExecutor],
  ['microsoftteams', microsoftTeamsExecutor],
  ['microsoftteamstrigger', microsoftTeamsExecutor],      // trigger uses same executor
  ['microsofttodo', microsoftToDoExecutor],
  ['microsoftonedrive', microsoftOneDriveExecutor],
  ['microsoftonedrivetrigger', microsoftOneDriveExecutor], // trigger uses same executor
  ['microsoftoutlook', microsoftOutlookExecutor],
  ['microsoftoutlooktrigger', microsoftOutlookExecutor],  // trigger uses same executor

  // ═══════════════════════════════════════════════════════════════════════════
  // AWS
  // ═══════════════════════════════════════════════════════════════════════════
  ['awss3', awsS3Executor],
  ['s3', awsS3Executor],                                  // alias
  ['awscertificatemanager', awsCertificateManagerExecutor],
  ['awscognito', awsCognitoExecutor],
  ['awscomprehend', awsComprehendExecutor],
  ['awselb', awsElbExecutor],
  ['awsiam', awsIamExecutor],
  ['awslambda', awsLambdaExecutor],
  ['awsrekognition', awsRekognitionExecutor],
  ['awsses', awsSesExecutor],
  ['awssns', awsSnsExecutor],
  ['awssqs', awsSqsExecutor],
  ['awsdynamodb', awsDynamoDbExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // AZURE
  // ═══════════════════════════════════════════════════════════════════════════
  ['azurestorage', azureStorageExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // CLOUD STORAGE
  // ═══════════════════════════════════════════════════════════════════════════
  ['box', boxExecutor],
  ['dropbox', dropboxExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // CRM / PRODUCTIVITY
  // ═══════════════════════════════════════════════════════════════════════════
  ['airtable', airtableExecutor],
  ['hubspot', hubspotExecutor],
  ['hubspottrigger', hubspotExecutor],                    // trigger uses same executor
  ['jira', jiraExecutor],
  ['jirasoftware', jiraExecutor],                         // alias
  ['jiratrigger', jiraExecutor],                          // trigger uses same executor
  ['salesforce', salesforceExecutor],
  ['salesforcetrigger', salesforceExecutor],              // trigger uses same executor
  ['linear', linearExecutor],
  ['lineartrigger', linearExecutor],                      // trigger uses same executor
  ['notion', notionExecutor],
  ['notiontrigger', notionExecutor],                      // trigger uses same executor

  // ═══════════════════════════════════════════════════════════════════════════
  // DESIGN
  // ═══════════════════════════════════════════════════════════════════════════
  ['figma', figmaExecutor],
  ['figmatrigger', figmaExecutor],                        // trigger uses same executor

  // ═══════════════════════════════════════════════════════════════════════════
  // FACEBOOK
  // ═══════════════════════════════════════════════════════════════════════════
  ['facebookgraphapi', facebookGraphExecutor],
  ['facebook', facebookGraphExecutor],                    // alias
  ['facebooktrigger', facebookGraphExecutor],             // trigger uses same executor
  ['facebookleadads', facebookGraphExecutor],             // alias for lead ads

  // ═══════════════════════════════════════════════════════════════════════════
  // INFRASTRUCTURE
  // ═══════════════════════════════════════════════════════════════════════════
  ['cloudflare', cloudflareExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // VIDEO
  // ═══════════════════════════════════════════════════════════════════════════
  ['youtube', youtubeExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // E-COMMERCE
  // ═══════════════════════════════════════════════════════════════════════════
  ['shopify', shopifyExecutor],
  ['shopifytrigger', shopifyExecutor],                    // trigger uses same executor
  ['woocommerce', woocommerceExecutor],
  ['woocommercetrigger', woocommerceExecutor],            // trigger uses same executor
  ['quickbooks', quickbooksExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // DATABASES
  // ═══════════════════════════════════════════════════════════════════════════
  ['mysql', mysqlExecutor],
  ['postgres', postgresExecutor],
  ['oraclesql', oracleSqlExecutor],
  ['redis', redisExecutor],
  ['supabase', supabaseExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // EMAIL / MARKETING
  // ═══════════════════════════════════════════════════════════════════════════
  ['mailchimp', mailchimpExecutor],
  ['mailchimptrigger', mailchimpExecutor],                // trigger uses same executor

  // ═══════════════════════════════════════════════════════════════════════════
  // STREAMING / QUEUES
  // ═══════════════════════════════════════════════════════════════════════════
  ['kafka', kafkaExecutor],
  ['kafkatrigger', kafkaExecutor],                        // trigger uses same executor

  // ═══════════════════════════════════════════════════════════════════════════
  // DEVELOPER TOOLS
  // ═══════════════════════════════════════════════════════════════════════════
  ['npm', npmExecutor],
  ['n8n', n8nExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // CORE / GENERIC
  // ═══════════════════════════════════════════════════════════════════════════
  ['httprequest', httpRequestExecutor],
  ['http', httpRequestExecutor],                            // alias
  ['set', setExecutor],
  ['editfields', setExecutor],                              // alias
  ['code', codeExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // IN-SUITE (StorelyAI platform nodes)
  // ═══════════════════════════════════════════════════════════════════════════
  ['ontologymanager', insuiteExecutor],
  ['objectoperations', insuiteExecutor],
  ['linkoperations', insuiteExecutor],
  ['twinquery', insuiteExecutor],
  ['datasetpipeline', insuiteExecutor],
  ['trainingpipeline', insuiteExecutor],
  ['projectfiles', insuiteExecutor],
  ['alertreport', insuiteExecutor],
]);

// ============================================================================
// NAME NORMALIZATION
// ============================================================================

// Re-export from the lightweight normalize module.
// Client-side code (React components, hooks) should import directly from
// '@/lib/executors/normalize' to avoid pulling Node.js-only executor
// dependencies into the browser bundle.
export { normalizeNodeType, resolveServiceType } from './normalize';

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Get an executor for a given node type.
 * Returns undefined if no executor is registered.
 */
export function getExecutor(nodeType: string): ServiceExecutor | undefined {
  const key = resolveExecutorKey(nodeType);
  return executorMap.get(key);
}

/**
 * Check if an executor exists for a node type.
 */
export function hasExecutor(nodeType: string): boolean {
  return executorMap.has(resolveExecutorKey(nodeType));
}

/**
 * Internal: resolve a raw node name to an executorMap key.
 * Uses the same normalization as normalizeNodeType but also
 * checks against the actual executorMap for trigger fallback.
 */
function resolveExecutorKey(rawName: string): string {
  if (!rawName) return '';

  let name = rawName;
  if (name.includes('.')) {
    const parts = name.split('.');
    name = parts[parts.length - 1];
  }

  const lower = name.toLowerCase();

  if (executorMap.has(lower)) return lower;

  const withoutTrigger = lower.replace(/trigger$/i, '');
  if (executorMap.has(withoutTrigger)) return withoutTrigger;

  return lower;
}

/**
 * List all registered executor names (for debugging/discovery).
 */
export function listExecutors(): string[] {
  return Array.from(executorMap.keys());
}

/**
 * List supported operations for a given node type.
 * Returns null if executor doesn't exist or doesn't declare operations.
 */
export function listOperations(nodeType: string): string[] | null {
  const executor = getExecutor(nodeType);
  return executor?.supportedOperations ?? null;
}

/**
 * Register a new executor at runtime (useful for plugins/dynamic loading).
 */
export function registerExecutor(name: string, executor: ServiceExecutor): void {
  executorMap.set(name.toLowerCase(), executor);
}