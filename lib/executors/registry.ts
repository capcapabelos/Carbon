// lib/executors/registry.ts
// ============================================================================
// Executor Registry — maps node names to their server-side executors
// ============================================================================

import type { ServiceExecutor } from './types';

// ── Import all executors ────────────────────────────────────────────────────

// Social / Messaging
import { discordExecutor } from './services/discord.executor';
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
import { dropboxExecutor } from './services/dropbox.executor';

// CRM / Productivity
import { airtableExecutor } from './services/airtable.executor';
import { hubspotExecutor } from './services/hubspot.executor';
import { jiraExecutor } from './services/jira.executor';
import { salesforceExecutor } from './services/salesforce.executor';
import { linearExecutor } from './services/linear.executor';

// CRM Services (new)
import { activeCampaignExecutor } from './services/activecampaign.executor';
import { affinityExecutor } from './services/affinity.executor';
import { agileCrmExecutor } from './services/agilecrm.executor';
import { copperExecutor } from './services/copper.executor';
import { freshdeskExecutor } from './services/freshdesk.executor';
import { mondayComExecutor } from './services/mondaycom.executor';
import { salesmateExecutor } from './services/salesmate.executor';
import { zendeskExecutor } from './services/zendesk.executor';

// Video
import { youtubeExecutor } from './services/youtube.executor';

// E-Commerce
import { shopifyExecutor } from './services/shopify.executor';
import { woocommerceExecutor } from './services/woocommerce.executor';
import { quickbooksExecutor } from './services/quickbooks.executor';

// Databases
import { mysqlExecutor } from './services/mysql.executor';
import { postgresExecutor } from './services/postgres.executor';
import { oracleSqlExecutor } from './services/oracleSql.executor';
import { redisExecutor } from './services/redis.executor';
import { supabaseExecutor } from './services/supabase.executor';
// Dataspaces (Gaia-X / IDSA sobre EDC)
import { edcExecutor } from './services/edc.executor';
import { mongodbExecutor } from './services/mongodb.executor';

// Email / Marketing
import { mailchimpExecutor } from './services/mailchimp.executor';

// Streaming / Queues
import { kafkaExecutor } from './services/kafka.executor';

// Developer Tools
import { npmExecutor } from './services/npm.executor';
import { n8nExecutor } from './services/n8n.executor';

// Payments
import { stripeExecutor } from './services/stripe.executor';

// Security / Analytics
import { cortexExecutor } from './services/cortex.executor';

// Core / Generic
import { httpRequestExecutor } from './services/httpRequest.executor';
import { setExecutor } from './services/set.executor';
import { codeExecutor } from './services/code.executor';

// ── Core Utility Nodes (no credentials required) ─────────────────────────
// Flow-Control
import { ifExecutor } from './services/if.executor';
import { stopAndErrorExecutor } from './services/stopAndError.executor';
import { splitInBatchesExecutor } from './services/splitInBatches.executor';
import { intervalExecutor } from './services/interval.executor';
// Transform
import { sortExecutor } from './services/sort.executor';
import { limitExecutor } from './services/limit.executor';
import { aggregateExecutor } from './services/aggregate.executor';
import { summarizeExecutor } from './services/summarize.executor';
import { compareDatasetsExecutor } from './services/compareDatasets.executor';
// Format / Conversion
import { xmlExecutor } from './services/xml.executor';
import { markdownExecutor } from './services/markdown.executor';
import { htmlExecutor } from './services/html.executor';
import { readPdfExecutor } from './services/readPdf.executor';
// Utility
import { simulateExecutor } from './services/simulate.executor';
import { graphqlExecutor } from './services/graphql.executor';
import { readWriteFileExecutor } from './services/readWriteFile.executor';
// Flow-Control / Transform (PR #8 node-defs paired with executors here)
import { switchExecutor } from './services/switch.executor';
import { mergeExecutor } from './services/merge.executor';
import { waitExecutor } from './services/wait.executor';
import { aiTransformExecutor } from './services/aiTransform.executor';

