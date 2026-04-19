// lib/nodes/service-utils.ts
// 🔥 Utilidades compartidas para servicios de nodos
// - SERVICE_ICON_MAP centralizado
// - Funciones de normalización de servicios
// - Usado por: NodePalette, N8nNodeRenderer, CredentialSelector, loader
// 🔧 v2.0: Fix AWS icon matching — keys con prefijo completo para match exacto

// ============================================================================
// SERVICE ICON MAP - FUENTE ÚNICA DE VERDAD
// ============================================================================

export const SERVICE_ICON_MAP: Record<string, string> = {
  // Video & Media
  'youtube': '/logos/youtube.png',
  'spotify': '/logos/spotify.svg',
  'twitch': '/logos/twitch.svg',
  'vimeo': '/logos/vimeo.svg',
  
  // Communication
  'whatsapp': '/logos/whatsapp.svg',
  'telegram': '/logos/telegram.svg',
  'discord': '/logos/discord.svg',
  'slack': '/logos/slack.png',
  'twilio': '/logos/twilio.png',
  'sendgrid': '/logos/sendgrid.png',
  'mailchimp': '/logos/mailchimp.svg',
  'intercom': '/logos/intercom.svg',
  'zendesk': '/logos/zendesk.svg',
  
  // Social
  'facebook': '/logos/facebook.svg',
  'twitter': '/logos/twitter.svg',
  'x': '/logos/twitter.svg',
  'instagram': '/logos/instagram.svg',
  'linkedin': '/logos/linkedin.svg',
  'tiktok': '/logos/tiktok.svg',
  'pinterest': '/logos/pinterest.svg',
  
  // Google Services
  'gmail': '/logos/gmail.svg',
  'googlecalendar': '/logos/calendar.svg',
  'calendar': '/logos/calendar.svg',
  'googledrive': '/logos/drive.svg',
  'googlesheets': '/logos/googlesheets.svg',
  'sheets': '/logos/googlesheets.svg',
  'googledocs': '/logos/google-docs.png',
  'docs': '/logos/google-docs.png',
  'googlebigquery': '/logos/googlebigquery.svg',
  'bigquery': '/logos/googlebigquery.svg',
  'google': '/logos/google.png',
  'firebase': '/logos/firebase.png',
  

  'outlook': '/logos/outlook.svg',
  'excel': '/logos/excel.svg',
  'onedrive': '/logos/onedrive.svg',
  'teams': '/logos/teams.svg',
  'microsoftteams': '/logos/teams.svg',
  'todo': '/logos/todo.svg',
  'microsofttodo': '/logos/todo.svg',
  'sharepoint': '/logos/microsoftsharepoint.svg',
  'microsoftsharepoint': '/logos/microsoftsharepoint.svg',
  'microsoftsql': '/logos/mssql.svg',
  'mssql': '/logos/mssql.svg',
  'microsoftentra': '/logos/microsoftentra.svg',
  'entra': '/logos/microsoftentra.svg',
  'microsoftdynamics': '/logos/microsoftdynamicsCrm.svg',
  'dynamics': '/logos/microsoftdynamicsCrm.svg',
  'graphsecurity': '/logos/microsoftgraph.svg',
  'microsoftgraph': '/logos/microsoftgraph.svg',
  'azure': '/logos/azure.svg',
  'azurestorage': '/logos/azureStorage.svg',
  'azurecosmos': '/logos/cosmos.png',
  'azurecosmosdb': '/logos/cosmos.png',
  'cosmos': '/logos/cosmos.png',
  'cosmosdb': '/logos/cosmos.png',
  
  // Databases
  'supabase': '/logos/supabase.svg',
  'postgres': '/logos/postgres.svg',
  'postgresql': '/logos/postgres.svg',
  'mongodb': '/logos/mongodb.svg',
  'redis': '/logos/redis.svg',
  'oracle': '/logos/oracle.svg',
  'snowflake': '/logos/snowflake.svg',
  'cockroachdb': '/logos/cockroachdb.svg',
  'neo4j': '/logos/neo4j.svg',
  'cassandra': '/logos/cassandra.svg',
  'elasticsearch': '/logos/elasticsearch.svg',
  'mysql': '/logos/mysql.svg',
  'dynamodb': '/logos/aws-dynamodb.svg',

  // AWS Services (keys con prefijo 'aws' completo para match exacto por longitud)
  'awscertificatemanager': '/logos/acm.svg',
  'acm': '/logos/acm.svg',
  'awscognito': '/logos/cognito.svg',
  'cognito': '/logos/cognito.svg',
  'awscomprehend': '/logos/comprehend.svg',
  'comprehend': '/logos/comprehend.svg',
  'awselb': '/logos/elb.svg',
  'elb': '/logos/elb.svg',
  'awsiam': '/logos/iam.svg',
  'iam': '/logos/iam.svg',
  'awslambda': '/logos/lambda.svg',
  'lambda': '/logos/lambda.svg',
  'awsrekognition': '/logos/rekognition.svg',
  'rekognition': '/logos/rekognition.svg',
  'awss3': '/logos/s3.svg',
  's3': '/logos/s3.svg',
  'awsses': '/logos/ses.svg',
  'ses': '/logos/ses.svg',
  'awssns': '/logos/sns.svg',
  'sns': '/logos/sns.svg',
  'awssqs': '/logos/sqs.svg',
  'sqs': '/logos/sqs.svg',
  'httprequest': '/logos/httprequest.dark.svg',
  'http': '/logos/httprequest.dark.svg',

  // Security / Threat Intel
  'cortex': '/logos/cortex.svg',

  
  // E-Commerce
  'woocommerce': '/logos/woocommerce.svg',
  'shopify': '/logos/shopify.svg',
  'stripe': '/logos/stripe.png',
  'paypal': '/logos/paypal.svg',
  'square': '/logos/square.svg',
  
  // Productivity
  'notion': '/logos/notion.png',
  'airtable': '/logos/airtable.svg',
  'trello': '/logos/trello.png',
  'asana': '/logos/asana.png',
  'todoist': '/logos/todoist.png',
  'clickup': '/logos/clickup.png',
  'monday': '/logos/monday.svg',
  'linear': '/logos/linear.svg',
  'basecamp': '/logos/basecamp.svg',
  
  // Development
  'github': '/logos/github.svg',
  'gitlab': '/logos/gitlab.svg',
  'bitbucket': '/logos/bitbucket.svg',
  'git': '/logos/git.svg',
  'jira': '/logos/jira.svg',
  'npm': '/logos/npm.svg',
  'docker': '/logos/docker.svg',
  'kubernetes': '/logos/kubernetes.svg',
  'jenkins': '/logos/jenkins.svg',
  'circleci': '/logos/circleci.svg',
  'vercel': '/logos/vercel.svg',
  'netlify': '/logos/netlify.svg',
  'heroku': '/logos/heroku.svg',
  'terraform': '/logos/terraform.svg',
  'sentry': '/logos/sentry.svg',
  'datadog': '/logos/datadog.svg',
  'grafana': '/logos/grafana.svg',
  
  // AI
  'openai': '/logos/openai.png',
  'gpt': '/logos/openai.png',
  'chatgpt': '/logos/openai.png',
  'anthropic': '/logos/anthropic.png',
  'claude': '/logos/anthropic.png',

  // CRM & Sales
  'hubspot': '/logos/hubspot.svg',
  'salesforce': '/logos/salesforce.svg',
  'pipedrive': '/logos/pipedrive.svg',
  'zoho': '/logos/zoho.svg',
  
  // Cloud Storage
  'dropbox': '/logos/dropbox.svg',
  'box': '/logos/box.png',
  
  // Integration & Automation
  'webhook': '/logos/webhook.png',
  'api': '/logos/api.png',
  'n8n': '/logos/n8n.svg',
  
  // Scheduling
  'cron': '/logos/clock.png',
  'schedule': '/logos/clock.png',
  'calendly': '/logos/calendly.svg',
  'zoom': '/logos/zoom.svg',
  
  // Code
  'code': '/logos/code.png',
  'javascript': '/logos/javascript.png',
  'python': '/logos/python.png',
  
  // Messaging & Queues
  'kafka': '/logos/kafka.svg',
  'rabbitmq': '/logos/rabbitmq.svg',
  'activemq': '/logos/activemq.svg',
  'nats': '/logos/nats.svg',
  
  // Analytics
  'segment': '/logos/segment.svg',
  'mixpanel': '/logos/mixpanel.svg',
  'amplitude': '/logos/amplitude.svg',
  'looker': '/logos/looker.svg',
  'tableau': '/logos/tableau.svg',
  'powerbi': '/logos/powerbi.svg',
  'metabase': '/logos/metabase.svg',
  
  // Forms & Surveys
  'typeform': '/logos/typeform.svg',
  'surveymonkey': '/logos/surveymonkey.svg',
  
  // Design
  'figma': '/logos/figma.svg',
  'miro': '/logos/miro.svg',
  
  // CMS
  'webflow': '/logos/webflow.svg',
  'wordpress': '/logos/wordpress.svg',
  'contentful': '/logos/contentful.svg',
  'sanity': '/logos/sanity.svg',
  'strapi': '/logos/strapi.svg',
  
  // Finance
  'quickbooks': '/logos/quickbooks.svg',
  'xero': '/logos/xero.svg',
  
  // Email
  'email': '/logos/email.png',
  'mail': '/logos/email.png',
  'imap': '/logos/email.png',
  'smtp': '/logos/email.png',
  
  // Cloud Providers
  'aws': '/logos/aws.svg',
  'awsdynamodb': '/logos/aws-dynamodb.svg',
  'cloudflare': '/logos/cloudflare.svg',
  'digitalocean': '/logos/digitalocean.svg',
  
  // ============ Helper/Utility Nodes ============
  // Data Transformation
  'editfields': '/logos/n8n-set.svg',
  'function': '/logos/javascript.png',
  'functionitem': '/logos/javascript.png',
  
  // Flow Control
  'if': '/logos/n8n-if.svg',
  'switch': '/logos/n8n-switch.svg',
  'merge': '/logos/n8n-merge.svg',
  'splitinbatches': '/logos/n8n-split.svg',
  'loop': '/logos/n8n-loop.svg',
  'wait': '/logos/clock.png',
  'noop': '/logos/n8n-noop.svg',
  'executeworkflow': '/logos/n8n.svg',
  'respondtowebhook': '/logos/webhook.png',
  
  // Data Operations
  'filter': '/logos/n8n-filter.svg',
  'sort': '/logos/n8n-sort.svg',
  'limit': '/logos/n8n-limit.svg',
  'aggregate': '/logos/n8n-aggregate.svg',
  'removeduplicates': '/logos/n8n-dedupe.svg',
  'itemlists': '/logos/n8n-itemlists.svg',
  'summarize': '/logos/n8n-summarize.svg',
  'comparedatasets': '/logos/n8n-compare.svg',
  
  // Format Conversion
  'html': '/logos/html.svg',
  'markdown': '/logos/markdown.svg',
  'xml': '/logos/xml.svg',
  'converttofile': '/logos/file.svg',
  'extractfromfile': '/logos/file.svg',
  'spreadsheetfile': '/logos/spreadsheet.svg',
  'readpdf': '/logos/pdf.svg',
  
  // Text/String
  'crypto': '/logos/crypto.svg',
  'datetime': '/logos/clock.png',
  
  
  // Debug
  'stickynote': '/logos/n8n-note.svg',
  'debug': '/logos/n8n-debug.svg',
};

