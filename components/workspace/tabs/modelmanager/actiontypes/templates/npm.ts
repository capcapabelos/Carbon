// ═══════════════════════════════════════════════════════════════════
// templates/npm.ts — Connector template for NPM Registry
//
// 5 actions across two resources — Package and DistTag.  No fields
// are pre-seeded — the user decides which attributes travel in each
// direction via the "Add custom column" buttons.
//
// Registry is public for reads (anonymous allowed); distTag:update
// is the only write path and requires an npm publisher token.
// ═══════════════════════════════════════════════════════════════════

import type { ConnectorTemplate } from './types';

export const npmTemplate: ConnectorTemplate = {
  service: 'npm',
  displayName: 'NPM',
  description: 'Query the npm registry for package metadata, versions and dist-tags — primary use case is SBOM / dependency inventory for supply-chain governance',
  category: 'other',
  nodeNameForIcon: 'npm',

  actions: [
    // ─────────────────────────────────────────────────────────
    // PACKAGE — read-only registry lookups
    // ─────────────────────────────────────────────────────────

    // ── 1. Get Package Metadata ────────────────────────────
    {
      resource: 'package',
      operation: 'getMetadata',
      displayName: 'Get Package Metadata',
      description: 'Fetch full metadata for a package@version (name, description, license, maintainers, dependencies, dist-tags, time, deprecated) — add input columns for packageName/packageVersion, output columns per field to feed a Dependency OT for SBOM / license-compliance audits',
      direction: 'read',
      fields: [],
    },

    // ── 2. Get Package Versions ────────────────────────────
    {
      resource: 'package',
      operation: 'getVersions',
      displayName: 'Get Package Versions',
      description: 'List all published versions of a package with publish dates and deprecation flags — add output columns per version entry to feed a release-monitoring OT (detect new majors, track deprecations)',
      direction: 'read',
      fields: [],
    },

    // ── 3. Search Packages ─────────────────────────────────
    {
      resource: 'package',
      operation: 'search',
      displayName: 'Search Packages',
      description: 'Full-text search across the npm registry (name + keywords + description) — add input columns for the query/size/offset, output columns per match to feed a package-discovery OT',
      direction: 'read',
      fields: [],
    },

    // ─────────────────────────────────────────────────────────
    // DIST TAG — release channel pointers
    // ─────────────────────────────────────────────────────────

    // ── 4. Get Dist-Tags ───────────────────────────────────
    {
      resource: 'distTag',
      operation: 'getMany',
      displayName: 'Get Dist-Tags',
      description: 'Resolve dist-tags for a package (e.g., `latest → 1.2.3`, `beta → 1.3.0-rc1`) — add output columns per tag to feed release-channel-mapping OTs',
      direction: 'read',
      fields: [],
    },

    // ── 5. Update Dist-Tag ─────────────────────────────────
    {
      resource: 'distTag',
      operation: 'update',
      displayName: 'Update a Dist-Tag',
      description: 'Move a dist-tag to a different version — requires an npm publisher access token with write permission on the package. Add input columns for packageName/distTagName/packageVersion',
      direction: 'write',
      fields: [],
    },
  ],
};
