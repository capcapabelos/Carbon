// lib/nodes/index.ts
// v18.0: Unified registry — 97 external + 8 in-suite = 105 nodes
// 🔥 +Merge, +Switch, +Wait, +HTML, +AI Transform
// 🔥 +HTTP Request, +AWS Lambda, +AWS SNS, +AWS SNS Trigger, +AWS Certificate Manager,
//    +AWS Cognito, +AWS Comprehend, +AWS ELB, +AWS IAM, +AWS Rekognition, +AWS S3, +AWS SES, +AWS SQS
// 🆕 +ActiveCampaign, +Affinity, +AffinityTrigger, +AgileCRM, +Copper, +CopperTrigger,
//    +Freshdesk, +MondayCom, +Salesmate, +Zendesk, +ZendeskTrigger

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// ── Types ──
export type {
  INodeTypeDescription,
  INodeProperties as INodeProperty,
  INodePropertyOptions as INodePropertyOption,
  INodePropertyTypeOptions,
  INodeCredentialDescription,
  INodeInputConfiguration,
  INodeOutputConfiguration,
  TriggerPanelDefinition as ITriggerPanelConfig,
  IDisplayOptions,
  NodePropertyTypes as NodePropertyType,
  NodeConnectionType as ConnectionType,
} from '@/lib/canvas/types/index';

export { isTriggerNode, isExpressionString, getCurrentNodeVersion } from '@/lib/canvas/types/index';
export { NodeRegistry, NodeRegistry as NodeDefinitionRegistry } from '@/lib/canvas/registry';

// ── External node exports (unchanged) ──
export { discordNode } from './discord';
export { gitNode } from './git/Git.node';
export { githubNode } from './github/Github.node';
export { gitlabNode } from './gitlab/Gitlab.node';
export { googleCalendarNode } from './googleCalendar/GoogleCalendar.node';
export { dropboxNode } from './dropbox/Dropbox.node';
export { googleSheetsNode, googleSheetsTriggerNode } from './googlesheets';
export { telegramNode, telegramTriggerNode } from './telegram';
export { whatsappNode, whatsappTriggerNode } from './whatsapp';
export { supabaseNode } from './supabase';
export { youtubeNode } from './youtube';
export { workflowTriggerNode } from './workflowTrigger';
export { airtableNode, airtableTriggerNode } from './airtable';
export { shopifyNode, shopifyTriggerNode } from './shopify';
export { kafkaNode, kafkaTriggerNode } from './kafka';
export { oracleSqlNode } from './oracle';
export { redisNode } from './redis';
export { manualTriggerNode } from './manualTrigger';
export { postgresNode, postgresTriggerNode } from './postgres';
export { jiraNode, jiraTriggerNode } from './jira';
export { scheduleTriggerNode } from './scheduleTrigger';
export { linearNode, linearTriggerNode } from './linear';
export { mailchimpNode, mailchimpTriggerNode } from './mailchimp';

export { wooCommerceNode, wooCommerceTriggerNode } from './woocommerce';
export { googleBigQueryNode } from './googlebigquery';
export { webhookNode } from './webhook';
export { setNode } from './set';
export { npmNode } from './npm';
export { functionNode } from './function';
export { functionItemNode } from './functionItem';
export { n8nNode } from './n8n';
export { mergeNode } from './merge';
export { switchNode } from './switch';
export { waitNode } from './wait';
export { htmlNode } from './html';
export { aiTransformNode } from './aiTransform';
export { azureStorageNode } from './azure';
export { microsoftDynamicsCrmNode } from './dynamics';
export { microsoftEntraNode } from './entra';
export { microsoftExcelNode } from './excel';
export { microsoftGraphSecurityNode } from './graphSecurity';
export { microsoftOneDriveNode, microsoftOneDriveTriggerNode } from './onedrive';
export { microsoftOutlookNode, microsoftOutlookTriggerNode } from './outlook';
export { microsoftSharePointNode } from './microsoft-sharepoint';
export { microsoftSqlNode } from './microsoft-sql';
export { microsoftTeamsNode, microsoftTeamsTriggerNode } from './microsoft-teams';
export { microsoftToDoNode } from './microsoft-todo';
export { codeNode } from './code';
// langChainCodeNode removed — consolidated into Code node
export { mySqlNode } from './mysql';
export { awsDynamoDbNode } from './dynamodb';
export { hubspotNode, hubspotTriggerNode } from './hubspot';
export { salesforceNode, salesforceTriggerNode } from './salesforce';
export { quickBooksNode } from './quickbooks';
// 🔥 NEW: Cortex, MongoDB, Stripe
export { cortexNode } from './cortex';
export { mongoDbNode } from './mongodb';
export { stripeNode } from './stripe';