// Keywords ordenadas por longitud (más largas primero para match más específico)
export const SERVICE_KEYWORDS = Object.keys(SERVICE_ICON_MAP).sort((a, b) => b.length - a.length);

// ============================================================================
// SERVICE ALIASES - Para normalización desde nombres de nodos
// ============================================================================

export const SERVICE_ALIASES: Record<string, string> = {
  // Microsoft
  'microsoftteams': 'teams',
  'microsofttodo': 'todo',
  'microsoftsharepoint': 'sharepoint',
  'microsoftsql': 'mssql',
  'microsoftentra': 'entra',
  'microsoftdynamics': 'dynamics',
  'microsoftgraph': 'graphsecurity',
  'microsoftexcel': 'excel',
  'microsoftonedrive': 'onedrive',
  'microsoftoutlook': 'outlook',
  
  // Google
  'googlesheets': 'sheets',
  'googlebigquery': 'bigquery',
  'googlecalendar': 'calendar',
  'googledrive': 'googledrive',
  'googledocs': 'docs',
  
  // Others
  'postgresql': 'postgres',
  'chatgpt': 'openai',
  'gpt': 'openai',
};

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Normaliza un nombre de servicio eliminando prefijos, sufijos y caracteres especiales
 */
export function normalizeServiceName(name: string): string {
  if (!name) return '';
  
  // Eliminar prefijo n8n si existe
  if (name.includes('.')) {
    const parts = name.split('.');
    name = parts[parts.length - 1];
  }
  
  // Eliminar sufijos comunes
  name = name
    .replace(/Trigger$/i, '')
    .replace(/Node$/i, '')
    .replace(/Action$/i, '')
    .replace(/Api$/i, '')
    .replace(/OAuth2$/i, '')
    .replace(/Credentials$/i, '');
  
  // Normalizar a lowercase sin caracteres especiales
  return name.toLowerCase().replace(/[\s\-_]/g, '');
}

