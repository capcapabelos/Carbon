// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/telegram.test.ts — Fase 23.3
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  TELEGRAM_OPERATIONS_PER_RESOURCE,
  TELEGRAM_RESOURCES,
  telegramUIAdapter,
  validateTelegramBody,
} from './telegram';
import type {
  HandshakeDraft,
  OutboundBinding,
  TelegramFieldDescriptor,
  TelegramSchemaData,
} from '@/lib/handshake/types';
import { telegramHandshakeAdapter } from '@/lib/handshake/adapters/telegram';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('telegramUIAdapter: auto-registration', () => {
  it('registers under service key "telegram"', () => {
    expect(tryGetUIAdapter('telegram')).toBe(telegramUIAdapter);
  });
  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('telegram')).toBe(telegramUIAdapter);
  });
  it('displayName is "Telegram"', () => {
    expect(telegramUIAdapter.displayName).toBe('Telegram');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('telegramUIAdapter: supported* introspection', () => {
  it('supportedResources returns [message, chat, trigger]', () => {
    expect(telegramUIAdapter.supportedResources()).toEqual(['message', 'chat', 'trigger']);
  });

  it('supportedOperations(message) → 3 ops', () => {
    expect(telegramUIAdapter.supportedOperations('message')).toEqual([
      'sendMessage', 'sendMedia', 'editMessageText',
    ]);
  });

  it('supportedOperations(chat) → 1 op', () => {
    expect(telegramUIAdapter.supportedOperations('chat')).toEqual(['get']);
  });

  it('supportedOperations(trigger) → 1 op', () => {
    expect(telegramUIAdapter.supportedOperations('trigger')).toEqual(['webhook']);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(telegramUIAdapter.supportedOperations('callback')).toEqual([]);
    expect(telegramUIAdapter.supportedOperations('file')).toEqual([]);
  });

  it('total handshake ops = 5', () => {
    let total = 0;
    for (const r of TELEGRAM_RESOURCES) {
      total += (TELEGRAM_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(5);
  });

  it('locators is undefined (no UI picker — chat_id runtime)', () => {
    expect(telegramUIAdapter.locators).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('telegramUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(telegramUIAdapter.actionProfile('callback', 'answerQuery')).toBeNull();
    expect(telegramUIAdapter.actionProfile('file', 'get')).toBeNull();
  });

  it('returns null for unsupported ops (legacy governed)', () => {
    expect(telegramUIAdapter.actionProfile('message', 'deleteMessage')).toBeNull();
    expect(telegramUIAdapter.actionProfile('message', 'pinChatMessage')).toBeNull();
    expect(telegramUIAdapter.actionProfile('chat', 'administrators')).toBeNull();
  });

  it('message:sendMessage → reciprocal + externalId', () => {
    const p = telegramUIAdapter.actionProfile('message', 'sendMessage');
    expect(p).toMatchObject({
      service: 'telegram', resource: 'message', operation: 'sendMessage',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('_externalId');
    expect(p?.staticResponseFields).toContain('message_id');
  });

  it('message:sendMedia → reciprocal (paridad sendMessage)', () => {
    const p = telegramUIAdapter.actionProfile('message', 'sendMedia');
    expect(p?.contract).toBe('reciprocal');
  });

  it('message:editMessageText → outbound + needsIdentity', () => {
    const p = telegramUIAdapter.actionProfile('message', 'editMessageText');
    expect(p?.contract).toBe('outbound');
    expect(p?.needsIdentity).toBe(true);
    expect(p?.hasInbound).toBe(false);
  });

  it('chat:get → inbound single + needsIdentity', () => {
    const p = telegramUIAdapter.actionProfile('chat', 'get');
    expect(p?.contract).toBe('inbound');
    expect(p?.needsIdentity).toBe(true);
    expect(p?.batchInbound).toBe(false);
  });

  it('trigger:webhook → inbound batch + insertOnly', () => {
    const p = telegramUIAdapter.actionProfile('trigger', 'webhook');
    expect(p?.contract).toBe('inbound');
    expect(p?.batchInbound).toBe(true);
    expect(p?.identityKind).toBe('insertOnly');
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity
// ──────────────────────────────────────────────────────────────────

describe('UI ↔ backend parity', () => {
  it('every UI profile matches backend actionProfile', () => {
    for (const resource of TELEGRAM_RESOURCES) {
      for (const op of TELEGRAM_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = telegramUIAdapter.actionProfile(resource, op);
        const be = telegramHandshakeAdapter.actionProfile(resource, op);
        expect(ui).toBeTruthy();
        expect(ui!.contract).toBe(be.contract);
        expect(ui!.identityKind).toBe(be.identityKind);
        expect(ui!.hasOutbound).toBe(be.hasOutbound);
        expect(ui!.hasInbound).toBe(be.hasInbound);
        expect(ui!.batchInbound).toBe(be.batchInbound);
      }
    }
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeField(over: Partial<TelegramFieldDescriptor>): TelegramFieldDescriptor {
  return {
    name:          over.name ?? 'chat_id',
    nativeType:    over.nativeType ?? 'telegram:ChatId',
    dataType:      over.dataType ?? 'ChatId',
    required:      over.required ?? false,
    markupEscaped: over.markupEscaped ?? false,
    ...over,
  };
}

function makeBinding(over: Partial<OutboundBinding>): OutboundBinding {
  return {
    id:                over.id ?? 'b1',
    handshakeId:       over.handshakeId ?? 'h1',
    serviceField:      over.serviceField ?? 'chat_id',
    serviceNativeType: over.serviceNativeType ?? 'telegram:ChatId',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'chatId' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<TelegramSchemaData>;
}): HandshakeDraft {
  const resource = over.resource ?? 'message';
  const operation = over.operation ?? 'sendMessage';
  const schemaData: TelegramSchemaData = {
    resource:       over.schemaData?.resource ?? resource,
    operation:      over.schemaData?.operation ?? operation,
    fields:         over.schemaData?.fields ?? [],
    requiredFields: over.schemaData?.requiredFields ?? [],
    ...(over.schemaData?.opDescriptor !== undefined ? { opDescriptor: over.schemaData.opDescriptor } : {}),
    ...(over.schemaData?.botInfo !== undefined ? { botInfo: over.schemaData.botInfo } : {}),
  };
  return {
    service:               'telegram',
    resource,
    operation,
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'none' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'telegram',
      version: 'bot-api-v8',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

const SEND_MESSAGE_FIELDS: TelegramFieldDescriptor[] = [
  makeField({ name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true }),
  makeField({ name: 'text', nativeType: 'telegram:Text', dataType: 'Text', required: true, markupEscaped: true, maxLength: 4096 }),
  makeField({ name: 'parse_mode', nativeType: 'telegram:ParseMode', dataType: 'ParseMode', required: false, enumValues: ['MarkdownV2', 'HTML', 'Markdown'] }),
  makeField({ name: 'reply_markup', nativeType: 'telegram:InlineKeyboard', dataType: 'InlineKeyboard', required: false }),
];

const SEND_MEDIA_FIELDS: TelegramFieldDescriptor[] = [
  makeField({ name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true }),
  makeField({ name: 'mediaType', nativeType: 'telegram:MediaType', dataType: 'MediaType', required: true, enumValues: ['photo', 'document', 'audio', 'video', 'animation', 'sticker'] }),
  makeField({ name: 'file', nativeType: 'telegram:FileRef', dataType: 'FileRef', required: true }),
  makeField({ name: 'caption', nativeType: 'telegram:Caption', dataType: 'Caption', required: false, markupEscaped: true, maxLength: 1024 }),
  makeField({ name: 'parse_mode', nativeType: 'telegram:ParseMode', dataType: 'ParseMode', required: false, enumValues: ['MarkdownV2', 'HTML', 'Markdown'] }),
];

const EDIT_MESSAGE_TEXT_FIELDS: TelegramFieldDescriptor[] = [
  makeField({ name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true }),
  makeField({ name: 'message_id', nativeType: 'telegram:MessageId', dataType: 'MessageId', required: true }),
  makeField({ name: 'text', nativeType: 'telegram:Text', dataType: 'Text', required: true, markupEscaped: true, maxLength: 4096 }),
];

const CHAT_GET_FIELDS: TelegramFieldDescriptor[] = [
  makeField({ name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true }),
];

// ──────────────────────────────────────────────────────────────────
// Rule 1: identity for editMessageText / chat:get
// ──────────────────────────────────────────────────────────────────

describe('validateTelegramBody — Rule 1: identity for edit/get', () => {
  it('flags message:editMessageText without externalId identity', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'editMessageText',
      identity: { kind: 'none' } as any,
      schemaData: { fields: EDIT_MESSAGE_TEXT_FIELDS, requiredFields: ['chat_id', 'message_id', 'text'] },
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity'
      && i.message.includes('editMessageText requires externalId'))).toBe(true);
  });

  it('flags chat:get without externalId identity', () => {
    const draft = makeDraft({
      resource: 'chat', operation: 'get',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { fields: CHAT_GET_FIELDS, requiredFields: ['chat_id'] },
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity'
      && i.message.includes('get requires externalId'))).toBe(true);
  });

  it('does NOT flag message:sendMessage (identity captured via Path A)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      identity: { kind: 'none' } as any,
      schemaData: { fields: SEND_MESSAGE_FIELDS },
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag message:sendMedia (identity captured via Path A)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      identity: { kind: 'none' } as any,
      schemaData: { fields: SEND_MEDIA_FIELDS },
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag trigger:webhook (insertOnly batch)', () => {
    const draft = makeDraft({
      resource: 'trigger', operation: 'webhook',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('passes when editMessageText has externalId identity', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'editMessageText',
      identity: { kind: 'externalId', value: '42', serviceField: 'message_id' } as any,
      schemaData: { fields: EDIT_MESSAGE_TEXT_FIELDS, requiredFields: ['chat_id', 'message_id', 'text'] },
      outbound: [makeBinding({ serviceField: 'chat_id' }), makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text' })],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateTelegramBody — Rule 2: drift detection', () => {
  it('warns on outbound binding to unknown field', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'chat_id' }),
        makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text' }),
        makeBinding({ serviceField: 'unknown_field' }),
      ],
    });
    const issues = validateTelegramBody(draft);
    const w = issues.filter((i) => i.code === 'unknown_service_field');
    expect(w).toHaveLength(1);
    expect(w[0]!.severity).toBe('warning');
    expect(w[0]!.message).toMatch(/unknown_field/);
    expect(w[0]!.message).toMatch(/snake_case/);
  });

  it('does NOT warn on system fields (mediaType, useExactFieldNames)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'chat_id' }),
        makeBinding({ serviceField: 'mediaType' }),
        makeBinding({ serviceField: 'file', serviceNativeType: 'telegram:FileRef' }),
        makeBinding({ serviceField: 'useExactFieldNames' }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });

  it('does NOT warn when fields snapshot is empty (defensive)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: [] },
      outbound: [makeBinding({ serviceField: 'whatever' })],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: ParseMode value validation
// ──────────────────────────────────────────────────────────────────

describe('validateTelegramBody — Rule 3: ParseMode value validation', () => {
  it('flags invalid parse_mode static literal', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'parse_mode', serviceNativeType: 'telegram:ParseMode',
          source: { kind: 'static', value: 'TextOnly', literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    const errs = issues.filter((i) => i.path === '$.outbound.parse_mode');
    expect(errs).toHaveLength(1);
    expect(errs[0]!.severity).toBe('error');
    expect(errs[0]!.message).toMatch(/MarkdownV2.*HTML.*Markdown/);
  });

  it('does NOT flag valid MarkdownV2', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'parse_mode', serviceNativeType: 'telegram:ParseMode',
          source: { kind: 'static', value: 'MarkdownV2', literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.parse_mode')).toBe(false);
  });

  it('does NOT flag dynamic parse_mode binding (not static)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'parse_mode', serviceNativeType: 'telegram:ParseMode',
          source: { kind: 'property', otProperty: 'mode' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.parse_mode')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: MediaType value validation (sendMedia only)
// ──────────────────────────────────────────────────────────────────

describe('validateTelegramBody — Rule 4: MediaType validation', () => {
  it('errors when sendMedia missing mediaType binding', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS, requiredFields: ['chat_id', 'mediaType', 'file'] },
      outbound: [
        makeBinding({ serviceField: 'chat_id' }),
        makeBinding({ serviceField: 'file', serviceNativeType: 'telegram:FileRef' }),
      ],
    });
    const issues = validateTelegramBody(draft);
    const errs = issues.filter((i) => i.path === '$.outbound.mediaType');
    expect(errs.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });

  it('flags invalid mediaType static value', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'mediaType', serviceNativeType: 'telegram:MediaType',
          source: { kind: 'static', value: 'voice', literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.mediaType'
      && i.code === 'invalid_binding_source')).toBe(true);
  });

  it('does NOT flag valid mediaType (photo/document/audio/video/animation/sticker)', () => {
    for (const valid of ['photo', 'document', 'audio', 'video', 'animation', 'sticker']) {
      const draft = makeDraft({
        resource: 'message', operation: 'sendMedia',
        schemaData: { fields: SEND_MEDIA_FIELDS },
        outbound: [
          makeBinding({ serviceField: 'mediaType', serviceNativeType: 'telegram:MediaType',
            source: { kind: 'static', value: valid, literalType: 'String' } }),
        ],
      });
      const issues = validateTelegramBody(draft);
      expect(issues.some((i) => i.path === '$.outbound.mediaType'
        && i.code === 'invalid_binding_source')).toBe(false);
    }
  });

  it('does NOT apply Rule 4 to sendMessage (sendMedia only)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.mediaType')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: text/caption length warnings
// ──────────────────────────────────────────────────────────────────

describe('validateTelegramBody — Rule 5: text/caption length', () => {
  it('errors on text > 4096 chars', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text',
          source: { kind: 'static', value: 'a'.repeat(4097), literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.text'
      && i.message.includes('exceeds Telegram cap'))).toBe(true);
  });

  it('errors on caption > 1024 chars', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'caption', serviceNativeType: 'telegram:Caption',
          source: { kind: 'static', value: 'a'.repeat(1025), literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.caption'
      && i.message.includes('1024'))).toBe(true);
  });

  it('does NOT warn on text exactly at limit', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text',
          source: { kind: 'static', value: 'a'.repeat(4096), literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.text'
      && i.message.includes('exceeds'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: markup escape detection
// ──────────────────────────────────────────────────────────────────

describe('validateTelegramBody — Rule 6: markup escape detection', () => {
  it('warns when text has unescaped MarkdownV2 chars + parse_mode set', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text',
          source: { kind: 'static', value: 'Hello.world!', literalType: 'String' } }),
        makeBinding({ serviceField: 'parse_mode', serviceNativeType: 'telegram:ParseMode',
          source: { kind: 'static', value: 'MarkdownV2', literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    const w = issues.filter((i) => i.path === '$.outbound.text' && i.severity === 'warning');
    expect(w.some((i) => i.message.includes('unescaped reserved chars'))).toBe(true);
  });

  it('warns when caption has unescaped HTML chars + HTML mode', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'caption', serviceNativeType: 'telegram:Caption',
          source: { kind: 'static', value: '<b>bold</b>', literalType: 'String' } }),
        makeBinding({ serviceField: 'parse_mode', serviceNativeType: 'telegram:ParseMode',
          source: { kind: 'static', value: 'HTML', literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.caption' && i.severity === 'warning')).toBe(true);
  });

  it('does NOT warn when text already escaped', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text',
          source: { kind: 'static', value: 'Hello\\.world\\!', literalType: 'String' } }),
        makeBinding({ serviceField: 'parse_mode', serviceNativeType: 'telegram:ParseMode',
          source: { kind: 'static', value: 'MarkdownV2', literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.text' && i.severity === 'warning'
      && i.message.includes('unescaped'))).toBe(false);
  });

  it('does NOT warn when parse_mode missing (escape unnecessary)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text',
          source: { kind: 'static', value: 'Hello.world!', literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.text' && i.severity === 'warning'
      && i.message.includes('unescaped'))).toBe(false);
  });

  it('does NOT warn when text binding is dynamic property', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text',
          source: { kind: 'property', otProperty: 'someText' } }),
        makeBinding({ serviceField: 'parse_mode', serviceNativeType: 'telegram:ParseMode',
          source: { kind: 'static', value: 'MarkdownV2', literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.text' && i.severity === 'warning')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 7: inline_keyboard structural validation
// ──────────────────────────────────────────────────────────────────

describe('validateTelegramBody — Rule 7: inline_keyboard validation', () => {
  it('errors when reply_markup is non-JSON string', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'reply_markup', serviceNativeType: 'telegram:InlineKeyboard',
          source: { kind: 'static', value: 'not json', literalType: 'Object' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.reply_markup'
      && i.message.includes('not valid JSON'))).toBe(true);
  });

  it('errors on inline_keyboard with empty rows', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'reply_markup', serviceNativeType: 'telegram:InlineKeyboard',
          source: { kind: 'static', value: { inline_keyboard: [] }, literalType: 'Object' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.reply_markup'
      && i.message.includes('≥1 row'))).toBe(true);
  });

  it('errors on button missing action type', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'reply_markup', serviceNativeType: 'telegram:InlineKeyboard',
          source: { kind: 'static', value: { inline_keyboard: [[{ text: 'X' }]] }, literalType: 'Object' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.reply_markup'
      && i.message.includes('requires one of'))).toBe(true);
  });

  it('accepts valid inline_keyboard', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'reply_markup', serviceNativeType: 'telegram:InlineKeyboard',
          source: { kind: 'static',
            value: { inline_keyboard: [[{ text: 'OK', callback_data: 'ok' }]] },
            literalType: 'Object' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.reply_markup')).toBe(false);
  });

  it('skips validation for non-inline_keyboard markup (reply_keyboard, force_reply)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'reply_markup', serviceNativeType: 'telegram:InlineKeyboard',
          source: { kind: 'static', value: { force_reply: true }, literalType: 'Object' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.reply_markup')).toBe(false);
  });

  it('parses JSON string before validation', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS },
      outbound: [
        makeBinding({ serviceField: 'reply_markup', serviceNativeType: 'telegram:InlineKeyboard',
          source: { kind: 'static',
            value: '{"inline_keyboard": [[{"text": "OK", "callback_data": "ok"}]]}',
            literalType: 'String' } }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.path === '$.outbound.reply_markup')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 8: missing required fields warning
// ──────────────────────────────────────────────────────────────────

describe('validateTelegramBody — Rule 8: missing required fields', () => {
  it('warns when sendMessage missing chat_id', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS, requiredFields: ['chat_id', 'text'] },
      outbound: [
        makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text' }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound'
      && i.message.includes("chat_id"))).toBe(true);
  });

  it('does NOT warn for message_id when editMessageText (identity provides it)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'editMessageText',
      identity: { kind: 'externalId', value: '42', serviceField: 'message_id' } as any,
      schemaData: {
        fields: EDIT_MESSAGE_TEXT_FIELDS,
        requiredFields: ['chat_id', 'message_id', 'text'],
      },
      outbound: [
        makeBinding({ serviceField: 'chat_id' }),
        makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text' }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound'
      && i.message.includes('message_id'))).toBe(false);
  });

  it('does NOT warn for chat_id when chat:get (identity provides it)', () => {
    const draft = makeDraft({
      resource: 'chat', operation: 'get',
      identity: { kind: 'externalId', value: '@channel', serviceField: 'chat_id' } as any,
      schemaData: { fields: CHAT_GET_FIELDS, requiredFields: ['chat_id'] },
      outbound: [],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });

  it('does NOT warn when all required fields bound', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMessage',
      schemaData: { fields: SEND_MESSAGE_FIELDS, requiredFields: ['chat_id', 'text'] },
      outbound: [
        makeBinding({ serviceField: 'chat_id' }),
        makeBinding({ serviceField: 'text', serviceNativeType: 'telegram:Text' }),
      ],
    });
    const issues = validateTelegramBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — gating
// ──────────────────────────────────────────────────────────────────

describe('validateTelegramBody — gating', () => {
  it('returns empty for unsupported resource', () => {
    const draft = makeDraft({ resource: 'callback' as any });
    expect(validateTelegramBody(draft)).toEqual([]);
  });

  it('returns empty for legacy governed ops', () => {
    const draft = makeDraft({ operation: 'deleteMessage' as any });
    expect(validateTelegramBody(draft)).toEqual([]);
  });
});
