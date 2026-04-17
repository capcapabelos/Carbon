// lib/executors/utils/extract-operations.ts
// ============================================================================
// Auto-extract valid resource:operation combos from INodeTypeDescription
// ============================================================================
//
// The node metadata files (lib/nodes/*/xxx.node.ts) already define
// exactly which resource:operation combos are valid via their properties
// array. This utility parses that metadata so executors don't need to
// manually maintain a supportedOperations list.
//
// Inspired by capability-indexer.ts's parsing logic.
//
// ============================================================================

import type { INodeTypeDescription } from '@/lib/canvas/types/index';

// ============================================================================
// TYPES
// ============================================================================

export interface ExtractedOperation {
  /** e.g. 'file', 'folder', 'message', 'event' */
  resource: string;
  /** e.g. 'create', 'delete', 'getAll', 'upload' */
  operation: string;
  /** Combined key: 'file:create' */
  key: string;
  /** Human-readable label from the node metadata */
  label?: string;
  /** Action description from the node metadata */
  description?: string;
}

export interface ExtractedCapabilities {
  /** Node display name */
  displayName: string;
  /** Normalized service name */
  serviceName: string;
  /** All valid resource:operation combos */
  operations: ExtractedOperation[];
  /** Unique resources */
  resources: string[];
  /** Whether the node requires credentials */
  requiresCredentials: boolean;
  /** Credential type names */
  credentialTypes: string[];
}

// ============================================================================
// MAIN EXTRACTOR
// ============================================================================

/**
 * Extract all valid resource:operation combos from a node's metadata.
 * 
 * Works by finding:
 * 1. The 'resource' property → gives us the list of resources
 * 2. The 'operation' properties → gives us operations per resource
 *    (using displayOptions.show.resource to map them)
 * 
 * This is exactly what the canvas UI does to show/hide fields,
 * just repurposed for executor validation.
 */
export function extractOperations(nodeDesc: INodeTypeDescription): ExtractedCapabilities {
  const properties = nodeDesc.properties || [];
  const operations: ExtractedOperation[] = [];

  // ── Step 1: Find all resources ──
  const resourceProp = properties.find(
    (p: any) => p.name === 'resource' && p.type === 'options'
  );

  const resources: string[] = resourceProp?.options?.map((o: any) => o.value) || [];

  // ── Step 2: Find operation properties and map to resources ──
  const operationProps = properties.filter(
    (p: any) => p.name === 'operation' && p.type === 'options'
  );

  if (operationProps.length > 0) {
    for (const opProp of operationProps) {
      // Which resources does this operation property apply to?
      const showResources: string[] =
        (opProp as any).displayOptions?.show?.resource || resources;

      const opOptions = (opProp as any).options || [];

      for (const op of opOptions) {
        for (const res of showResources) {
          const key = `${res}:${op.value}`;
          // Avoid duplicates
          if (!operations.find(o => o.key === key)) {
            operations.push({
              resource: res,
              operation: op.value,
              key,
              label: op.name,
              description: op.description || op.action,
            });
          }
        }
      }
    }
  }

  // ── Step 3: Handle nodes without a resource property ──
  // Some nodes (like triggers) have operations without a resource.
  // In that case, use '' as the resource.
  if (resources.length === 0 && operationProps.length > 0) {
    for (const opProp of operationProps) {
      for (const op of (opProp as any).options || []) {
        const key = `:${op.value}`;
        if (!operations.find(o => o.key === key)) {
          operations.push({
            resource: '',
            operation: op.value,
            key,
            label: op.name,
            description: op.description || op.action,
          });
        }
      }
    }
  }

  // ── Step 4: Handle trigger nodes with 'event' instead of operation ──
  if (operations.length === 0) {
    const eventProp = properties.find(
      (p: any) => (p.name === 'event' || p.name === 'triggerOn') && p.type === 'options'
    );
    if (eventProp) {
      for (const ev of (eventProp as any).options || []) {
        operations.push({
          resource: 'trigger',
          operation: ev.value,
          key: `trigger:${ev.value}`,
          label: ev.name,
          description: ev.description,
        });
      }
    }
  }

  // ── Credentials info ──
  const credentialTypes = (nodeDesc.credentials || []).map((c: any) => c.name);

  // ── Normalize service name ──
  let serviceName = nodeDesc.name;
  if (serviceName.includes('.')) {
    serviceName = serviceName.split('.').pop()!;
  }
  serviceName = serviceName.replace(/Trigger$/i, '').toLowerCase();

  return {
    displayName: nodeDesc.displayName,
    serviceName,
    operations,
    resources: [...new Set(resources)],
    requiresCredentials: credentialTypes.length > 0,
    credentialTypes,
  };
}

/**
 * Get just the operation keys as a flat string array.
 * Useful for the executor's supportedOperations field.
 * 
 * @example
 * const ops = extractOperationKeys(oneDriveNode);
 * // ['file:copy', 'file:delete', 'file:download', 'file:get', ...]
 */
export function extractOperationKeys(nodeDesc: INodeTypeDescription): string[] {
  return extractOperations(nodeDesc).operations.map(o => o.key);
}

/**
 * Validate that a resource:operation combo is valid for a node.
 */
export function isValidOperation(
  nodeDesc: INodeTypeDescription,
  resource: string,
  operation: string
): boolean {
  const key = `${resource}:${operation}`;
  return extractOperations(nodeDesc).operations.some(o => o.key === key);
}

/**
 * Get a human-readable summary of a node's capabilities.
 * Useful for debugging or generating documentation.
 */
export function summarizeCapabilities(nodeDesc: INodeTypeDescription): string {
  const caps = extractOperations(nodeDesc);
  const lines: string[] = [
    `${caps.displayName} (${caps.serviceName})`,
    `  Resources: ${caps.resources.join(', ') || '(none)'}`,
    `  Credentials: ${caps.credentialTypes.join(', ') || '(none)'}`,
    `  Operations (${caps.operations.length}):`,
  ];

  // Group by resource
  const grouped = new Map<string, ExtractedOperation[]>();
  for (const op of caps.operations) {
    const group = grouped.get(op.resource) || [];
    group.push(op);
    grouped.set(op.resource, group);
  }

  for (const [resource, ops] of grouped) {
    lines.push(`    ${resource || '(root)'}:`);
    for (const op of ops) {
      lines.push(`      - ${op.operation}${op.label ? ` (${op.label})` : ''}`);
    }
  }

  return lines.join('\n');
}
