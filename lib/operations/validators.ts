// ============================================================================
// lib/operations/validators.ts — Operation Validation v1.0
// ============================================================================

import type {
  Operation,
  OperationKind,
  ObjectCreatePayload,
  ObjectUpdatePayload,
  ObjectDeletePayload,
  LinkCreatePayload,
  PropertySetPayload,
  AnnotationCreatePayload,
} from './types';

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUUID(val: unknown): val is string {
  return typeof val === 'string' && UUID_REGEX.test(val);
}

function fail(msg: string): ValidationResult {
  return { valid: false, error: msg };
}

const OK: ValidationResult = { valid: true };

// ---------------------------------------------------------------------------
// Main validator
// ---------------------------------------------------------------------------

export function validateOperation(operation: Operation): ValidationResult {
  // Global checks
  if (!operation.userId || typeof operation.userId !== 'string') {
    return fail('userId is required');
  }
  if (!operation.kind || typeof operation.kind !== 'string') {
    return fail('kind is required');
  }
  if (!operation.payload || typeof operation.payload !== 'object') {
    return fail('payload is required and must be an object');
  }

  // Delegate to kind-specific validator
  const validator = VALIDATORS[operation.kind];
  if (validator) {
    return validator(operation.payload);
  }

  // If no specific validator, pass through (for stub phases)
  return OK;
}

// ---------------------------------------------------------------------------
// Kind-specific validators
// ---------------------------------------------------------------------------

type PayloadValidator = (payload: any) => ValidationResult;

