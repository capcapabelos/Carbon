// lib/executors/services/awsses.executor.ts
// ============================================================================
// AWS SES Executor
// ============================================================================
// Install: npm install @aws-sdk/client-ses
//
// Pagination model:
//   Both list ops share `NextToken` semantics but — annoyingly —
//   use different field names for the per-request page-size cap:
//
//     ListTemplatesCommand                         → MaxItems   (≤100)
//     ListCustomVerificationEmailTemplatesCommand  → MaxResults (≤50)
//
//   We centralise both in `getSesListSpec()` and share one
//   `paginateSes()` generator between the sync `execute()` path
//   (for returnAll / limit) and the streaming path
//   (`streamBatches`).
// ============================================================================

import type {
  ServiceExecutor,
  ExecuteRequest,
  ExecuteResponse,
  ResolvedCredentials,
  StreamBatch,
} from '../types';

// Safety net — ≈10M templates at the highest per-page cap (100)
// before we bail out.  Real SES accounts are many orders of
// magnitude below this; the cap just guards against buggy tokens.
const MAX_PAGES = 100_000;

type SesPageSizeField = 'MaxItems' | 'MaxResults';

interface SesListSpec {
  CommandCtor: any;
  itemsField: 'TemplatesMetadata' | 'CustomVerificationEmailTemplates';
  pageSizeField: SesPageSizeField;
  /** AWS-imposed per-request cap for this specific command. */
  maxPageSize: number;
  defaultPageSize: number;
  /** Builds the base input (excluding pagination fields). */
  buildInput(params: Record<string, any>): Record<string, any>;
}

function getSesListSpec(opKey: string, cmds: any): SesListSpec | null {
  switch (opKey) {
    case 'template:getAll':
      return {
        CommandCtor: cmds.ListTemplatesCommand,
        itemsField: 'TemplatesMetadata',
        pageSizeField: 'MaxItems',
        maxPageSize: 100,
        defaultPageSize: 20,
        buildInput: () => ({}),
      };
    case 'customVerificationEmail:getAll':
      return {
        CommandCtor: cmds.ListCustomVerificationEmailTemplatesCommand,
        itemsField: 'CustomVerificationEmailTemplates',
        pageSizeField: 'MaxResults',
        maxPageSize: 50,
        defaultPageSize: 20,
        buildInput: () => ({}),
      };
    default:
      return null;
  }
}

/**
 * Shared NextToken-based pagination for SES list commands.
 *
 * Stops as soon as the response returns without a `NextToken` —
 * no separate "truncated" flag exists in SES v1 responses, so
 * presence/absence of the token IS the terminal signal.  Honors
 * AbortSignal via the AWS SDK v3 abortSignal middleware.
 */
async function* paginateSes(
  client: any,
  spec: SesListSpec,
  baseInput: Record<string, any>,
  pageSize: number,
  opts: { signal?: AbortSignal; maxPages?: number } = {},
): AsyncGenerator<{ items: any[]; pageIndex: number; hasMore: boolean }, void, void> {
  const clamped = Math.min(spec.maxPageSize, Math.max(1, pageSize));
  const maxPages = opts.maxPages ?? MAX_PAGES;

  let nextToken: string | undefined;
  let pageIndex = 0;

  while (pageIndex < maxPages) {
    if (opts.signal?.aborted) return;

    const input: Record<string, any> = {
      ...baseInput,
      [spec.pageSizeField]: clamped,
      ...(nextToken ? { NextToken: nextToken } : {}),
    };

    const res = await client.send(new spec.CommandCtor(input), { abortSignal: opts.signal });
    const items: any[] = res[spec.itemsField] || [];
    const responseNextToken: string | undefined = res.NextToken;
    const hasMore = Boolean(responseNextToken);

    yield { items, pageIndex, hasMore };

    if (!hasMore) return;
    nextToken = responseNextToken;
    pageIndex += 1;
  }
}