/**
 * Extrae el nombre del servicio desde el nombre de un nodo
 * Busca coincidencias en SERVICE_KEYWORDS
 */
export function extractServiceFromNodeName(nodeName: string): string | null {
  if (!nodeName) return null;
  
  const normalized = normalizeServiceName(nodeName);
  
  // Primero verificar aliases
  if (SERVICE_ALIASES[normalized]) {
    return SERVICE_ALIASES[normalized];
  }
  
  // Buscar en keywords (ordenadas por longitud, más específicas primero)
  for (const service of SERVICE_KEYWORDS) {
    if (normalized.includes(service)) {
      return service;
    }
  }
  
  return null;
}

/**
 * Obtiene la URL del icono para un nodo dado su nombre
 */
export function getServiceIconUrl(nodeName: string): string | null {
  const service = extractServiceFromNodeName(nodeName);
  if (service && SERVICE_ICON_MAP[service]) {
    return SERVICE_ICON_MAP[service];
  }
  return null;
}

/**
 * Obtiene el nombre legible del servicio
 */
export function getServiceDisplayName(nodeName: string): string {
  const service = extractServiceFromNodeName(nodeName);
  if (!service) {
    // Fallback: usar el nombre del nodo limpio
    return normalizeServiceName(nodeName)
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/^./, str => str.toUpperCase());
  }
  
  // Capitalizar y formatear
  return service
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, str => str.toUpperCase());
}