const VALIDATORS: Partial<Record<OperationKind, PayloadValidator>> = {
  // Object CRUD
  'object:create': (p) => {
    const payload = p as unknown as ObjectCreatePayload;
    if (!payload.name || typeof payload.name !== 'string' || payload.name.trim().length === 0) {
      return fail('object:create requires a non-empty name');
    }
    if (payload.name.length > 500) {
      return fail('object name cannot exceed 500 characters');
    }
    if (!payload.typeId || typeof payload.typeId !== 'string') {
      return fail('object:create requires a typeId');
    }
    if (payload.coordinates) {
      const { lat, lng } = payload.coordinates;
      if (typeof lat !== 'number' || typeof lng !== 'number') {
        return fail('coordinates must have numeric lat and lng');
      }
      if (lat < -90 || lat > 90) return fail('latitude must be between -90 and 90');
      if (lng < -180 || lng > 180) return fail('longitude must be between -180 and 180');
    }
    return OK;
  },

  'object:update': (p) => {
    const payload = p as unknown as ObjectUpdatePayload;
    if (!payload.objectId) return fail('object:update requires objectId');
    if (!payload.updates || typeof payload.updates !== 'object') {
      return fail('object:update requires updates object');
    }
    if (Object.keys(payload.updates).length === 0) {
      return fail('object:update requires at least one field to update');
    }
    if (payload.updates.name !== undefined) {
      if (typeof payload.updates.name !== 'string' || payload.updates.name.trim().length === 0) {
        return fail('name must be a non-empty string');
      }
    }
    return OK;
  },

  'object:delete': (p) => {
    const payload = p as unknown as ObjectDeletePayload;
    if (!payload.objectId) return fail('object:delete requires objectId');
    return OK;
  },

  'object:restore': (p) => {
    if (!(p as any).objectId) return fail('object:restore requires objectId');
    return OK;
  },

  'object:merge': (p) => {
    const payload = p as any;
    if (!payload.primaryId) return fail('object:merge requires primaryId');
    if (!Array.isArray(payload.mergeIds) || payload.mergeIds.length === 0) {
      return fail('object:merge requires at least one mergeId');
    }
    if (payload.mergeIds.includes(payload.primaryId)) {
      return fail('cannot merge an object with itself');
    }
    return OK;
  },

  'object:split': (p) => {
    const payload = p as any;
    if (!payload.objectId) return fail('object:split requires objectId');
    if (!payload.newName || typeof payload.newName !== 'string') {
      return fail('object:split requires newName');
    }
    if (!Array.isArray(payload.splitProperties) || payload.splitProperties.length === 0) {
      return fail('object:split requires at least one property to split');
    }
    return OK;
  },

  'object:retype': (p) => {
    const payload = p as any;
    if (!payload.objectId) return fail('object:retype requires objectId');
    if (!payload.newTypeId) return fail('object:retype requires newTypeId');
    return OK;
  },

  // Link CRUD
  'link:create': (p) => {
    const payload = p as unknown as LinkCreatePayload;
    if (!payload.sourceId) return fail('link:create requires sourceId');
    if (!payload.targetId) return fail('link:create requires targetId');
    if (payload.sourceId === payload.targetId) {
      return fail('cannot create a self-referencing link');
    }
    if (payload.confidence !== undefined) {
      if (typeof payload.confidence !== 'number' || payload.confidence < 0 || payload.confidence > 1) {
        return fail('confidence must be a number between 0 and 1');
      }
    }
    return OK;
  },

  'link:update': (p) => {
    const payload = p as any;
    if (!payload.linkId) return fail('link:update requires linkId');
    if (!payload.updates || Object.keys(payload.updates).length === 0) {
      return fail('link:update requires at least one field to update');
    }
    return OK;
  },

  'link:delete': (p) => {
    if (!(p as any).linkId) return fail('link:delete requires linkId');
    return OK;
  },

  'link:reverse': (p) => {
    if (!(p as any).linkId) return fail('link:reverse requires linkId');
    return OK;
  },

  // Property CRUD
  'property:set': (p) => {
    const payload = p as unknown as PropertySetPayload;
    if (!payload.objectId) return fail('property:set requires objectId');
    if (!payload.key || typeof payload.key !== 'string') {
      return fail('property:set requires a string key');
    }
    if (payload.key.length > 255) {
      return fail('property key cannot exceed 255 characters');
    }
    if (payload.value === undefined) {
      return fail('property:set requires a value (use property:delete to remove)');
    }
    return OK;
  },

  'property:update': (p) => {
    const payload = p as any;
    if (!payload.objectId) return fail('property:update requires objectId');
    if (!payload.key) return fail('property:update requires key');
    if (payload.value === undefined) return fail('property:update requires value');
    return OK;
  },

  'property:delete': (p) => {
    const payload = p as any;
    if (!payload.objectId) return fail('property:delete requires objectId');
    if (!payload.key) return fail('property:delete requires key');
    return OK;
  },

  'property:bulk_set': (p) => {
    const payload = p as any;
    if (!payload.objectId) return fail('property:bulk_set requires objectId');
    if (!payload.properties || typeof payload.properties !== 'object') {
      return fail('property:bulk_set requires properties object');
    }
    if (Object.keys(payload.properties).length === 0) {
      return fail('property:bulk_set requires at least one property');
    }
    return OK;
  },

  // Tags
  'tag:add': (p) => {
    const payload = p as any;
    if (!payload.objectId) return fail('tag:add requires objectId');
    if (!payload.tag || typeof payload.tag !== 'string') {
      return fail('tag:add requires a string tag');
    }
    return OK;
  },

  'tag:remove': (p) => {
    const payload = p as any;
    if (!payload.objectId) return fail('tag:remove requires objectId');
    if (!payload.tag || typeof payload.tag !== 'string') {
      return fail('tag:remove requires a string tag');
    }
    return OK;
  },

  // Annotations
  'annotation:create': (p) => {
    const payload = p as unknown as AnnotationCreatePayload;
    if (!payload.objectId) return fail('annotation:create requires objectId');
    if (!payload.kind) return fail('annotation:create requires kind');
    const validKinds = ['note', 'comment', 'correction', 'flag', 'question'];
    if (!validKinds.includes(payload.kind)) {
      return fail(`annotation kind must be one of: ${validKinds.join(', ')}`);
    }
    if (!payload.content || typeof payload.content !== 'string' || payload.content.trim().length === 0) {
      return fail('annotation:create requires non-empty content');
    }
    if (payload.content.length > 10000) {
      return fail('annotation content cannot exceed 10000 characters');
    }
    if (payload.kind === 'correction' && !payload.targetProperty) {
      return fail('correction annotations require targetProperty');
    }
    return OK;
  },

  'annotation:update': (p) => {
    const payload = p as any;
    if (!payload.annotationId) return fail('annotation:update requires annotationId');
    if (!payload.content || typeof payload.content !== 'string') {
      return fail('annotation:update requires content');
    }
    return OK;
  },

  'annotation:delete': (p) => {
    if (!(p as any).annotationId) return fail('annotation:delete requires annotationId');
    return OK;
  },

  'annotation:resolve': (p) => {
    const payload = p as any;
    if (!payload.annotationId) return fail('annotation:resolve requires annotationId');
    if (typeof payload.applied !== 'boolean') {
      return fail('annotation:resolve requires applied (boolean)');
    }
    return OK;
  },

  // Phase 2 stubs
  'action:approve': (p) => {
    if (!(p as any).actionId) return fail('action:approve requires actionId');
    return OK;
  },
  'action:reject': (p) => {
    if (!(p as any).actionId) return fail('action:reject requires actionId');
    return OK;
  },
  'pattern:confirm': (p) => {
    if (!(p as any).patternId) return fail('pattern:confirm requires patternId');
    return OK;
  },
  'pattern:dismiss': (p) => {
    if (!(p as any).patternId) return fail('pattern:dismiss requires patternId');
    return OK;
  },
};