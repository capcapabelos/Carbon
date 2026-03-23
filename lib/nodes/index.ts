// lib/nodes/index.ts
// v17.0: Unified registry — 94 external + 8 in-suite = 102 nodes
// 🔥 +HTTP Request, +AWS Lambda, +AWS SNS, +AWS SNS Trigger, +AWS Certificate Manager,
//    +AWS Cognito, +AWS Comprehend, +AWS ELB, +AWS IAM, +AWS Rekognition, +AWS S3, +AWS SES, +AWS SQS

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
export { facebookGraphApiNode, facebookTriggerNode } from './facebook';
export { googleSheetsNode, googleSheetsTriggerNode } from './googlesheets';
export { telegramNode, telegramTriggerNode } from './telegram';
export { whatsappNode, whatsappTriggerNode } from './whatsapp';
export { supabaseNode } from './supabase';
export { youtubeNode } from './youtube';
export { notionNode, notionTriggerNode } from './notion';
export { workflowTriggerNode } from './workflowTrigger';
export { airtableNode, airtableTriggerNode } from './airtable';
export { gmailNode, gmailTriggerNode } from './gmail';
export { shopifyNode, shopifyTriggerNode } from './shopify';
export { kafkaNode, kafkaTriggerNode } from './kafka';
export { oracleSqlNode } from './oracle';
export { redisNode } from './redis';
export { slackNode, slackTriggerNode } from './slack';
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
export { boxNode, boxTriggerNode } from './box';
export { cloudflareNode } from './cloudflare';
export { hubspotNode, hubspotTriggerNode } from './hubspot';
export { salesforceNode, salesforceTriggerNode } from './salesforce';
export { quickBooksNode } from './quickbooks';
export { figmaTriggerNode } from './figma';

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
import { facebookGraphApiNode, facebookTriggerNode } from './facebook';
import { googleSheetsNode, googleSheetsTriggerNode } from './googlesheets';
import { telegramNode, telegramTriggerNode } from './telegram';
import { whatsappNode, whatsappTriggerNode } from './whatsapp';
import { supabaseNode } from './supabase';
import { youtubeNode } from './youtube';
import { notionNode, notionTriggerNode } from './notion';
import { workflowTriggerNode } from './workflowTrigger';
import { airtableNode, airtableTriggerNode } from './airtable';
import { gmailNode, gmailTriggerNode } from './gmail';
import { shopifyNode, shopifyTriggerNode } from './shopify';
import { kafkaNode, kafkaTriggerNode } from './kafka';
import { oracleSqlNode } from './oracle';
import { redisNode } from './redis';
import { slackNode, slackTriggerNode } from './slack';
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
import { boxNode, boxTriggerNode } from './box';
import { cloudflareNode } from './cloudflare';
import { hubspotNode, hubspotTriggerNode } from './hubspot';
import { salesforceNode, salesforceTriggerNode } from './salesforce';
import { quickBooksNode } from './quickbooks';
import { figmaTriggerNode } from './figma';
import {
  inSuiteNodes,
  ontologyManagerNode, objectOperationsNode, linkOperationsNode,
  twinQueryNode, datasetPipelineNode, trainingPipelineNode,
  projectFilesNode, alertReportNode,
} from './insuite';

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

/** External app nodes (94) */
export const appNodes: INodeTypeDescription[] = [
  discordNode,
  telegramNode, telegramTriggerNode,
  whatsappNode, whatsappTriggerNode,
  gmailNode, gmailTriggerNode,
  slackNode, slackTriggerNode,
  microsoftTeamsNode, microsoftTeamsTriggerNode,
  gitNode, githubNode, gitlabNode,
  kafkaNode, kafkaTriggerNode,
  postgresNode, postgresTriggerNode,
  jiraNode, jiraTriggerNode,
  npmNode, functionNode, functionItemNode, n8nNode,
  codeNode,
  googleCalendarNode,
  notionNode, notionTriggerNode,
  linearNode, linearTriggerNode,
  microsoftExcelNode,
  microsoftOutlookNode, microsoftOutlookTriggerNode,
  microsoftEntraNode, microsoftDynamicsCrmNode,
  microsoftGraphSecurityNode, microsoftToDoNode,
  figmaTriggerNode,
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
  boxNode, boxTriggerNode,
  cloudflareNode,
  facebookGraphApiNode, facebookTriggerNode,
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
];

/** ALL nodes — external + in-suite (102) */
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