// 🆕 CRM Services
export { activeCampaignNode, activeCampaignTriggerNode } from './activeCampaign';
export { affinityNode, affinityTriggerNode } from './affinity';
export { agileCrmNode } from './agileCrm';
export { copperNode, copperTriggerNode } from './copper';
export { freshdeskNode } from './freshdesk';
export { mondayComNode } from './mondayCom';
export { salesmateNode } from './salesmate';
export { zendeskNode, zendeskTriggerNode } from './zendesk';

// 🔥 NEW: HTTP Request
export { httpRequestNode } from './http/HttpRequest.node';

// 🔥 NEW: AWS nodes
export { awsLambdaNode } from './aws/lambda/AwsLambda.node';
export { awsSnsNode } from './aws/sns/AwsSns.node';
export { awsSnsTriggerNode } from './aws/sns/AwsSnsTrigger.node';
export { awsCertificateManagerNode } from './aws/certificateManager/AwsCertificateManager.node';
export { awsCognitoNode } from './aws/cognito/AwsCognito.node';
export { awsComprehendNode } from './aws/comprehend/AwsComprehend.node';
export { awsElbNode } from './aws/elb/AwsElb.node';
export { awsIamNode } from './aws/iam/AwsIam.node';
export { awsRekognitionNode } from './aws/rekognition/AwsRekognition.node';
export { awsS3Node } from './aws/s3/AwsS3.node';
export { awsSesNode } from './aws/ses/AwsSes.node';
export { awsSqsNode } from './aws/sqs/AwsSqs.node';

// ── In-Suite node exports ──
export {
  ontologyManagerNode, objectOperationsNode, linkOperationsNode,
  twinQueryNode, datasetPipelineNode, trainingPipelineNode,
  projectFilesNode, alertReportNode,
  inSuiteNodes, IN_SUITE_NODE_NAMES, inSuiteNodesByName,
} from './insuite';

// ── Credentials ──
export * from './credentials';

// ── App nodes array (imports for construction) ──
import { discordNode } from './discord';
import { gitNode } from './git/Git.node';
import { githubNode } from './github/Github.node';
import { gitlabNode } from './gitlab/Gitlab.node';
import { googleCalendarNode } from './googleCalendar/GoogleCalendar.node';
import { dropboxNode } from './dropbox/Dropbox.node';
import { googleSheetsNode, googleSheetsTriggerNode } from './googlesheets';
import { telegramNode, telegramTriggerNode } from './telegram';
import { whatsappNode, whatsappTriggerNode } from './whatsapp';
import { supabaseNode } from './supabase';
import { youtubeNode } from './youtube';
import { workflowTriggerNode } from './workflowTrigger';
import { airtableNode, airtableTriggerNode } from './airtable';
import { shopifyNode, shopifyTriggerNode } from './shopify';
import { kafkaNode, kafkaTriggerNode } from './kafka';
import { oracleSqlNode } from './oracle';
import { redisNode } from './redis';
import { manualTriggerNode } from './manualTrigger';
import { postgresNode, postgresTriggerNode } from './postgres';
import { jiraNode, jiraTriggerNode } from './jira';
import { scheduleTriggerNode } from './scheduleTrigger';
import { linearNode, linearTriggerNode } from './linear';
import { mailchimpNode, mailchimpTriggerNode } from './mailchimp';

