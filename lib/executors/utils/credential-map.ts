// lib/executors/utils/credential-map.ts
// ============================================================================
// Maps normalized executor names → getUserCredentials(serviceType, credentialType)
// ============================================================================
//
// SOURCE OF TRUTH:
//   • Credential classes   → lib/nodes/credentials/registry.ts  (ALL_CREDENTIALS[])
//   • Service type mapping → lib/nodes/credentials/types.ts     (SERVICE_PREFIXES)
//   • Exports / re-exports → lib/nodes/credentials/index.ts
//
// ============================================================================

export interface CredentialMapping {
  /** Service type key in user_credentials table (matches SERVICE_PREFIXES in types.ts) */
  serviceType: string;
  /** Default credential type (the `name` property from the credential class) */
  credentialType?: string;
  /** Alternative credential types the user might have configured */
  alternativeTypes?: string[];
}

/**
 * Maps normalized executor name → credential lookup params.
 *
 * The key is the normalized name (output of normalizeNodeType).
 *
 * If an executor is not in this map, we fall back to using
 * the normalized name as the serviceType with no credentialType filter.
 *
 * HOW TO FIND THE CORRECT VALUES:
 *
 *   credentialType → the `name` property from the credential CLASS:
 *     class AirtableTokenApi { name = 'airtableTokenApi' }
 *
 *   serviceType → SERVICE_PREFIXES in types.ts / how getUserCredentials
 *     stores it in Supabase.
 *
 *   alternativeTypes → sibling credential classes in registry.ts for the same service.
 */