/**
 * Verifica si un nodo es de un servicio específico
 */
export function isServiceNode(nodeName: string, service: string): boolean {
  const extracted = extractServiceFromNodeName(nodeName);
  if (!extracted) return false;
  
  const normalizedTarget = service.toLowerCase().replace(/[\s\-_]/g, '');
  return extracted === normalizedTarget || SERVICE_ALIASES[extracted] === normalizedTarget;
}

// ============================================================================
// CREDENTIAL HELPERS
// ============================================================================

/**
 * Infiere el tipo de autenticación desde el nombre de la credencial
 */
export function inferAuthType(credentialName: string): string {
  const lower = credentialName.toLowerCase();
  
  if (lower.includes('oauth2')) return 'oauth2';
  if (lower.includes('oauth')) return 'oauth';
  if (lower.includes('bot')) return 'bot';
  if (lower.includes('webhook')) return 'webhook';
  if (lower.includes('token')) return 'token';
  if (lower.includes('key')) return 'apiKey';
  if (lower.includes('password')) return 'password';
  if (lower.includes('pat')) return 'pat'; // Personal Access Token
  if (lower.includes('sharedkey')) return 'sharedKey';
  if (lower.includes('sql')) return 'sqlAuth';
  
  return 'api';
}

/**
 * Infiere el nombre del servicio desde el nombre de la credencial
 */
export function inferServiceFromCredential(credentialName: string): string {
  // Normalizar quitando sufijos comunes de credenciales
  let name = credentialName
    .replace(/OAuth2Api$/i, '')
    .replace(/Api$/i, '')
    .replace(/Credentials$/i, '')
    .replace(/OAuth2$/i, '')
    .replace(/Token$/i, '')
    .replace(/Key$/i, '');
  
  return normalizeServiceName(name);
}