import { wooCommerceNode, wooCommerceTriggerNode } from './woocommerce';
import { googleBigQueryNode } from './googlebigquery';
import { webhookNode } from './webhook';
import { setNode } from './set';
import { npmNode } from './npm';
import { functionNode } from './function';
import { functionItemNode } from './functionItem';
import { n8nNode } from './n8n';
import { mergeNode } from './merge';
import { switchNode } from './switch';
import { waitNode } from './wait';
import { htmlNode } from './html';
import { aiTransformNode } from './aiTransform';
import { azureStorageNode } from './azure';
import { microsoftDynamicsCrmNode } from './dynamics';
import { microsoftEntraNode } from './entra';
import { microsoftExcelNode } from './excel';
import { microsoftGraphSecurityNode } from './graphSecurity';
import { microsoftOneDriveNode, microsoftOneDriveTriggerNode } from './onedrive';
import { microsoftOutlookNode, microsoftOutlookTriggerNode } from './outlook';
import { microsoftSharePointNode } from './microsoft-sharepoint';
import { microsoftSqlNode } from './microsoft-sql';
import { microsoftTeamsNode, microsoftTeamsTriggerNode } from './microsoft-teams';
import { microsoftToDoNode } from './microsoft-todo';
import { codeNode } from './code';
// langChainCodeNode removed
import { mySqlNode } from './mysql';
import { awsDynamoDbNode } from './dynamodb';
import { hubspotNode, hubspotTriggerNode } from './hubspot';
import { salesforceNode, salesforceTriggerNode } from './salesforce';
import { quickBooksNode } from './quickbooks';
import {
  inSuiteNodes,
  ontologyManagerNode, objectOperationsNode, linkOperationsNode,
  twinQueryNode, datasetPipelineNode, trainingPipelineNode,
  projectFilesNode, alertReportNode,
} from './insuite';

// 🔥 NEW: Cortex, MongoDB, Stripe
import { cortexNode } from './cortex';
import { mongoDbNode } from './mongodb';
import { stripeNode } from './stripe';

// 🆕 CRM Services imports
import { activeCampaignNode, activeCampaignTriggerNode } from './activeCampaign';
import { affinityNode, affinityTriggerNode } from './affinity';
import { agileCrmNode } from './agileCrm';
import { copperNode, copperTriggerNode } from './copper';
import { freshdeskNode } from './freshdesk';
import { mondayComNode } from './mondayCom';
import { salesmateNode } from './salesmate';
import { zendeskNode, zendeskTriggerNode } from './zendesk';

// 🔥 NEW imports
import { httpRequestNode } from './http/HttpRequest.node';
import { awsLambdaNode } from './aws/lambda/AwsLambda.node';
import { awsSnsNode } from './aws/sns/AwsSns.node';
import { awsSnsTriggerNode } from './aws/sns/AwsSnsTrigger.node';
import { awsCertificateManagerNode } from './aws/certificateManager/AwsCertificateManager.node';
import { awsCognitoNode } from './aws/cognito/AwsCognito.node';
import { awsComprehendNode } from './aws/comprehend/AwsComprehend.node';
import { awsElbNode } from './aws/elb/AwsElb.node';
import { awsIamNode } from './aws/iam/AwsIam.node';
import { awsRekognitionNode } from './aws/rekognition/AwsRekognition.node';
import { awsS3Node } from './aws/s3/AwsS3.node';
import { awsSesNode } from './aws/ses/AwsSes.node';
import { awsSqsNode } from './aws/sqs/AwsSqs.node';

