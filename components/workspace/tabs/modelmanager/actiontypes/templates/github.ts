// ═══════════════════════════════════════════════════════════════════
// templates/github.ts — Connector template for GitHub
//
// 19 actions across five resources — Issue, File, Repository,
// Release and User.  No fields are pre-seeded — the user decides
// which attributes travel in each direction via the "Add custom
// column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const githubTemplate: ConnectorTemplate = {
  service: 'github',
  displayName: 'GitHub',
  description: 'Read and write issues, files, releases and repositories on GitHub — supports GitHub.com and Enterprise Server',
  category: 'project_management',
  nodeNameForIcon: 'github',

  actions: [
    // ─────────────────────────────────────────────────────────
    // ISSUE
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Issue ────────────────────────────────────
    {
      resource: 'issue',
      operation: 'create',
      displayName: 'Create an Issue',
      description: 'Open a new issue in a repository — add input columns for owner/repo/title/body/labels/assignees, output columns to capture the returned node_id/number/html_url',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Create Issue Comment ────────────────────────────
    {
      resource: 'issue',
      operation: 'createComment',
      displayName: 'Comment on an Issue',
      description: 'Post a comment on an existing issue — add input columns for owner/repo/issueNumber/body, output columns to capture the comment id and created_at',
      direction: 'readwrite',
      fields: [],
    },

    // ── 3. Edit Issue ──────────────────────────────────────
    {
      resource: 'issue',
      operation: 'edit',
      displayName: 'Edit an Issue',
      description: 'Update title/body/state/labels/assignees of an issue — add input columns to drive the changes, output columns to capture the refreshed issue object',
      direction: 'readwrite',
      fields: [],
    },

    // ── 4. Get Issue ───────────────────────────────────────
    {
      resource: 'issue',
      operation: 'get',
      displayName: 'Get an Issue',
      description: 'Fetch a single issue by owner/repo/number — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 5. Lock Issue ──────────────────────────────────────
    {
      resource: 'issue',
      operation: 'lock',
      displayName: 'Lock an Issue',
      description: 'Lock an issue to prevent further comments — add input columns to drive owner/repo/issueNumber from upstream data',
      direction: 'write',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // FILE
    // ─────────────────────────────────────────────────────────

    // ── 6. Create File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'create',
      displayName: 'Create a File',
      description: 'Commit a new file to a repository — add input columns for owner/repo/path/content/message/branch, output columns to capture the commit SHA for audit',
      direction: 'readwrite',
      fields: [],
    },

    // ── 7. Delete File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'delete',
      displayName: 'Delete a File',
      description: 'Remove a file from a repository — add input columns for owner/repo/path/message (and SHA fetched via file:get), output columns to capture the deletion commit SHA',
      direction: 'readwrite',
      fields: [],
    },

    // ── 8. Edit File ───────────────────────────────────────
    {
      resource: 'file',
      operation: 'edit',
      displayName: 'Edit a File',
      description: 'Replace the contents of an existing file — add input columns for owner/repo/path/content/message/branch/SHA, output columns to capture the new commit SHA',
      direction: 'readwrite',
      fields: [],
    },

    // ── 9. Get File ────────────────────────────────────────
    {
      resource: 'file',
      operation: 'get',
      displayName: 'Get a File',
      description: 'Read file contents and metadata (base64 content, SHA, size) — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 10. List Directory ─────────────────────────────────
    {
      resource: 'file',
      operation: 'list',
      displayName: 'List a Directory',
      description: 'List entries in a repository directory — add output columns for each entry\'s name/path/sha/type/size',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // REPOSITORY
    // ─────────────────────────────────────────────────────────

    // ── 11. Get Repository ─────────────────────────────────
    {
      resource: 'repository',
      operation: 'get',
      displayName: 'Get a Repository',
      description: 'Fetch repository metadata by owner/repo — add output columns for name/full_name/description/default_branch/visibility/stargazers_count and more',
      direction: 'read',
      fields: [],
    },

    // ── 12. Get Repository Issues ──────────────────────────
    {
      resource: 'repository',
      operation: 'getIssues',
      displayName: 'Get Issues from a Repository',
      description: 'List issues in a repository (filter by state/labels/sort/direction) — add output columns per issue field to feed an inventory OT keyed on node_id',
      direction: 'read',
      fields: [],
    },

    // ── 13. Get Repository Pull Requests ───────────────────
    {
      resource: 'repository',
      operation: 'getPullRequests',
      displayName: 'Get Pull Requests from a Repository',
      description: 'List pull requests in a repository — add output columns per PR field to feed a dev-velocity dashboard OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // RELEASE
    // ─────────────────────────────────────────────────────────

    // ── 14. Create Release ─────────────────────────────────
    {
      resource: 'release',
      operation: 'create',
      displayName: 'Create a Release',
      description: 'Publish a new release on a repository — add input columns for tag_name/name/body/draft/prerelease, output columns to capture the returned release id and assets',
      direction: 'readwrite',
      fields: [],
    },

    // ── 15. Delete Release ─────────────────────────────────
    {
      resource: 'release',
      operation: 'delete',
      displayName: 'Delete a Release',
      description: 'Remove a release by id — add input columns to drive owner/repo/releaseId from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 16. Get Release ────────────────────────────────────
    {
      resource: 'release',
      operation: 'get',
      displayName: 'Get a Release',
      description: 'Fetch a release by id — add output columns for id/tag_name/name/body/draft/prerelease/assets/published_at',
      direction: 'read',
      fields: [],
    },

    // ── 17. Get Many Releases ──────────────────────────────
    {
      resource: 'release',
      operation: 'getAll',
      displayName: 'Get Many Releases',
      description: 'List releases in a repository — add output columns per release field to feed a release-catalog OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // USER
    // ─────────────────────────────────────────────────────────

    // ── 18. Get User Repositories ──────────────────────────
    {
      resource: 'user',
      operation: 'getRepositories',
      displayName: 'Get a User\'s Repositories',
      description: 'List repositories owned or accessible by a user — add input column for username, output columns per repo field to feed a repo-inventory OT',
      direction: 'read',
      fields: [],
    },

    // ── 19. Get User Issues ────────────────────────────────
    {
      resource: 'user',
      operation: 'getUserIssues',
      displayName: 'Get Issues Assigned to a User',
      description: 'List issues assigned to the authenticated user across all accessible repositories — add output columns per issue field to feed a cross-repo workload OT',
      direction: 'read',
      fields: [],
    },
  ],
};
