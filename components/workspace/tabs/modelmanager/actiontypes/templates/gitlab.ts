// ═══════════════════════════════════════════════════════════════════
// templates/gitlab.ts — Connector template for GitLab
//
// 17 actions across five resources — Issue, File, Repository,
// Release and User.  No fields are pre-seeded — the user decides
// which attributes travel in each direction via the "Add custom
// column" buttons.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const gitlabTemplate: ConnectorTemplate = {
  service: 'gitlab',
  displayName: 'GitLab',
  description: 'Read and write issues, files, releases and repositories on GitLab — supports gitlab.com and self-hosted CE/EE instances',
  category: 'project_management',
  nodeNameForIcon: 'gitlab',

  actions: [
    // ─────────────────────────────────────────────────────────
    // ISSUE
    // ─────────────────────────────────────────────────────────

    // ── 1. Create Issue ────────────────────────────────────
    {
      resource: 'issue',
      operation: 'create',
      displayName: 'Create an Issue',
      description: 'Open a new issue in a project — add input columns for owner/repository/title/description/labels/assignees, output columns to capture the returned id/iid/web_url',
      direction: 'readwrite',
      fields: [],
    },

    // ── 2. Create Issue Comment ────────────────────────────
    {
      resource: 'issue',
      operation: 'createComment',
      displayName: 'Comment on an Issue',
      description: 'Post a note on an existing issue — add input columns for the target issue and body, output columns to capture the note id/created_at/author',
      direction: 'readwrite',
      fields: [],
    },

    // ── 3. Edit Issue ──────────────────────────────────────
    {
      resource: 'issue',
      operation: 'edit',
      displayName: 'Edit an Issue',
      description: 'Update title/description/state/labels/assignees — add input columns to drive the changes, output columns to capture the refreshed issue object',
      direction: 'readwrite',
      fields: [],
    },

    // ── 4. Get Issue ───────────────────────────────────────
    {
      resource: 'issue',
      operation: 'get',
      displayName: 'Get an Issue',
      description: 'Fetch a single issue by owner/repository/issueNumber (iid) — add output columns for each field to read',
      direction: 'read',
      fields: [],
    },

    // ── 5. Lock Issue ──────────────────────────────────────
    {
      resource: 'issue',
      operation: 'lock',
      displayName: 'Lock an Issue',
      description: 'Lock the discussion on an issue — add input columns to drive the target. GitLab returns the refreshed issue; add output columns to capture the updated state',
      direction: 'readwrite',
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
      description: 'Commit a new file to a repository — add input columns for filePath/content/branch/commitMessage, output columns to capture the returned Commit metadata (SHA, author, message)',
      direction: 'readwrite',
      fields: [],
    },

    // ── 7. Delete File ─────────────────────────────────────
    {
      resource: 'file',
      operation: 'delete',
      displayName: 'Delete a File',
      description: 'Remove a file from a repository — add input columns for filePath/branch/commitMessage, output columns to capture the deletion Commit for audit',
      direction: 'readwrite',
      fields: [],
    },

    // ── 8. Edit File ───────────────────────────────────────
    {
      resource: 'file',
      operation: 'edit',
      displayName: 'Edit a File',
      description: 'Replace the contents of an existing file — add input columns for filePath/content/branch/commitMessage, output columns to capture the new Commit metadata',
      direction: 'readwrite',
      fields: [],
    },

    // ── 9. Get File ────────────────────────────────────────
    {
      resource: 'file',
      operation: 'get',
      displayName: 'Get a File',
      description: 'Read a file by path + branch (content is base64) — add output columns for file_path/size/encoding/content/last_commit_id',
      direction: 'read',
      fields: [],
    },

    // ── 10. List Directory ─────────────────────────────────
    {
      resource: 'file',
      operation: 'list',
      displayName: 'List a Directory',
      description: 'List entries in a repository directory via the tree API — add output columns for each entry\'s id/name/type/path',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // REPOSITORY / PROJECT
    // ─────────────────────────────────────────────────────────

    // ── 11. Get Repository ─────────────────────────────────
    {
      resource: 'repository',
      operation: 'get',
      displayName: 'Get a Repository',
      description: 'Fetch project metadata by owner/repository — add output columns for id/path_with_namespace/visibility/default_branch/created_at and more',
      direction: 'read',
      fields: [],
    },

    // ── 12. Get Repository Issues ──────────────────────────
    {
      resource: 'repository',
      operation: 'getIssues',
      displayName: 'Get Issues from a Repository',
      description: 'List issues in a project — add output columns per issue field to feed an inventory OT keyed on id',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // RELEASE
    // ─────────────────────────────────────────────────────────

    // ── 13. Create Release ─────────────────────────────────
    {
      resource: 'release',
      operation: 'create',
      displayName: 'Create a Release',
      description: 'Publish a new release on a project — add input columns for tag_name/name/description/ref, output columns to capture the Release object',
      direction: 'readwrite',
      fields: [],
    },

    // ── 14. Delete Release ─────────────────────────────────
    {
      resource: 'release',
      operation: 'delete',
      displayName: 'Delete a Release',
      description: 'Remove a release by tag_name — add input columns to drive the target from upstream data',
      direction: 'write',
      fields: [],
    },

    // ── 15. Get Release ────────────────────────────────────
    {
      resource: 'release',
      operation: 'get',
      displayName: 'Get a Release',
      description: 'Fetch a release by tag_name — add output columns for tag_name/name/description/author/created_at/released_at',
      direction: 'read',
      fields: [],
    },

    // ── 16. Get Many Releases ──────────────────────────────
    {
      resource: 'release',
      operation: 'getAll',
      displayName: 'Get Many Releases',
      description: 'List releases in a project — add output columns per release field to feed a release-catalog OT (single-project PK = tag_name, cross-project needs composite)',
      direction: 'read',
      fields: [],
    },

    // ── 17. Update Release ─────────────────────────────────
    {
      resource: 'release',
      operation: 'update',
      displayName: 'Update a Release',
      description: 'Modify an existing release — add input columns for tag_name and the fields to change, output columns to capture the refreshed Release',
      direction: 'readwrite',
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
      description: 'List projects the authenticated user is a member of — add output columns per project field to feed a project-inventory OT',
      direction: 'read',
      fields: [],
    },
  ],
};