/** External app nodes (97) */
export const appNodes: INodeTypeDescription[] = [
  discordNode,
  telegramNode, telegramTriggerNode,
  whatsappNode, whatsappTriggerNode,
  microsoftTeamsNode, microsoftTeamsTriggerNode,
  gitNode, githubNode, gitlabNode,
  kafkaNode, kafkaTriggerNode,
  postgresNode, postgresTriggerNode,
  jiraNode, jiraTriggerNode,
  npmNode, functionNode, functionItemNode, n8nNode,
  mergeNode, switchNode, waitNode, htmlNode, aiTransformNode,
  codeNode,
  googleCalendarNode,
  linearNode, linearTriggerNode,
  microsoftExcelNode,
  microsoftOutlookNode, microsoftOutlookTriggerNode,
  microsoftEntraNode, microsoftDynamicsCrmNode,
  microsoftGraphSecurityNode, microsoftToDoNode,
  dropboxNode,
  googleSheetsNode, googleSheetsTriggerNode,
  supabaseNode,
  airtableNode, airtableTriggerNode,
  oracleSqlNode,
  redisNode,
  googleBigQueryNode,
  azureStorageNode,
  microsoftOneDriveNode, microsoftOneDriveTriggerNode,
  microsoftSharePointNode, microsoftSqlNode,
  mySqlNode, awsDynamoDbNode,
  youtubeNode,
  mailchimpNode, mailchimpTriggerNode,
  shopifyNode, shopifyTriggerNode,
  wooCommerceNode, wooCommerceTriggerNode,
  hubspotNode, hubspotTriggerNode,
  salesforceNode, salesforceTriggerNode,
  quickBooksNode,
  workflowTriggerNode, manualTriggerNode,
  scheduleTriggerNode,
  webhookNode, setNode,
  // 🔥 NEW: Cortex, MongoDB, Stripe (3)
  cortexNode,
  mongoDbNode,
  stripeNode,
  // 🔥 NEW: HTTP Request (1)
  httpRequestNode,
  // 🔥 NEW: AWS nodes (12)
  awsLambdaNode,
  awsSnsNode, awsSnsTriggerNode,
  awsCertificateManagerNode,
  awsCognitoNode,
  awsComprehendNode,
  awsElbNode,
  awsIamNode,
  awsRekognitionNode,
  awsS3Node,
  awsSesNode,
  awsSqsNode,
  // 🆕 CRM Services (11)
  activeCampaignNode, activeCampaignTriggerNode,
  affinityNode, affinityTriggerNode,
  agileCrmNode,
  copperNode, copperTriggerNode,
  freshdeskNode,
  mondayComNode,
  salesmateNode,
  zendeskNode, zendeskTriggerNode,
];

/** ALL nodes — external + in-suite (105) */
export const allNodes: INodeTypeDescription[] = [...appNodes, ...inSuiteNodes];

/** Lookup maps */
export const appNodesByName: Record<string, INodeTypeDescription> = Object.fromEntries(appNodes.map(n => [n.name, n]));
export const allNodesByName: Record<string, INodeTypeDescription> = Object.fromEntries(allNodes.map(n => [n.name, n]));
export const appNodeNames = appNodes.map(n => n.name);
export const allNodeNames = allNodes.map(n => n.name);

export function isAppNode(name: string): boolean { return appNodeNames.includes(name); }
export function getAppNode(name: string): INodeTypeDescription | undefined { return appNodesByName[name]; }
export function getNode(name: string): INodeTypeDescription | undefined { return allNodesByName[name]; }

export const appNodesStats = {
  total: appNodes.length,
  withCredentials: appNodes.filter(n => n.credentials && n.credentials.length > 0).length,
  byCategory: appNodes.reduce((acc, node) => {
    const category = node.codex?.categories?.[0] || 'other';
    acc[category] = (acc[category] || 0) + 1;
    return acc;
  }, {} as Record<string, number>),
};
