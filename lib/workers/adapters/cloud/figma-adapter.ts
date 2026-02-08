// lib/workers/adapters/cloud/figma-adapter.ts
/**
 * Figma API Adapter v1.0
 *
 * Extracts design workspace data from Figma via Personal Access Token.
 *
 * FIGMA API SURFACE (with PAT):
 * ┌──────────────────────────────────────────────────────────────────┐
 * │ User                                                            │
 * │  - GET /v1/me → user profile, email, handle                     │
 * ├──────────────────────────────────────────────────────────────────┤
 * │ Teams → Projects → Files (requires team_id)                     │
 * │  - GET /v1/teams/:team_id/projects                              │
 * │  - GET /v1/projects/:project_id/files                           │
 * ├──────────────────────────────────────────────────────────────────┤
 * │ File Details (per file_key)                                     │
 * │  - GET /v1/files/:key?depth=2 → pages, top-level frames        │
 * │  - GET /v1/files/:key/comments → comments / feedback            │
 * │  - GET /v1/files/:key/versions → version history                │
 * ├──────────────────────────────────────────────────────────────────┤
 * │ Team Library (requires team_id)                                 │
 * │  - GET /v1/teams/:team_id/components → published components     │
 * │  - GET /v1/teams/:team_id/styles → published styles             │
 * └──────────────────────────────────────────────────────────────────┘
 *
 * IMPORTANT LIMITATION:
 * Figma has NO endpoint to list a user's teams. The user must provide
 * team_id(s) in the credential form, OR we extract from file URLs they
 * share. Without team_ids, we can only verify the token and extract
 * user profile info.
 *
 * RATE LIMITS (PAT): 300 req/min for most endpoints. We pace carefully.
 *
 * DEDUPLICATION: sourceId = figma:{userId}:{resourceKey}
 */

import { workerLogger } from '@/lib/logger';

// ============================================================================
// CONSTANTS
// ============================================================================

const FIGMA_API_BASE = 'https://api.figma.com';
const REQUEST_TIMEOUT_MS = 20_000;    // Figma can be slow for large files
const MAX_FILES_PER_PROJECT = 50;     // Cap files to avoid huge extractions
const MAX_FILES_TOTAL = 100;          // Cap total files across all projects
const MAX_COMMENTS_PER_FILE = 50;
const MAX_VERSIONS_PER_FILE = 30;
const DELAY_BETWEEN_FILES_MS = 200;   // Pace to avoid 429

// ============================================================================
// TYPES
// ============================================================================

export interface FigmaCredentials {
  accessToken: string;
  teamIds?: string[];   // User may provide team IDs for full discovery
  fileKeys?: string[];  // User may provide specific file keys
}

export interface FigmaUserInfo {
  id: string;
  email: string;
  handle: string;
  imgUrl: string;
}

export interface FigmaResource {
  key: string;
  name: string;
  available: boolean;
  itemCount?: number;
  error?: string;
}

export interface FigmaDiscoveryResult {
  user: FigmaUserInfo;
  resources: FigmaResource[];
  totalResourceTypes: number;
  accessibleResourceTypes: number;
  teamIds: string[];
  projectCount: number;
  fileCount: number;
}

export interface FigmaExtractedData {
  resourceKey: string;
  title: string;
  markdown: string;
  itemCount: number;
  metadata: Record<string, any>;
}

// Internal types
interface FigmaProject {
  id: string;
  name: string;
}

interface FigmaFileInfo {
  key: string;
  name: string;
  lastModified: string;
  thumbnailUrl: string;
  editorType: string;
  projectName?: string;
  projectId?: string;
}

// ============================================================================
// SAFE FETCH
// ============================================================================