export const awsSesExecutor: ServiceExecutor = {
  name: 'AWS SES',
  supportedOperations: [
    'email:send', 'email:sendTemplate',
    'template:create', 'template:delete', 'template:get', 'template:getAll', 'template:update',
    'customVerificationEmail:create', 'customVerificationEmail:delete',
    'customVerificationEmail:get', 'customVerificationEmail:getAll',
    'customVerificationEmail:send', 'customVerificationEmail:update',
  ],

  // Fase 8.8 — SES revertido a governed-only tras recalibración.
  // Empresas con email transaccional serio usan SendGrid/Postmark/
  // Mailchimp/Customer.io — no SES directo. SES en producción real se
  // usa para notifications infra-level (CloudWatch alarms, signup
  // verification) donde governed cubre todo el valor: audit de cada
  // envío + versioning del template de params + kill-switch. El outbound
  // "OT → email transaccional reusable" existe pero es marginal —
  // componer con governed + canvas node params es suficiente.
  supportedContracts: ['governed'],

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
      // ── Unified list path for all getAll ops ───────────────────
      const listSpec = getSesListSpec(opKey, cmds);
      if (listSpec) {
        const baseInput = listSpec.buildInput(parameters);
        const returnAll = Boolean(parameters.returnAll);
        const requestedLimit = Number(parameters.limit) || listSpec.defaultPageSize;
        const pageSize = returnAll
          ? listSpec.maxPageSize
          : Math.min(listSpec.maxPageSize, Math.max(1, requestedLimit));

        const all: any[] = [];
        for await (const page of paginateSes(client, listSpec, baseInput, pageSize)) {
          all.push(...page.items);
          if (!returnAll && all.length >= requestedLimit) break;
        }

        const data = returnAll ? all : all.slice(0, requestedLimit);
        return {
          success: true,
          data,
          meta: {
            total: data.length,
            truncated: !returnAll && all.length >= requestedLimit,
          },
        };
      }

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

        // ══════ TEMPLATE (non-list) ══════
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
        case 'template:update': {
          const f = parameters.updateFields || {};
          const tpl: any = { TemplateName: parameters.templateName };
          if (f.subjectPart) tpl.SubjectPart = f.subjectPart;
          if (f.htmlPart) tpl.HtmlPart = f.htmlPart;
          if (f.textPart) tpl.TextPart = f.textPart;
          await client.send(new cmds.UpdateTemplateCommand({ Template: tpl }));
          return { success: true, data: { updated: true, templateName: parameters.templateName } };
        }

        // ══════ CUSTOM VERIFICATION EMAIL (non-list) ══════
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

  /**
   * Streaming contract — iterates `template:getAll` and
   * `customVerificationEmail:getAll` via SES's native `NextToken`.
   * Honors AbortSignal so the wrapper can cancel mid-flight.
   *
   * `pageSize` is clamped to the per-op AWS cap (100 for templates,
   * 50 for custom verification).  `total` is always `null` — SES
   * exposes no cheap count primitive.
   */
  async *streamBatches(request: ExecuteRequest, opts) {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    const sdk = await import('@aws-sdk/client-ses');
    const spec = getSesListSpec(opKey, sdk);
    if (!spec) {
      throw new Error(`SES streamBatches does not support ${opKey}`);
    }

    const client = awsClient(sdk.SESClient, credentials);
    const baseInput = spec.buildInput(parameters);

    for await (const page of paginateSes(client, spec, baseInput, opts.pageSize, { signal: opts.signal })) {
      const batch: StreamBatch = {
        items: page.items,
        pageIndex: page.pageIndex,
        total: null,
        hasMore: page.hasMore,
      };
      yield batch;
    }
  },

  /**
   * SES exposes no cheap count primitive for either list command,
   * so we fall back to heuristics in the wrapper.
   */
  async probeSize(): Promise<{ total: number | null }> {
    return { total: null };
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