export const CREDENTIAL_MAP: Record<string, CredentialMapping> = {

  // ── Discord ── (registry: DiscordBotApi, DiscordOAuth2Api, DiscordWebhookApi)
  discord: {
    serviceType: 'discord',
    credentialType: 'discordBotApi',
    alternativeTypes: ['discordOAuth2Api', 'discordWebhookApi'],
  },

  // ── Git ── (registry: GitPassword)
  git: {
    serviceType: 'git',
    credentialType: 'gitPassword',
  },

  // ── GitHub ── (registry: GithubApi)
  github: {
    serviceType: 'github',
    credentialType: 'githubApi',
  },

  // ── GitLab ── (registry: GitlabApi)
  gitlab: {
    serviceType: 'gitlab',
    credentialType: 'gitlabApi',
  },

  // ── Google Calendar ── (registry: GoogleCalendarOAuth2Api)
  googlecalendar: {
    serviceType: 'googlecalendar',
    credentialType: 'googleCalendarOAuth2Api',
  },

  // ── Google Sheets ── (registry: GoogleSheetsOAuth2Api)
  googlesheets: {
    serviceType: 'googlesheets',
    credentialType: 'googleSheetsOAuth2Api',
  },
  googlesheetstrigger: {
  serviceType: 'googlesheets',
  credentialType: 'googleSheetsOAuth2Api',  
},

  // ── Google BigQuery ── (registry: GoogleBigQueryOAuth2Api)
  googlebigquery: {
    serviceType: 'googlebigquery',
    credentialType: 'googleBigQueryOAuth2Api',
  },

  // ── YouTube ── (registry: YouTubeOAuth2Api)
  youtube: {
    serviceType: 'youtube',
    credentialType: 'youTubeOAuth2Api',
  },

  // ── Dropbox ── (registry: DropboxApi, DropboxOAuth2Api)
  dropbox: {
    serviceType: 'dropbox',
    credentialType: 'dropboxOAuth2Api',
    alternativeTypes: ['dropboxApi'],
  },

  // ── Telegram ── (registry: TelegramApi)
  telegram: {
    serviceType: 'telegram',
    credentialType: 'telegramApi',
  },

  // ── WhatsApp ── (registry: WhatsAppApi, WhatsAppTriggerApi)
  whatsapp: {
    serviceType: 'whatsapp',
    credentialType: 'whatsAppApi',
    alternativeTypes: ['whatsAppTriggerApi'],
  },
  whatsapptrigger: {
    serviceType: 'whatsapp',
    credentialType: 'whatsAppTriggerApi',
    alternativeTypes: ['whatsAppApi'],
  },

  // ── Airtable ── (registry: AirtableTokenApi, AirtableOAuth2Api, AirtableApi)
  airtable: {
    serviceType: 'airtable',
    credentialType: 'airtableTokenApi',
    alternativeTypes: ['airtableOAuth2Api', 'airtableApi'],
  },

  // ── Linear ── (registry: LinearApi, LinearOAuth2Api)
  linear: {
    serviceType: 'linear',
    credentialType: 'linearApi',
    alternativeTypes: ['linearOAuth2Api'],
  },

  // ── Jira ── (registry: JiraSoftwareCloudApi, JiraSoftwareServerApi, JiraSoftwareServerPatApi)
  jira: {
    serviceType: 'jira',
    credentialType: 'jiraSoftwareCloudApi',
    alternativeTypes: ['jiraSoftwareServerApi', 'jiraSoftwareServerPatApi'],
  },
  jirasoftware: {
    serviceType: 'jira',
    credentialType: 'jiraSoftwareCloudApi',
    alternativeTypes: ['jiraSoftwareServerApi', 'jiraSoftwareServerPatApi'],
  },

  // ── Shopify ── (registry: ShopifyApi, ShopifyAccessTokenApi, ShopifyOAuth2Api)
  shopify: {
    serviceType: 'shopify',
    credentialType: 'shopifyAccessTokenApi',
    alternativeTypes: ['shopifyOAuth2Api', 'shopifyApi'],
  },

  // ── WooCommerce ── (registry: WooCommerceApi)
  woocommerce: {
    serviceType: 'woocommerce',
    credentialType: 'wooCommerceApi',
  },

  // ── Mailchimp ── (registry: MailchimpApi, MailchimpOAuth2Api)
  mailchimp: {
    serviceType: 'mailchimp',
    credentialType: 'mailchimpApi',
    alternativeTypes: ['mailchimpOAuth2Api'],
  },

  // ── HubSpot ── (registry: HubspotApi, HubspotAppToken)
  hubspot: {
  serviceType: 'hubspot',
  credentialType: 'hubspotApi',
  alternativeTypes: ['hubspotAppToken', 'hubspotOAuth2Api'],  // ← añadir OAuth2
},

hubspottrigger: {
  serviceType: 'hubspot',
  credentialType: 'hubspotDeveloperApi',
  alternativeTypes: ['hubspotApi', 'hubspotAppToken', 'hubspotOAuth2Api'],
},

  // ── Salesforce ── (registry: SalesforceOAuth2Api, SalesforceJwtApi)
  salesforce: {
    serviceType: 'salesforce',
    credentialType: 'salesforceOAuth2Api',
    alternativeTypes: ['salesforceJwtApi'],
  },

  // ── QuickBooks ── (registry: QuickBooksOAuth2Api)
  quickbooks: {
    serviceType: 'quickbooks',
    credentialType: 'quickBooksOAuth2Api',
  },

  // ── Stripe ──
  stripe: {
    serviceType: 'stripe',
    credentialType: 'stripeApi',
  },

  // ── Supabase ── (registry: SupabaseApi)
  supabase: {
    serviceType: 'supabase',
    credentialType: 'supabaseApi',
  },

  // ── S3 ── (registry: S3)
  s3: {
    serviceType: 's3',
    credentialType: 's3',
    alternativeTypes: ['aws', 'awsAssumeRole'],
  },
  awss3: {
    serviceType: 's3',
    credentialType: 's3',
    alternativeTypes: ['aws', 'awsAssumeRole'],
  },

  // ── EDC / Dataspaces ── credencial de PARTNER (counterparty):
  //   credentials_data = { counterPartyId, counterPartyAddress, protocol? }
  //   El endpoint de NUESTRO conector va por env (EDC_MANAGEMENT_URL/_API_KEY).
  edc: {
    serviceType: 'edc',
    credentialType: 'edcPartner',
  },

  // =========================================================================
  // DATABASES
  // =========================================================================

  // Postgres (registry: PostgresCredentials → name: 'postgres')
  postgres: {
    serviceType: 'postgres',
    credentialType: 'postgres',
  },

  // MySQL (registry: MySql → name: 'mySql')
  mysql: {
    serviceType: 'mysql',
    credentialType: 'mySql',
  },

  // Redis (registry: Redis → name: 'redis')
  redis: {
    serviceType: 'redis',
    credentialType: 'redis',
  },

  // ── MongoDB ──
  mongodb: {
    serviceType: 'mongodb',
    credentialType: 'mongoDb',
  },

  // Oracle (registry: OracleDBApi)
  oracle: {
    serviceType: 'oracle',
    credentialType: 'oracleDBApi',
  },
  oracledb: {
    serviceType: 'oracle',
    credentialType: 'oracleDBApi',
  },

  // Kafka (registry: Kafka → name: 'kafka')
  kafka: {
    serviceType: 'kafka',
    credentialType: 'kafka',
  },

  // =========================================================================
  // MICROSOFT SUITE
  // =========================================================================

  // Microsoft OneDrive (registry: MicrosoftOneDriveOAuth2Api)
  microsoftonedrive: {
    serviceType: 'onedrive',
    credentialType: 'microsoftOneDriveOAuth2Api',
  },

  // Microsoft Outlook (registry: MicrosoftOutlookOAuth2Api)
  microsoftoutlook: {
    serviceType: 'outlook',
    credentialType: 'microsoftOutlookOAuth2Api',
  },

  // Microsoft Excel (registry: MicrosoftExcelOAuth2Api)
  microsoftexcel: {
    serviceType: 'excel',
    credentialType: 'microsoftExcelOAuth2Api',
  },

  // Microsoft Teams (registry: MicrosoftTeamsOAuth2Api | SERVICE_PREFIXES: 'microsoftteams')
  microsoftteams: {
    serviceType: 'microsoftteams',
    credentialType: 'microsoftTeamsOAuth2Api',
  },

  // Microsoft To Do (registry: MicrosoftToDoOAuth2Api | SERVICE_PREFIXES: 'microsofttodo')
  microsofttodo: {
    serviceType: 'microsofttodo',
    credentialType: 'microsoftToDoOAuth2Api',
  },

  // Microsoft SharePoint (registry: MicrosoftSharePointOAuth2Api | SERVICE_PREFIXES: 'microsoftsharepoint')
  microsoftsharepoint: {
    serviceType: 'microsoftsharepoint',
    credentialType: 'microsoftSharePointOAuth2Api',
  },

  // Microsoft Entra ID (registry: MicrosoftEntraOAuth2Api | SERVICE_PREFIXES: 'entra')
  microsoftentra: {
    serviceType: 'entra',
    credentialType: 'microsoftEntraOAuth2Api',
  },

  // Microsoft Dynamics (registry: MicrosoftDynamicsOAuth2Api | SERVICE_PREFIXES: 'dynamics')
  microsoftdynamics: {
    serviceType: 'dynamics',
    credentialType: 'microsoftDynamicsOAuth2Api',
  },
  microsoftdynamicscrm: {
    serviceType: 'dynamics',
    credentialType: 'microsoftDynamicsOAuth2Api',
  },

  // Microsoft SQL (registry: MicrosoftSqlCredentials → name: 'microsoftSql' | SERVICE_PREFIXES: 'microsoftsql')
  microsoftsql: {
    serviceType: 'microsoftsql',
    credentialType: 'microsoftSql',
  },

  // Microsoft Graph Security (registry: MicrosoftGraphSecurityOAuth2Api | SERVICE_PREFIXES: 'graphsecurity')
  microsoftgraphsecurity: {
    serviceType: 'graphsecurity',
    credentialType: 'microsoftGraphSecurityOAuth2Api',
  },

  // Microsoft Base OAuth2 (registry: MicrosoftOAuth2Api — base class for all MS services)
  microsoftoauth2: {
    serviceType: 'microsoft',
    credentialType: 'microsoftOAuth2Api',
  },

  // =========================================================================
  // MICROSOFT AZURE  (registry: CosmosDbSharedKey + AzureMonitor)
  // =========================================================================

  microsoftazure: {
    serviceType: 'azure',
    credentialType: 'microsoftAzureMonitorOAuth2Api',
    alternativeTypes: ['microsoftAzureCosmosDbSharedKeyApi'],
  },
  microsoftazurecosmosdb: {
    serviceType: 'azure',
    credentialType: 'microsoftAzureCosmosDbSharedKeyApi',
  },
  microsoftazuremonitor: {
    serviceType: 'azure',
    credentialType: 'microsoftAzureMonitorOAuth2Api',
  },
  azurestorage: {
  serviceType: 'azurestorage',
  credentialType: 'azureStorageSharedKeyApi',
  alternativeTypes: ['azureStorageOAuth2Api'],
},

  // =========================================================================
  // AWS  (registry: Aws, AwsAssumeRole)
  // All AWS sub-services share the same credential types.
  // =========================================================================

  aws: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awscertificatemanager: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awscognito: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awscomprehend: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awselb: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awsdynamodb: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awslambda: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awsrekognition: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awsses: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awssns: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awssqs: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awstextract: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },
  awstranscribe: {
    serviceType: 'aws',
    credentialType: 'aws',
    alternativeTypes: ['awsAssumeRole'],
  },

  // ── Cortex ── (registry: CortexApi)
  cortex: {
    serviceType: 'cortex',
    credentialType: 'cortexApi',
  },

  // ── NPM ── (registry: NpmApi)
  npm: {
    serviceType: 'npm',
    credentialType: 'npmApi',
  },

  // ── n8n ── (registry: N8nApi)
  n8n: {
    serviceType: 'n8n',
    credentialType: 'n8nApi',
  },

  // ── HTTP Request ── (registry: HttpBearerAuth, HttpBasicAuth, HttpHeaderAuth, HttpQueryAuth, HttpDigestAuth)
  httprequest: {
    serviceType: 'http',
    credentialType: 'httpBearerAuth',
    alternativeTypes: ['httpBasicAuth', 'httpHeaderAuth', 'httpQueryAuth', 'httpDigestAuth'],
  },

  // ── Webhook ── (registry: HttpBasicAuth [webhook], HttpHeaderAuth [webhook], JwtAuth)
  webhook: {
    serviceType: 'webhook',
    credentialType: 'httpBasicAuth',
    alternativeTypes: ['httpHeaderAuth', 'jwtAuth'],
  },

  // =========================================================================
  // CRM SERVICES (new)
  // =========================================================================

  // ── ActiveCampaign ── (registry: ActiveCampaignApi)
  activecampaign: {
    serviceType: 'activecampaign',
    credentialType: 'activeCampaignApi',
  },
  activecampaigntrigger: {
    serviceType: 'activecampaign',
    credentialType: 'activeCampaignApi',
  },

  // ── Affinity ── (registry: AffinityApi)
  affinity: {
    serviceType: 'affinity',
    credentialType: 'affinityApi',
  },
  affinitytrigger: {
    serviceType: 'affinity',
    credentialType: 'affinityApi',
  },

  // ── AgileCRM ── (registry: AgileCrmApi)
  agilecrm: {
    serviceType: 'agilecrm',
    credentialType: 'agileCrmApi',
  },

  // ── Copper ── (registry: CopperApi)
  copper: {
    serviceType: 'copper',
    credentialType: 'copperApi',
  },
  coppertrigger: {
    serviceType: 'copper',
    credentialType: 'copperApi',
  },

  // ── Freshdesk ── (registry: FreshdeskApi)
  freshdesk: {
    serviceType: 'freshdesk',
    credentialType: 'freshdeskApi',
  },

  // ── Monday.com ── (registry: MondayComApi, MondayComOAuth2Api)
  mondaycom: {
    serviceType: 'mondaycom',
    credentialType: 'mondayComApi',
    alternativeTypes: ['mondayComOAuth2Api'],
  },

  // ── Salesmate ── (registry: SalesmateApi)
  salesmate: {
    serviceType: 'salesmate',
    credentialType: 'salesmateApi',
  },

  // ── Zendesk ── (registry: ZendeskApi, ZendeskOAuth2Api)
  zendesk: {
    serviceType: 'zendesk',
    credentialType: 'zendeskApi',
    alternativeTypes: ['zendeskOAuth2Api'],
  },
  zendesktrigger: {
    serviceType: 'zendesk',
    credentialType: 'zendeskApi',
    alternativeTypes: ['zendeskOAuth2Api'],
  },
};

/**
 * Resolve credential lookup params for an executor.
 * Falls back to using normalizedName as serviceType if not in the map.
 */
export function resolveCredentialMapping(normalizedName: string): CredentialMapping {
  return CREDENTIAL_MAP[normalizedName] || { serviceType: normalizedName };
}
