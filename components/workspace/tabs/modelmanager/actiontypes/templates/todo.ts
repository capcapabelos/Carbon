// ═══════════════════════════════════════════════════════════════════
// templates/todo.ts — Connector template for Microsoft To Do
//
// 15 actions across three resources — Task, List and LinkedResource
// — via Microsoft Graph.  Tasks and Lists are first-class entities
// with clean UUID identity; LinkedResource is a cross-system bridge
// (unique in the catalogue — explicit ops for linking tasks to
// Jira / GitHub / files / etc.).  No fields are pre-seeded — the
// user decides which attributes travel in each direction via the
// "Add custom column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const todoTemplate: ConnectorTemplate = {
  service: 'todo',
  displayName: 'Microsoft To Do',
  description: 'Sync personal tasks, lists and cross-system links via Microsoft Graph',
  category: 'project_management',
  nodeNameForIcon: 'todo',

  actions: [
    // ─────────────────────────────────────────────────────────
    // TASK — first-class entity
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Task ─────────────────────────────────────
    {
      resource: 'task',
      operation: 'create',
      displayName: 'Create a Task',
      description: 'Create a task in a list — add input columns for listId/title/body/dueDateTime/importance/status, output columns to capture the returned id and timestamps',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Get Task ────────────────────────────────────────
    {
      resource: 'task',
      operation: 'get',
      displayName: 'Get a Task',
      description: 'Fetch a single task by listId + taskId — add output columns for each lifecycle field (status, dueDateTime, completedDateTime, createdDateTime)',
      direction: 'read',
      fields: [],
    },

    // ── 3. Get Many Tasks ──────────────────────────────────
    {
      resource: 'task',
      operation: 'getAll',
      displayName: 'Get Many Tasks',
      description: 'List tasks in a list with Graph `@odata.nextLink` pagination — add output columns per field to feed a personal-task-inventory OT keyed on id',
      direction: 'read',
      fields: [],
    },

    // ── 4. Update Task ─────────────────────────────────────
    {
      resource: 'task',
      operation: 'update',
      displayName: 'Update a Task',
      description: 'Modify a task (title/body/status/dueDateTime/importance/reminder) — add input columns to drive the changes, output columns to capture the refreshed task',
      direction: 'readwrite',
      fields: [],
    },

    // ── 5. Delete Task ─────────────────────────────────────
    {
      resource: 'task',
      operation: 'delete',
      displayName: 'Delete a Task',
      description: 'Remove a task by listId + taskId — add input columns to drive both ids from upstream data',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // LIST — container entity
    // ─────────────────────────────────────────────────────────

    // ── 6. Create List ─────────────────────────────────────
    {
      resource: 'list',
      operation: 'create',
      displayName: 'Create a List',
      description: 'Create a new task list — add input columns for displayName, output columns to capture the returned id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 7. Get List ────────────────────────────────────────
    {
      resource: 'list',
      operation: 'get',
      displayName: 'Get a List',
      description: 'Fetch a list by id — add output columns for displayName/wellknownListName/isOwner/isShared',
      direction: 'read',
      fields: [],
    },

    // ── 8. Get Many Lists ──────────────────────────────────
    {
      resource: 'list',
      operation: 'getAll',
      displayName: 'Get Many Lists',
      description: 'Enumerate all task lists — add output columns per list field to feed a list-inventory OT or to bootstrap multi-list sync workflows',
      direction: 'read',
      fields: [],
    },

    // ── 9. Update List ─────────────────────────────────────
    {
      resource: 'list',
      operation: 'update',
      displayName: 'Update a List',
      description: 'Rename a list — add input columns for listId/displayName, output columns to capture the refreshed list',
      direction: 'readwrite',
      fields: [],
    },

    // ── 10. Delete List ────────────────────────────────────
    {
      resource: 'list',
      operation: 'delete',
      displayName: 'Delete a List',
      description: 'Delete an entire list and all its tasks — add input columns to drive the listId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // LINKED RESOURCE — cross-system bridge (unique in catalogue)
    // ─────────────────────────────────────────────────────────

    // ── 11. Create Linked Resource ─────────────────────────
    {
      resource: 'linkedResource',
      operation: 'create',
      displayName: 'Create a Linked Resource',
      description: 'Attach an external reference (Jira issue, GitHub PR, file URL, SharePoint doc…) to a task — add input columns for listId/taskId/displayName/applicationName/externalId/webUrl, output columns to capture the returned linkedResource id',
      direction: 'readwrite',
      fields: [],
    },

    // ── 12. Get Linked Resource ────────────────────────────
    {
      resource: 'linkedResource',
      operation: 'get',
      displayName: 'Get a Linked Resource',
      description: 'Fetch a linked resource by listId + taskId + linkedResourceId — add output columns for each reference field to read',
      direction: 'read',
      fields: [],
    },

    // ── 13. Get Many Linked Resources ──────────────────────
    {
      resource: 'linkedResource',
      operation: 'getAll',
      displayName: 'Get Many Linked Resources',
      description: 'List all external links on a task — add output columns per linked resource to feed a cross-system-refs OT enabling bidirectional tracking',
      direction: 'read',
      fields: [],
    },

    // ── 14. Update Linked Resource ─────────────────────────
    {
      resource: 'linkedResource',
      operation: 'update',
      displayName: 'Update a Linked Resource',
      description: 'Modify a linked resource\'s metadata (displayName/applicationName/externalId/webUrl) — add input columns to drive the changes, output columns to capture the refreshed resource',
      direction: 'readwrite',
      fields: [],
    },

    // ── 15. Delete Linked Resource ─────────────────────────
    {
      resource: 'linkedResource',
      operation: 'delete',
      displayName: 'Delete a Linked Resource',
      description: 'Remove an external link from a task — add input columns to drive listId/taskId/linkedResourceId from upstream data',
      direction: 'write',
      fields: [],
    },
  ],
};
