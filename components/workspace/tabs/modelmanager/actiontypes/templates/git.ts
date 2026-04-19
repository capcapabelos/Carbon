// ═══════════════════════════════════════════════════════════════════
// templates/git.ts — Connector template for Git (generic CLI)
//
// 10 actions that mirror what the generic Git node exposes today.
// No fields are pre-seeded — the user decides which attributes
// travel in each direction via the "Add custom column" buttons.
// `resource: ''` matches the Git node's top-level (resource-less)
// operation shape — the executor runs `git` via child_process.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const gitTemplate: ConnectorTemplate = {
  service: 'git',
  displayName: 'Git',
  description: 'Run git operations against a local repository — strongest ontology fit is ingesting commit history (log) and repo state (status); mutations are available but singleton-first',
  category: 'other',
  nodeNameForIcon: 'git',

  actions: [
    // ─────────────────────────────────────────────────────────
    // READ SOURCES — strongest ontology fit
    // ─────────────────────────────────────────────────────────

    // ── 1. Log ─────────────────────────────────────────────
    {
      resource: '',
      operation: 'log',
      displayName: 'Read Commit Log',
      description: 'Read commit history — add input columns for the repository path (and optional limit), output columns to capture hash/authorName/authorEmail/date/message. Commit SHA is the ideal OT primary_key_column for an audit OT',
      direction: 'read',
      fields: [],
    },

    // ── 2. Status ──────────────────────────────────────────
    {
      resource: '',
      operation: 'status',
      displayName: 'Read Repository Status',
      description: 'Inspect the working tree — add input columns for the repository path, output columns to capture branch/clean/files/summary. One row per poll; use repositoryPath as the OT primary_key_column for a singleton state OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // WRITE SINKS — singleton-first mutations
    // ─────────────────────────────────────────────────────────

    // ── 3. Add ─────────────────────────────────────────────
    {
      resource: '',
      operation: 'add',
      displayName: 'Stage Files',
      description: 'Stage files to the index — add input columns for the repository path and the comma-separated paths to stage',
      direction: 'write',
      fields: [],
    },

    // ── 4. Clone ───────────────────────────────────────────
    {
      resource: '',
      operation: 'clone',
      displayName: 'Clone a Repository',
      description: 'Clone a remote repository to a local path — add input columns for sourceRepository/repositoryPath and the optional branch to check out',
      direction: 'write',
      fields: [],
    },

    // ── 5. Commit ──────────────────────────────────────────
    {
      resource: '',
      operation: 'commit',
      displayName: 'Commit Staged Changes',
      description: 'Commit currently staged files — add input columns for repository path and commit message. The executor does not return the new commit SHA today; chain a subsequent `log` action with limit=1 to capture it into your audit OT',
      direction: 'write',
      fields: [],
    },

    // ── 6. Fetch ───────────────────────────────────────────
    {
      resource: '',
      operation: 'fetch',
      displayName: 'Fetch from Remote',
      description: 'Update local refs without merging — add input columns for the repository path. No output is structured for OT mapping',
      direction: 'write',
      fields: [],
    },

    // ── 7. Pull ────────────────────────────────────────────
    {
      resource: '',
      operation: 'pull',
      displayName: 'Pull from Remote',
      description: 'Fetch and merge remote changes — add input columns for the repository path (and optional force flag). Merge conflicts surface as action-type errors',
      direction: 'write',
      fields: [],
    },

    // ── 8. Push ────────────────────────────────────────────
    {
      resource: '',
      operation: 'push',
      displayName: 'Push to Remote',
      description: 'Push local commits to the remote — add input columns for the repository path (and optional force flag). Requires HTTPS credentials with write scope on the remote',
      direction: 'write',
      fields: [],
    },

    // ── 9. Switch Branch ───────────────────────────────────
    {
      resource: '',
      operation: 'switchBranch',
      displayName: 'Switch Branch',
      description: 'Check out (or create) a branch — add input columns for the repository path, branch name, and createBranch flag',
      direction: 'write',
      fields: [],
    },

    // ── 10. Tag ────────────────────────────────────────────
    {
      resource: '',
      operation: 'tag',
      displayName: 'Create a Tag',
      description: 'Create a lightweight tag at HEAD — add input columns for the repository path and tag name. Annotated tags are not yet supported by the executor',
      direction: 'write',
      fields: [],
    },
  ],
};