// In-Suite (Node platform automation)
import { insuiteExecutor } from './services/insuite.executor';
import { actionTypeWrapperExecutor } from './actiontype';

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

  // ═══════════════════════════════════════════════════════════════════════════
  // CRM SERVICES (new)
  // ═══════════════════════════════════════════════════════════════════════════
  ['activecampaign', activeCampaignExecutor],
  ['activecampaigntrigger', activeCampaignExecutor],      // trigger uses same executor
  ['affinity', affinityExecutor],
  ['affinitytrigger', affinityExecutor],                  // trigger uses same executor
  ['agilecrm', agileCrmExecutor],
  ['copper', copperExecutor],
  ['coppertrigger', copperExecutor],                      // trigger uses same executor
  ['freshdesk', freshdeskExecutor],
  ['mondaycom', mondayComExecutor],
  ['salesmate', salesmateExecutor],
  ['zendesk', zendeskExecutor],
  ['zendesktrigger', zendeskExecutor],                    // trigger uses same executor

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
  ['mongodb', mongodbExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // DATASPACES (Gaia-X / IDSA sobre EDC) — Fase 3
  // ═══════════════════════════════════════════════════════════════════════════
  ['edc', edcExecutor],
  ['mongo', mongodbExecutor],                                 // alias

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
  // PAYMENTS
  // ═══════════════════════════════════════════════════════════════════════════
  ['stripe', stripeExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // SECURITY / ANALYTICS
  // ═══════════════════════════════════════════════════════════════════════════
  ['cortex', cortexExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // CORE / GENERIC
  // ═══════════════════════════════════════════════════════════════════════════
  ['httprequest', httpRequestExecutor],
  ['http', httpRequestExecutor],                            // alias
  ['set', setExecutor],
  ['editfields', setExecutor],                              // alias
  ['code', codeExecutor],

  // ═══════════════════════════════════════════════════════════════════════════
  // CORE UTILITY NODES — no credentials, in-memory processing
  // ═══════════════════════════════════════════════════════════════════════════
  // Flow-Control
  ['if', ifExecutor],
  ['switch', switchExecutor],
  ['merge', mergeExecutor],
  ['wait', waitExecutor],
  ['stopanderror', stopAndErrorExecutor],
  ['stop', stopAndErrorExecutor],                           // alias
  ['splitinbatches', splitInBatchesExecutor],
  ['interval', intervalExecutor],
  ['intervaltrigger', intervalExecutor],                    // trigger alias
  // Transform
  ['sort', sortExecutor],
  ['limit', limitExecutor],
  ['aggregate', aggregateExecutor],
  ['summarize', summarizeExecutor],
  ['comparedatasets', compareDatasetsExecutor],
  ['aitransform', aiTransformExecutor],
  // Format / Conversion
  ['xml', xmlExecutor],
  ['markdown', markdownExecutor],
  ['html', htmlExecutor],
  ['htmlextract', htmlExecutor],                            // alias
  ['readpdf', readPdfExecutor],
  // Utility
  ['simulate', simulateExecutor],
  ['graphql', graphqlExecutor],
  ['readwritefile', readWriteFileExecutor],
  ['files', readWriteFileExecutor],                         // alias

  // ═══════════════════════════════════════════════════════════════════════════
  // IN-SUITE (Node platform nodes)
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

// ═══════════════════════════════════════════════════════════════════════════
// ACTION TYPE WRAPPER — lazy registration
// ═══════════════════════════════════════════════════════════════════════════
//
// `actionTypeWrapperExecutor` participa en un ciclo de imports vía
// `actiontype/index.ts` → `handshake/index.ts` → `delegate.ts` → registry.
// Si lo leemos al construir el Map literal (módulo init), Webpack ejecuta
// el getter del binding cuando `actionTypeWrapperExecutor` aún está en
// TDZ y todo el route module-init explota con `Cannot access 'bp' before
// initialization`. Lo registramos lazy en la primera consulta — para
// entonces, todos los módulos del ciclo ya finalizaron su evaluación.
//
let _actionTypeRegistered = false;
function ensureActionTypeRegistered(): void {
  if (_actionTypeRegistered) return;
  _actionTypeRegistered = true;
  executorMap.set('actiontype', actionTypeWrapperExecutor);
}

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
  ensureActionTypeRegistered();
  const key = resolveExecutorKey(nodeType);
  return executorMap.get(key);
}

/**
 * Check if an executor exists for a node type.
 */
export function hasExecutor(nodeType: string): boolean {
  ensureActionTypeRegistered();
  return executorMap.has(resolveExecutorKey(nodeType));
}

/**
 * Internal: resolve a raw node name to an executorMap key.
 * Uses the same normalization as normalizeNodeType but also
 * checks against the actual executorMap for trigger fallback.
 */
function resolveExecutorKey(rawName: string): string {
  if (!rawName) return '';

  // Action type nodes: `actiontype.<uuid>` → 'actiontype' wrapper.
  // Must match BEFORE the generic dot-split below, which would
  // otherwise take the uuid as the key.
  if (rawName.toLowerCase().startsWith('actiontype.')) return 'actiontype';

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
  ensureActionTypeRegistered();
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
 * Fase 8.7 — expose per-service `supportedContracts` for client-side
 * wizards (ConnectorPicker) so the default derived from operation can
 * be reconciled against what the service actually supports. Services
 * that don't declare `supportedContracts` are omitted (they use the
 * default set DEFAULT_SUPPORTED_CONTRACTS — handled client-side).
 */
export function listAllSupportedContracts(): Record<string, string[]> {
  ensureActionTypeRegistered();
  const out: Record<string, string[]> = {};
  for (const [name, executor] of executorMap.entries()) {
    if (executor.supportedContracts && executor.supportedContracts.length > 0) {
      out[name] = [...executor.supportedContracts];
    }
  }
  return out;
}

/**
 * Fase 8.8 — expose per-service `defaultContractPerOperation` maps for
 * client-side wizards. Takes precedence over the heuristic
 * deriveContractFromOperation when extracting actions.
 *
 * Services that don't declare the map are omitted; the client falls
 * back to the heuristic for those.
 */
export function listAllDefaultContracts(): Record<string, Record<string, string>> {
  ensureActionTypeRegistered();
  const out: Record<string, Record<string, string>> = {};
  for (const [name, executor] of executorMap.entries()) {
    const map = executor.defaultContractPerOperation;
    if (map && Object.keys(map).length > 0) {
      out[name] = { ...map };
    }
  }
  return out;
}

/**
 * Register a new executor at runtime (useful for plugins/dynamic loading).
 */
export function registerExecutor(name: string, executor: ServiceExecutor): void {
  executorMap.set(name.toLowerCase(), executor);
}
