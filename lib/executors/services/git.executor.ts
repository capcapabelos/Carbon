// lib/executors/services/git.executor.ts
// ============================================================================
// Git Executor — local git operations via child_process
// ============================================================================
//
// NOTE: This executor runs git commands on the SERVER where the app is hosted.
// It requires git to be installed on the host machine.
// All operations are local filesystem operations except clone/push/pull/fetch
// which interact with remote repositories.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const gitExecutor: ServiceExecutor = {
  name: 'Git',

  supportedOperations: [
    ':add',
    ':clone',
    ':commit',
    ':fetch',
    ':log',
    ':pull',
    ':push',
    ':status',
    ':switchBranch',
    ':tag',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { operation, parameters, credentials } = request;

    switch (operation) {
      case 'add':          return await gitAdd(parameters);
      case 'clone':        return await gitClone(parameters, credentials);
      case 'commit':       return await gitCommit(parameters);
      case 'fetch':        return await gitFetch(parameters, credentials);
      case 'log':          return await gitLog(parameters);
      case 'pull':         return await gitPull(parameters, credentials);
      case 'push':         return await gitPush(parameters, credentials);
      case 'status':       return await gitStatus(parameters);
      case 'switchBranch': return await gitSwitchBranch(parameters);
      case 'tag':          return await gitTag(parameters);
      default:
        return { success: false, error: `Git: unsupported operation "${operation}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    // Git credentials are optional (only for private repos)
    // Just verify git is installed
    try {
      const result = await runGit(['-v'], '/tmp');
      if (result.success) return { success: true };
      return { success: false, error: 'git is not installed or not in PATH' };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

interface GitResult {
  success: boolean;
  stdout: string;
  stderr: string;
  code: number;
}

async function runGit(args: string[], cwd: string, env?: Record<string, string>): Promise<GitResult> {
  const { execFile } = await import('child_process');
  const { promisify } = await import('util');
  const execFileAsync = promisify(execFile);

  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      env: { ...process.env, ...env },
      maxBuffer: 10 * 1024 * 1024, // 10MB
      timeout: 60_000,
    });
    return { success: true, stdout: stdout.trim(), stderr: stderr.trim(), code: 0 };
  } catch (error: any) {
    return {
      success: false,
      stdout: error.stdout?.trim() || '',
      stderr: error.stderr?.trim() || error.message,
      code: error.code || 1,
    };
  }
}

/**
 * Build a remote URL with embedded credentials for HTTPS remotes.
 * Only used for clone/push/pull/fetch when credentials are provided.
 */
function buildAuthUrl(url: string, creds: ResolvedCredentials): string {
  if (!creds.username && !creds.password) return url;
  if (!url.startsWith('https://')) return url;

  try {
    const parsed = new URL(url);
    if (creds.username) parsed.username = encodeURIComponent(creds.username);
    if (creds.password) parsed.password = encodeURIComponent(creds.password);
    return parsed.toString();
  } catch {
    return url;
  }
}

function getRepoPath(params: Record<string, any>): string {
  return params.repositoryPath || '';
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function gitAdd(params: Record<string, any>): Promise<ExecuteResponse> {
  const repoPath = getRepoPath(params);
  if (!repoPath) return { success: false, error: 'repositoryPath is required' };

  const paths = (params.pathsToAdd || '.').split(',').map((p: string) => p.trim());
  const result = await runGit(['add', ...paths], repoPath);

  if (!result.success) return { success: false, error: `git add failed: ${result.stderr}` };
  return { success: true, data: { added: paths, message: result.stdout || 'Files staged' } };
}

async function gitClone(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const repoPath = getRepoPath(params);
  if (!repoPath) return { success: false, error: 'repositoryPath (destination) is required' };
  if (!params.sourceRepository) return { success: false, error: 'sourceRepository URL is required' };

  const url = buildAuthUrl(params.sourceRepository, creds);
  const args = ['clone', url, repoPath];

  const options = params.options || {};
  if (options.branch) args.push('--branch', options.branch);

  // Run from parent dir since repoPath doesn't exist yet
  const path = await import('path');
  const parentDir = path.dirname(repoPath);

  const result = await runGit(args, parentDir);
  if (!result.success) return { success: false, error: `git clone failed: ${result.stderr}` };

  return { success: true, data: { clonedTo: repoPath, message: result.stderr || 'Repository cloned' } };
}

async function gitCommit(params: Record<string, any>): Promise<ExecuteResponse> {
  const repoPath = getRepoPath(params);
  if (!repoPath) return { success: false, error: 'repositoryPath is required' };
  if (!params.message) return { success: false, error: 'commit message is required' };

  const result = await runGit(['commit', '-m', params.message], repoPath);
  if (!result.success) return { success: false, error: `git commit failed: ${result.stderr}` };

  return { success: true, data: { message: result.stdout } };
}

async function gitFetch(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const repoPath = getRepoPath(params);
  if (!repoPath) return { success: false, error: 'repositoryPath is required' };

  // If credentials provided, set remote URL temporarily
  if (creds.username || creds.password) {
    const remoteResult = await runGit(['remote', 'get-url', 'origin'], repoPath);
    if (remoteResult.success) {
      const authUrl = buildAuthUrl(remoteResult.stdout, creds);
      await runGit(['remote', 'set-url', 'origin', authUrl], repoPath);
    }
  }

  const result = await runGit(['fetch', '--all'], repoPath);
  if (!result.success) return { success: false, error: `git fetch failed: ${result.stderr}` };

  return { success: true, data: { message: result.stderr || result.stdout || 'Fetched' } };
}

async function gitLog(params: Record<string, any>): Promise<ExecuteResponse> {
  const repoPath = getRepoPath(params);
  if (!repoPath) return { success: false, error: 'repositoryPath is required' };

  const limit = params.returnAll ? 9999 : (params.limit || 50);
  const format = '--pretty=format:%H|%an|%ae|%aI|%s';
  const result = await runGit(['log', `-${limit}`, format], repoPath);

  if (!result.success) return { success: false, error: `git log failed: ${result.stderr}` };

  const commits = result.stdout
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const [hash, authorName, authorEmail, date, ...messageParts] = line.split('|');
      return {
        hash,
        authorName,
        authorEmail,
        date,
        message: messageParts.join('|'),
      };
    });

  return { success: true, data: commits, meta: { totalCommits: commits.length } };
}

async function gitPull(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const repoPath = getRepoPath(params);
  if (!repoPath) return { success: false, error: 'repositoryPath is required' };

  if (creds.username || creds.password) {
    const remoteResult = await runGit(['remote', 'get-url', 'origin'], repoPath);
    if (remoteResult.success) {
      const authUrl = buildAuthUrl(remoteResult.stdout, creds);
      await runGit(['remote', 'set-url', 'origin', authUrl], repoPath);
    }
  }

  const args = ['pull'];
  const options = params.options || {};
  if (options.force) args.push('--force');

  const result = await runGit(args, repoPath);
  if (!result.success) return { success: false, error: `git pull failed: ${result.stderr}` };

  return { success: true, data: { message: result.stdout || result.stderr } };
}

async function gitPush(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const repoPath = getRepoPath(params);
  if (!repoPath) return { success: false, error: 'repositoryPath is required' };

  if (creds.username || creds.password) {
    const remoteResult = await runGit(['remote', 'get-url', 'origin'], repoPath);
    if (remoteResult.success) {
      const authUrl = buildAuthUrl(remoteResult.stdout, creds);
      await runGit(['remote', 'set-url', 'origin', authUrl], repoPath);
    }
  }

  const args = ['push'];
  const options = params.options || {};
  if (options.force) args.push('--force');

  const result = await runGit(args, repoPath);
  if (!result.success) return { success: false, error: `git push failed: ${result.stderr}` };

  return { success: true, data: { message: result.stderr || result.stdout || 'Pushed' } };
}

async function gitStatus(params: Record<string, any>): Promise<ExecuteResponse> {
  const repoPath = getRepoPath(params);
  if (!repoPath) return { success: false, error: 'repositoryPath is required' };

  const result = await runGit(['status', '--porcelain=v1', '-b'], repoPath);
  if (!result.success) return { success: false, error: `git status failed: ${result.stderr}` };

  const lines = result.stdout.split('\n').filter(Boolean);
  const branchLine = lines.find(l => l.startsWith('##'));
  const branch = branchLine?.replace('## ', '').split('...')[0] || 'unknown';

  const files = lines
    .filter(l => !l.startsWith('##'))
    .map(l => ({
      status: l.substring(0, 2).trim(),
      path: l.substring(3),
    }));

  return {
    success: true,
    data: {
      branch,
      clean: files.length === 0,
      files,
      summary: {
        staged: files.filter(f => ['A', 'M', 'D', 'R'].includes(f.status[0])).length,
        modified: files.filter(f => f.status.includes('M')).length,
        untracked: files.filter(f => f.status === '??').length,
      },
    },
  };
}

async function gitSwitchBranch(params: Record<string, any>): Promise<ExecuteResponse> {
  const repoPath = getRepoPath(params);
  if (!repoPath) return { success: false, error: 'repositoryPath is required' };
  if (!params.branchName) return { success: false, error: 'branchName is required' };

  const options = params.options || {};
  const args = ['checkout'];
  if (options.createBranch !== false) args.push('-B');
  args.push(params.branchName);

  const result = await runGit(args, repoPath);
  if (!result.success) return { success: false, error: `git checkout failed: ${result.stderr}` };

  return { success: true, data: { branch: params.branchName, message: result.stderr || result.stdout } };
}

async function gitTag(params: Record<string, any>): Promise<ExecuteResponse> {
  const repoPath = getRepoPath(params);
  if (!repoPath) return { success: false, error: 'repositoryPath is required' };
  if (!params.name) return { success: false, error: 'tag name is required' };

  const result = await runGit(['tag', params.name], repoPath);
  if (!result.success) return { success: false, error: `git tag failed: ${result.stderr}` };

  return { success: true, data: { tag: params.name, message: result.stdout || 'Tag created' } };
}
