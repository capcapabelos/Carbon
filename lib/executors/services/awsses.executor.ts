// lib/executors/services/awsses.executor.ts
// Install: npm install @aws-sdk/client-ses

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const awsSesExecutor: ServiceExecutor = {
  name: 'AWS SES',
  supportedOperations: [
    'email:send', 'email:sendTemplate',
    'template:create', 'template:delete', 'template:get', 'template:getAll',
    'customVerificationEmail:create', 'customVerificationEmail:delete',
    'customVerificationEmail:get', 'customVerificationEmail:getAll',
    'customVerificationEmail:send', 'customVerificationEmail:update',
  ],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    let SESClient: any, cmds: any;
    try {
      const sdk = await import('@aws-sdk/client-ses');
      SESClient = sdk.SESClient;
      cmds = sdk;
    } catch {
      return { success: false, error: 'Run: npm install @aws-sdk/client-ses' };
    }

    const client = awsClient(SESClient, credentials);
    const addFields = parameters.additionalFields || {};

    try {
      switch (opKey) {
        // ══════ EMAIL ══════
        case 'email:send': {
          const toAddrs = splitAddrs(parameters.toAddresses);
          const input: any = {
            Source: parameters.fromEmail,
            Destination: { ToAddresses: toAddrs },
            Message: {
              Subject: { Data: parameters.subject, Charset: 'UTF-8' },
              Body: parameters.isBodyHtml
                ? { Html: { Data: parameters.body, Charset: 'UTF-8' } }
                : { Text: { Data: parameters.body, Charset: 'UTF-8' } },
            },
          };
          if (addFields.ccAddresses) input.Destination.CcAddresses = splitAddrs(addFields.ccAddresses);
          if (addFields.bccAddresses) input.Destination.BccAddresses = splitAddrs(addFields.bccAddresses);
          if (addFields.replyToAddresses) input.ReplyToAddresses = splitAddrs(addFields.replyToAddresses);
          if (addFields.returnPath) input.ReturnPath = addFields.returnPath;
          if (addFields.configurationSetName) input.ConfigurationSetName = addFields.configurationSetName;
          if (addFields.sourceArn) input.SourceArn = addFields.sourceArn;
          if (addFields.returnPathArn) input.ReturnPathArn = addFields.returnPathArn;

          const data = await client.send(new cmds.SendEmailCommand(input));
          return { success: true, data: { messageId: data.MessageId } };
        }

        case 'email:sendTemplate': {
          const templateData: Record<string, string> = {};
          const tdValues = parameters.templateDataUi?.templateDataValues || [];
          for (const item of tdValues) { templateData[item.key] = item.value; }

          const input: any = {
            Source: parameters.fromEmail,
            Destination: { ToAddresses: splitAddrs(parameters.toAddresses) },
            Template: parameters.templateName,
            TemplateData: JSON.stringify(templateData),
          };
          if (addFields.ccAddresses) input.Destination.CcAddresses = splitAddrs(addFields.ccAddresses);
          if (addFields.bccAddresses) input.Destination.BccAddresses = splitAddrs(addFields.bccAddresses);
          if (addFields.replyToAddresses) input.ReplyToAddresses = splitAddrs(addFields.replyToAddresses);
          if (addFields.configurationSetName) input.ConfigurationSetName = addFields.configurationSetName;

          const data = await client.send(new cmds.SendTemplatedEmailCommand(input));
          return { success: true, data: { messageId: data.MessageId } };
        }

        // ══════ TEMPLATE ══════
        case 'template:create': {
          const tpl: any = { TemplateName: parameters.templateName };
          if (parameters.subjectPart) tpl.SubjectPart = parameters.subjectPart;
          if (parameters.htmlPart) tpl.HtmlPart = parameters.htmlPart;
          if (addFields.textPart) tpl.TextPart = addFields.textPart;
          await client.send(new cmds.CreateTemplateCommand({ Template: tpl }));
          return { success: true, data: { created: true, templateName: parameters.templateName } };
        }
        case 'template:get': {
          const data = await client.send(new cmds.GetTemplateCommand({ TemplateName: parameters.templateName }));
          return { success: true, data: data.Template };
        }
        case 'template:delete': {
          await client.send(new cmds.DeleteTemplateCommand({ TemplateName: parameters.templateName }));
          return { success: true, data: { deleted: true, templateName: parameters.templateName } };
        }
        case 'template:getAll': {
          const data = await client.send(new cmds.ListTemplatesCommand({
            MaxItems: parameters.returnAll ? 100 : (parameters.limit || 20),
          }));
          return { success: true, data: data.TemplatesMetadata || [] };
        }
        case 'template:update': {
          const f = parameters.updateFields || {};
          const tpl: any = { TemplateName: parameters.templateName };
          if (f.subjectPart) tpl.SubjectPart = f.subjectPart;
          if (f.htmlPart) tpl.HtmlPart = f.htmlPart;
          if (f.textPart) tpl.TextPart = f.textPart;
          await client.send(new cmds.UpdateTemplateCommand({ Template: tpl }));
          return { success: true, data: { updated: true, templateName: parameters.templateName } };
        }

        // ══════ CUSTOM VERIFICATION EMAIL ══════
        case 'customVerificationEmail:create': {
          await client.send(new cmds.CreateCustomVerificationEmailTemplateCommand({
            TemplateName: parameters.templateName,
            FromEmailAddress: parameters.fromEmailAddress,
            TemplateSubject: parameters.templateSubject,
            TemplateContent: parameters.templateContent || '',
            SuccessRedirectionURL: parameters.successRedirectionURL,
            FailureRedirectionURL: parameters.failureRedirectionURL,
          }));
          return { success: true, data: { created: true, templateName: parameters.templateName } };
        }
        case 'customVerificationEmail:get': {
          const data = await client.send(new cmds.GetCustomVerificationEmailTemplateCommand({
            TemplateName: parameters.templateName,
          }));
          return { success: true, data };
        }
        case 'customVerificationEmail:delete': {
          await client.send(new cmds.DeleteCustomVerificationEmailTemplateCommand({
            TemplateName: parameters.templateName,
          }));
          return { success: true, data: { deleted: true, templateName: parameters.templateName } };
        }
        case 'customVerificationEmail:getAll': {
          const data = await client.send(new cmds.ListCustomVerificationEmailTemplatesCommand({
            MaxResults: parameters.returnAll ? 50 : (parameters.limit || 20),
          }));
          return { success: true, data: data.CustomVerificationEmailTemplates || [] };
        }
        case 'customVerificationEmail:send': {
          const input: any = {
            EmailAddress: parameters.email,
            TemplateName: parameters.templateName,
          };
          if (addFields.configurationSetName) input.ConfigurationSetName = addFields.configurationSetName;
          const data = await client.send(new cmds.SendCustomVerificationEmailCommand(input));
          return { success: true, data: { messageId: data.MessageId } };
        }
        case 'customVerificationEmail:update': {
          const f = parameters.updateFields || {};
          const input: any = { TemplateName: parameters.templateName };
          if (f.fromEmailAddress) input.FromEmailAddress = f.fromEmailAddress;
          if (f.templateSubject) input.TemplateSubject = f.templateSubject;
          if (f.templateContent) input.TemplateContent = f.templateContent;
          if (f.successRedirectionURL) input.SuccessRedirectionURL = f.successRedirectionURL;
          if (f.failureRedirectionURL) input.FailureRedirectionURL = f.failureRedirectionURL;
          await client.send(new cmds.UpdateCustomVerificationEmailTemplateCommand(input));
          return { success: true, data: { updated: true, templateName: parameters.templateName } };
        }

        default:
          return { success: false, error: `SES: unsupported "${opKey}"` };
      }
    } catch (error: any) {
      return { success: false, error: `SES ${opKey}: ${error.name || ''} ${error.message}` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const sdk = await import('@aws-sdk/client-ses');
      const client = awsClient(sdk.SESClient, credentials);
      await client.send(new sdk.GetAccountSendingEnabledCommand({}));
      return { success: true };
    } catch (error: any) { return { success: false, error: error.message }; }
  },
};

function splitAddrs(s: string): string[] {
  return (s || '').split(',').map(a => a.trim()).filter(Boolean);
}

function awsClient(C: any, creds: ResolvedCredentials) {
  return new C({
    credentials: { accessKeyId: creds.accessKeyId || '', secretAccessKey: creds.secretAccessKey || '', ...(creds.sessionToken && { sessionToken: creds.sessionToken }) },
    region: creds.region || 'us-east-1',
  });
}