async function figmaFetch(
  token: string, path: string,
  options: { timeout?: number; params?: Record<string, string> } = {}
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const { timeout = REQUEST_TIMEOUT_MS, params } = options;
  let url = `${FIGMA_API_BASE}${path}`;
  if (params) {
    url += (url.includes('?') ? '&' : '?') + new URLSearchParams(params).toString();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'X-Figma-Token': token },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      if (res.status === 403 || res.status === 401) return { ok: false, status: res.status, data: null, error: 'no_permission' };
      if (res.status === 404) return { ok: false, status: res.status, data: null, error: 'not_found' };
      if (res.status === 429) return { ok: false, status: 429, data: null, error: 'rate_limited' };
      return { ok: false, status: res.status, data: null, error: `HTTP ${res.status}` };
    }

    const json = await res.json();
    return { ok: true, status: res.status, data: json };
  } catch (err: any) {
    clearTimeout(timer);
    if (err.name === 'AbortError') return { ok: false, status: 0, data: null, error: 'timeout' };
    return { ok: false, status: 0, data: null, error: err.message };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

// ============================================================================
// FIGMA ADAPTER
// ============================================================================

export class FigmaAdapter {
  private token: string = '';
  private user: FigmaUserInfo = { id: '', email: '', handle: '', imgUrl: '' };
  private teamIds: string[] = [];
  private fileKeys: string[] = [];

  // Discovered data (cached during extraction)
  private projects: FigmaProject[] = [];
  private files: FigmaFileInfo[] = [];

  // ==========================================================================
  // CONNECTION
  // ==========================================================================

  async connect(credentials: FigmaCredentials): Promise<void> {
    this.token = credentials.accessToken;
    if (!this.token) throw new Error('Figma access token is required');

    this.teamIds = credentials.teamIds || [];
    this.fileKeys = credentials.fileKeys || [];

    // Verify token via /v1/me
    const res = await figmaFetch(this.token, '/v1/me');
    if (!res.ok) throw new Error(`Figma verification failed: ${res.error}`);

    this.user = {
      id: String(res.data.id),
      email: res.data.email || '',
      handle: res.data.handle || '',
      imgUrl: res.data.img_url || '',
    };

    workerLogger.info({ userId: this.user.id, handle: this.user.handle },
      '✅ [Figma] Connected');
  }

  disconnect(): void {
    this.token = '';
    this.projects = [];
    this.files = [];
  }

  // ==========================================================================
  // DISCOVERY
  // ==========================================================================

  async discover(): Promise<FigmaDiscoveryResult> {
    const resources: FigmaResource[] = [];

    // User profile — always available
    resources.push({ key: 'user_profile', name: 'User Profile', available: true, itemCount: 1 });

    // ── TEAM-BASED DISCOVERY ──
    if (this.teamIds.length > 0) {
      // Discover projects per team
      let totalProjects = 0;
      for (const teamId of this.teamIds) {
        const res = await figmaFetch(this.token, `/v1/teams/${teamId}/projects`);
        if (res.ok && res.data?.projects) {
          for (const p of res.data.projects) {
            this.projects.push({ id: String(p.id), name: p.name });
          }
          totalProjects += res.data.projects.length;
        }
      }

      resources.push({
        key: 'projects', name: 'Projects', available: this.projects.length > 0,
        itemCount: totalProjects,
      });

      // Discover files per project
      let totalFiles = 0;
      for (const project of this.projects) {
        if (this.files.length >= MAX_FILES_TOTAL) break;
        const res = await figmaFetch(this.token, `/v1/projects/${project.id}/files`);
        if (res.ok && res.data?.files) {
          const filesToAdd = res.data.files.slice(0, MAX_FILES_PER_PROJECT);
          for (const f of filesToAdd) {
            if (this.files.length >= MAX_FILES_TOTAL) break;
            this.files.push({
              key: f.key, name: f.name,
              lastModified: f.last_modified,
              thumbnailUrl: f.thumbnail_url || '',
              editorType: f.editor_type || 'figma',
              projectName: project.name,
              projectId: project.id,
            });
          }
          totalFiles += filesToAdd.length;
        }
        await delay(100); // Pace
      }

      resources.push({
        key: 'files', name: 'Files', available: this.files.length > 0,
        itemCount: this.files.length,
      });

      // Probe team components
      for (const teamId of this.teamIds) {
        const compRes = await figmaFetch(this.token, `/v1/teams/${teamId}/components`, {
          params: { page_size: '1' },
        });
        resources.push({
          key: `team_components_${teamId}`, name: `Team Components (${teamId})`,
          available: compRes.ok,
          itemCount: compRes.ok ? (compRes.data?.meta?.components?.length) : undefined,
          error: compRes.ok ? undefined : compRes.error,
        });

        const styleRes = await figmaFetch(this.token, `/v1/teams/${teamId}/styles`, {
          params: { page_size: '1' },
        });
        resources.push({
          key: `team_styles_${teamId}`, name: `Team Styles (${teamId})`,
          available: styleRes.ok,
          itemCount: styleRes.ok ? (styleRes.data?.meta?.styles?.length) : undefined,
          error: styleRes.ok ? undefined : styleRes.error,
        });
      }
    }

    // ── EXPLICIT FILE KEYS ──
    if (this.fileKeys.length > 0) {
      for (const fk of this.fileKeys) {
        if (this.files.find(f => f.key === fk)) continue; // Already discovered
        const res = await figmaFetch(this.token, `/v1/files/${fk}`, { params: { depth: '1' } });
        if (res.ok) {
          this.files.push({
            key: fk, name: res.data.name || fk,
            lastModified: res.data.lastModified || '',
            thumbnailUrl: res.data.thumbnailUrl || '',
            editorType: res.data.editorType || 'figma',
          });
        }
      }
      if (!resources.find(r => r.key === 'files')) {
        resources.push({
          key: 'files', name: 'Files', available: this.files.length > 0,
          itemCount: this.files.length,
        });
      }
    }

    // File-level resources (comments, versions) — probe first file
    if (this.files.length > 0) {
      const firstKey = this.files[0].key;

      const commRes = await figmaFetch(this.token, `/v1/files/${firstKey}/comments`);
      resources.push({
        key: 'file_comments', name: 'File Comments',
        available: commRes.ok, error: commRes.ok ? undefined : commRes.error,
      });

      const verRes = await figmaFetch(this.token, `/v1/files/${firstKey}/versions`);
      resources.push({
        key: 'file_versions', name: 'File Version History',
        available: verRes.ok, error: verRes.ok ? undefined : verRes.error,
      });
    }

    const accessible = resources.filter(r => r.available);

    workerLogger.info({
      totalProbed: resources.length, accessible: accessible.length,
      teams: this.teamIds.length, projects: this.projects.length, files: this.files.length,
    }, '🔍 [Figma] Discovery complete');

    return {
      user: this.user,
      resources,
      totalResourceTypes: resources.length,
      accessibleResourceTypes: accessible.length,
      teamIds: this.teamIds,
      projectCount: this.projects.length,
      fileCount: this.files.length,
    };
  }

  // ==========================================================================
  // FULL EXTRACTION
  // ==========================================================================

  async extractAll(resources: FigmaResource[]): Promise<FigmaExtractedData[]> {
    const results: FigmaExtractedData[] = [];
    const accessible = resources.filter(r => r.available);
    const accessibleKeys = new Set(accessible.map(r => r.key));

    // Always: account overview
    results.push(this.generateAccountOverview(resources));

    // Projects overview
    if (this.projects.length > 0 && accessibleKeys.has('projects')) {
      results.push(this.generateProjectsDocument());
    }

    // Files catalog
    if (this.files.length > 0 && accessibleKeys.has('files')) {
      results.push(this.generateFilesCatalog());
    }

    // Per-file detail extraction (pages, components, styles)
    if (this.files.length > 0) {
      const fileDetails = await this.extractFileDetails();
      if (fileDetails) results.push(fileDetails);
    }

    // Comments across files
    if (accessibleKeys.has('file_comments') && this.files.length > 0) {
      const comments = await this.extractComments();
      if (comments) results.push(comments);
    }

    // Version history
    if (accessibleKeys.has('file_versions') && this.files.length > 0) {
      const versions = await this.extractVersionHistory();
      if (versions) results.push(versions);
    }

    // Team components & styles
    for (const teamId of this.teamIds) {
      if (accessibleKeys.has(`team_components_${teamId}`)) {
        const comp = await this.extractTeamComponents(teamId);
        if (comp) results.push(comp);
      }
      if (accessibleKeys.has(`team_styles_${teamId}`)) {
        const sty = await this.extractTeamStyles(teamId);
        if (sty) results.push(sty);
      }
    }

    return results;
  }

  // ==========================================================================
  // RESOURCE EXTRACTORS
  // ==========================================================================

  // ── PROJECTS ───────────────────────────────────────────────────────────────

  private generateProjectsDocument(): FigmaExtractedData {
    const lines = ['# Figma Projects', '', `**Total:** ${this.projects.length}`, ''];

    // Group by team if multiple
    for (const p of this.projects) {
      const filesInProject = this.files.filter(f => f.projectId === p.id);
      lines.push(`## ${p.name}`);
      lines.push(`- **Project ID:** ${p.id}`);
      lines.push(`- **Files:** ${filesInProject.length}`);
      if (filesInProject.length > 0) {
        for (const f of filesInProject.slice(0, 20)) {
          const type = f.editorType === 'figjam' ? '🟡 FigJam' : '🟣 Design';
          lines.push(`  - ${type} **${f.name}** (last modified: ${f.lastModified?.split('T')[0] || '?'})`);
        }
        if (filesInProject.length > 20) lines.push(`  _(... and ${filesInProject.length - 20} more)_`);
      }
      lines.push('');
    }

    return {
      resourceKey: 'projects',
      title: 'Projects',
      markdown: lines.join('\n'),
      itemCount: this.projects.length,
      metadata: { total: this.projects.length },
    };
  }

  // ── FILES CATALOG ──────────────────────────────────────────────────────────

  private generateFilesCatalog(): FigmaExtractedData {
    const lines = ['# Figma Files Catalog', '', `**Total Files:** ${this.files.length}`, ''];

    // Sort by last modified (newest first)
    const sorted = [...this.files].sort((a, b) =>
      new Date(b.lastModified).getTime() - new Date(a.lastModified).getTime()
    );

    const designFiles = sorted.filter(f => f.editorType !== 'figjam');
    const figjamFiles = sorted.filter(f => f.editorType === 'figjam');

    if (designFiles.length > 0) {
      lines.push(`## Design Files (${designFiles.length})`);
      for (const f of designFiles.slice(0, 50)) {
        lines.push(`- **${f.name}** — Project: ${f.projectName || '?'} | Modified: ${f.lastModified?.split('T')[0] || '?'} | Key: ${f.key}`);
      }
      if (designFiles.length > 50) lines.push(`_(... and ${designFiles.length - 50} more)_`);
      lines.push('');
    }

    if (figjamFiles.length > 0) {
      lines.push(`## FigJam Files (${figjamFiles.length})`);
      for (const f of figjamFiles.slice(0, 30)) {
        lines.push(`- **${f.name}** — Project: ${f.projectName || '?'} | Modified: ${f.lastModified?.split('T')[0] || '?'}`);
      }
      if (figjamFiles.length > 30) lines.push(`_(... and ${figjamFiles.length - 30} more)_`);
      lines.push('');
    }

    return {
      resourceKey: 'files_catalog',
      title: 'Files Catalog',
      markdown: lines.join('\n'),
      itemCount: this.files.length,
      metadata: {
        total: this.files.length,
        design_files: designFiles.length,
        figjam_files: figjamFiles.length,
      },
    };
  }

  // ── FILE DETAILS (pages, components, styles per file) ──────────────────────

  private async extractFileDetails(): Promise<FigmaExtractedData | null> {
    const lines = ['# Figma File Details', ''];
    let totalPages = 0;
    let totalComponents = 0;
    let totalStyles = 0;
    let filesProcessed = 0;

    // Only inspect design files (not FigJam)
    const designFiles = this.files.filter(f => f.editorType !== 'figjam');
    const filesToInspect = designFiles.slice(0, 30); // Cap for API limits

    for (const file of filesToInspect) {
      try {
        // Fetch file at depth=2 (pages + top-level frames)
        const res = await figmaFetch(this.token, `/v1/files/${file.key}`, {
          params: { depth: '2' },
          timeout: 30_000, // Large files can be slow
        });

        if (!res.ok) {
          lines.push(`## ❌ ${file.name} — Failed: ${res.error}`);
          lines.push('');
          continue;
        }

        const fileData = res.data;
        const pages = fileData.document?.children || [];
        const components = fileData.components ? Object.keys(fileData.components) : [];
        const styles = fileData.styles ? Object.keys(fileData.styles) : [];

        totalPages += pages.length;
        totalComponents += components.length;
        totalStyles += styles.length;

        lines.push(`## ${file.name}`);
        lines.push(`- **Key:** ${file.key}`);
        lines.push(`- **Last Modified:** ${fileData.lastModified || file.lastModified || '?'}`);
        lines.push(`- **Editor:** ${fileData.editorType || file.editorType}`);
        lines.push(`- **Pages:** ${pages.length}`);
        lines.push(`- **Components:** ${components.length}`);
        lines.push(`- **Styles:** ${styles.length}`);

        // List pages with top-level frame count
        if (pages.length > 0) {
          lines.push('- **Page Structure:**');
          for (const page of pages) {
            const children = page.children || [];
            const frameCount = children.filter((c: any) => c.type === 'FRAME' || c.type === 'COMPONENT' || c.type === 'COMPONENT_SET').length;
            lines.push(`  - **${page.name}** — ${children.length} top-level nodes (${frameCount} frames/components)`);
          }
        }

        // List components
        if (components.length > 0 && fileData.components) {
          lines.push(`- **Component List (${Math.min(components.length, 20)}):**`);
          for (const compId of components.slice(0, 20)) {
            const comp = fileData.components[compId];
            lines.push(`  - **${comp.name}** (${comp.description || 'no description'}) [${compId}]`);
          }
          if (components.length > 20) lines.push(`  _(... and ${components.length - 20} more)_`);
        }

        // List styles
        if (styles.length > 0 && fileData.styles) {
          lines.push(`- **Styles (${Math.min(styles.length, 15)}):**`);
          for (const styleId of styles.slice(0, 15)) {
            const style = fileData.styles[styleId];
            lines.push(`  - **${style.name}** — Type: ${style.style_type || '?'} [${styleId}]`);
          }
          if (styles.length > 15) lines.push(`  _(... and ${styles.length - 15} more)_`);
        }

        lines.push('');
        filesProcessed++;
        await delay(DELAY_BETWEEN_FILES_MS);
      } catch (err: any) {
        lines.push(`## ❌ ${file.name} — Error: ${err.message?.substring(0, 100)}`);
        lines.push('');
      }
    }

    if (filesProcessed === 0) return null;

    // Add summary at top
    lines.splice(1, 0,
      `**Files Inspected:** ${filesProcessed}`,
      `**Total Pages:** ${totalPages}`,
      `**Total Components:** ${totalComponents}`,
      `**Total Styles:** ${totalStyles}`,
      ''
    );

    return {
      resourceKey: 'file_details',
      title: 'File Details',
      markdown: lines.join('\n'),
      itemCount: filesProcessed,
      metadata: { files_inspected: filesProcessed, total_pages: totalPages, total_components: totalComponents, total_styles: totalStyles },
    };
  }

  // ── COMMENTS ───────────────────────────────────────────────────────────────

  private async extractComments(): Promise<FigmaExtractedData | null> {
    const lines = ['# Figma Comments', ''];
    let totalComments = 0;
    const filesToCheck = this.files.slice(0, 20); // Cap

    for (const file of filesToCheck) {
      const res = await figmaFetch(this.token, `/v1/files/${file.key}/comments`);
      if (!res.ok || !res.data?.comments?.length) continue;

      const comments = res.data.comments.slice(0, MAX_COMMENTS_PER_FILE);
      totalComments += comments.length;

      lines.push(`## ${file.name} (${comments.length} comments)`);
      for (const c of comments) {
        const author = c.user?.handle || c.user?.email || 'Unknown';
        const date = c.created_at?.split('T')[0] || '?';
        const resolved = c.resolved_at ? ' ✅ Resolved' : '';
        const msg = (c.message || '').substring(0, 200);
        lines.push(`- **${author}** (${date})${resolved}: ${msg}`);
      }
      lines.push('');
      await delay(100);
    }

    if (totalComments === 0) return null;

    return {
      resourceKey: 'file_comments',
      title: 'File Comments',
      markdown: lines.join('\n'),
      itemCount: totalComments,
      metadata: { total: totalComments },
    };
  }

  // ── VERSION HISTORY ────────────────────────────────────────────────────────

  private async extractVersionHistory(): Promise<FigmaExtractedData | null> {
    const lines = ['# Figma Version History', ''];
    let totalVersions = 0;
    const filesToCheck = this.files.slice(0, 15); // Cap

    for (const file of filesToCheck) {
      const res = await figmaFetch(this.token, `/v1/files/${file.key}/versions`);
      if (!res.ok || !res.data?.versions?.length) continue;

      const versions = res.data.versions.slice(0, MAX_VERSIONS_PER_FILE);
      totalVersions += versions.length;

      lines.push(`## ${file.name} (${versions.length} versions)`);
      for (const v of versions) {
        const user = v.user?.handle || 'Unknown';
        const date = v.created_at?.split('T')[0] || '?';
        const label = v.label ? ` — "${v.label}"` : '';
        const desc = v.description ? ` — ${v.description.substring(0, 100)}` : '';
        lines.push(`- **${date}** by ${user}${label}${desc}`);
      }
      lines.push('');
      await delay(100);
    }

    if (totalVersions === 0) return null;

    return {
      resourceKey: 'file_versions',
      title: 'File Version History',
      markdown: lines.join('\n'),
      itemCount: totalVersions,
      metadata: { total: totalVersions },
    };
  }

  // ── TEAM COMPONENTS ────────────────────────────────────────────────────────

  private async extractTeamComponents(teamId: string): Promise<FigmaExtractedData | null> {
    const allComponents: any[] = [];
    let cursor: string | undefined;
    let pages = 0;

    while (pages < 10) {
      const params: Record<string, string> = { page_size: '100' };
      if (cursor) params.after = cursor;

      const res = await figmaFetch(this.token, `/v1/teams/${teamId}/components`, { params });
      if (!res.ok || !res.data?.meta?.components?.length) break;

      allComponents.push(...res.data.meta.components);
      cursor = res.data.meta.cursor?.after;
      if (!cursor) break;
      pages++;
      await delay(100);
    }

    if (allComponents.length === 0) return null;

    const lines = [`# Figma Team Components (Team ${teamId})`, '',
      `**Total:** ${allComponents.length}`, ''];

    // Group by containing file
    const byFile = new Map<string, any[]>();
    for (const c of allComponents) {
      const fname = c.containing_frame?.file_name || c.file_key || 'Unknown File';
      if (!byFile.has(fname)) byFile.set(fname, []);
      byFile.get(fname)!.push(c);
    }

    for (const [fileName, comps] of byFile) {
      lines.push(`## ${fileName} (${comps.length} components)`);
      for (const c of comps.slice(0, 30)) {
        const desc = c.description ? ` — ${c.description.substring(0, 80)}` : '';
        lines.push(`- **${c.name}**${desc}`);
      }
      if (comps.length > 30) lines.push(`_(... and ${comps.length - 30} more)_`);
      lines.push('');
    }

    return {
      resourceKey: `team_components`,
      title: 'Team Components',
      markdown: lines.join('\n'),
      itemCount: allComponents.length,
      metadata: { total: allComponents.length, team_id: teamId },
    };
  }

  // ── TEAM STYLES ────────────────────────────────────────────────────────────

  private async extractTeamStyles(teamId: string): Promise<FigmaExtractedData | null> {
    const allStyles: any[] = [];
    let cursor: string | undefined;
    let pages = 0;

    while (pages < 10) {
      const params: Record<string, string> = { page_size: '100' };
      if (cursor) params.after = cursor;

      const res = await figmaFetch(this.token, `/v1/teams/${teamId}/styles`, { params });
      if (!res.ok || !res.data?.meta?.styles?.length) break;

      allStyles.push(...res.data.meta.styles);
      cursor = res.data.meta.cursor?.after;
      if (!cursor) break;
      pages++;
      await delay(100);
    }

    if (allStyles.length === 0) return null;

    const lines = [`# Figma Team Styles (Team ${teamId})`, '',
      `**Total:** ${allStyles.length}`, ''];

    // Group by style type
    const byType = new Map<string, any[]>();
    for (const s of allStyles) {
      const type = s.style_type || 'UNKNOWN';
      if (!byType.has(type)) byType.set(type, []);
      byType.get(type)!.push(s);
    }

    for (const [type, styles] of byType) {
      lines.push(`## ${type} Styles (${styles.length})`);
      for (const s of styles.slice(0, 30)) {
        const desc = s.description ? ` — ${s.description.substring(0, 80)}` : '';
        lines.push(`- **${s.name}**${desc}`);
      }
      if (styles.length > 30) lines.push(`_(... and ${styles.length - 30} more)_`);
      lines.push('');
    }

    return {
      resourceKey: `team_styles`,
      title: 'Team Styles',
      markdown: lines.join('\n'),
      itemCount: allStyles.length,
      metadata: { total: allStyles.length, team_id: teamId, types: Object.fromEntries(byType.entries()).length },
    };
  }

  // ==========================================================================
  // ACCOUNT OVERVIEW
  // ==========================================================================

  private generateAccountOverview(resources: FigmaResource[]): FigmaExtractedData {
    const accessible = resources.filter(r => r.available);
    const denied = resources.filter(r => !r.available);

    const lines = [
      '# Figma Account Overview', '',
      `**User:** ${this.user.handle} (${this.user.email})`,
      `**User ID:** ${this.user.id}`,
      `**Teams Configured:** ${this.teamIds.length > 0 ? this.teamIds.join(', ') : 'None (limited discovery)'}`,
      `**Projects Discovered:** ${this.projects.length}`,
      `**Files Discovered:** ${this.files.length}`,
      `**Extracted At:** ${new Date().toISOString()}`,
      '',
      `## Accessible Resources (${accessible.length}/${resources.length})`, '',
    ];

    for (const r of accessible) {
      const count = r.itemCount !== undefined ? ` — ${r.itemCount} items` : '';
      lines.push(`- ✅ **${r.name}**${count}`);
    }

    if (denied.length > 0) {
      lines.push('', `## Denied / Unavailable (${denied.length})`, '');
      for (const r of denied) lines.push(`- ❌ **${r.name}** (${r.error || 'no access'})`);
    }

    if (this.teamIds.length === 0) {
      lines.push('', '## 💡 Tip');
      lines.push('To discover all projects and files, provide your Figma Team ID(s) in the connection settings.');
      lines.push('You can find your Team ID in the Figma URL: `https://www.figma.com/files/team/<TEAM_ID>/...`');
    }

    return {
      resourceKey: 'account_overview',
      title: 'Account Overview',
      markdown: lines.join('\n'),
      itemCount: resources.length,
      metadata: {
        user_id: this.user.id, handle: this.user.handle,
        team_ids: this.teamIds, project_count: this.projects.length,
        file_count: this.files.length,
        accessible_count: accessible.length, denied_count: denied.length,
      },
    };
  }
}

export default FigmaAdapter;