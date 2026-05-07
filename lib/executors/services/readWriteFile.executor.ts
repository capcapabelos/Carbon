// lib/executors/services/readWriteFile.executor.ts
// ============================================================================
// ReadWriteFile Executor — reads and writes files
//
// Design decision (Option B + C):
//   - Implemented for Docker worker context (Node.js with persistent filesystem)
//   - On Vercel serverless, /tmp is ephemeral (512MB, cleared between invocations)
//   - Files written here are NOT persistent in serverless — callers are warned
//   - Recommended use: only in self-hosted Docker worker environment
//
// For persistent file storage, use cloud nodes (AWS S3, Dropbox, OneDrive, etc.)
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';
import { promises as fs } from 'fs';
import path from 'path';

// Safe base directory — files should only be written inside /tmp or a configured dir
const SAFE_BASE_DIRS = ['/tmp', '/var/tmp'];

function isSafePath(filePath: string): boolean {
  const resolved = path.resolve(filePath);
  // Allow /tmp and user-configured working directories
  return SAFE_BASE_DIRS.some(base => resolved.startsWith(base)) ||
    resolved.startsWith(process.cwd());
}

export const readWriteFileExecutor: ServiceExecutor = {
  name: 'Read/Write Files from Disk',

  supportedOperations: [
    'readWriteFile:read',
    'readWriteFile:write',
    'readWriteFile:append',
    'readWriteFile:delete',
    'readWriteFile:exists',
  ],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const operation: string = parameters.operation || 'read';
      const filePath: string = parameters.fileName || parameters.filePath || '';

      if (!filePath) {
        return { success: false, error: 'File path is required.' };
      }

      // Security: prevent path traversal attacks
      const resolvedPath = path.resolve(filePath);
      if (!isSafePath(resolvedPath)) {
        return {
          success: false,
          error: `File path "${filePath}" is outside allowed directories. ` +
            'Files must be within /tmp or the working directory. ' +
            'For persistent storage, use cloud file nodes (S3, Dropbox, OneDrive).',
        };
      }

      // ── Check existence ────────────────────────────────────────────────
      if (operation === 'exists') {
        try {
          await fs.access(resolvedPath);
          return { success: true, data: { exists: true, path: resolvedPath } };
        } catch {
          return { success: true, data: { exists: false, path: resolvedPath } };
        }
      }

      // ── Delete file ────────────────────────────────────────────────────
      if (operation === 'delete') {
        await fs.unlink(resolvedPath);
        return {
          success: true,
          data: { deleted: true, path: resolvedPath },
          meta: { operation: 'delete' },
        };
      }

      // ── Write file ─────────────────────────────────────────────────────
      if (operation === 'write') {
        let content: string | Buffer;
        const encoding: BufferEncoding = parameters.encoding || 'utf8';
        const writeData = parameters.inputData ?? parameters.fileContent ?? '';

        if (typeof writeData === 'string') {
          content = writeData;
        } else if (Buffer.isBuffer(writeData)) {
          content = writeData;
        } else {
          // Serialize objects to JSON
          content = JSON.stringify(writeData, null, 2);
        }

        // Ensure directory exists
        await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
        await fs.writeFile(resolvedPath, content, { encoding });

        return {
          success: true,
          data: {
            written: true,
            path: resolvedPath,
            bytesWritten: Buffer.byteLength(content),
            // ⚠️ Serverless warning
            _warning: process.env.VERCEL
              ? 'Running on Vercel: file is written to ephemeral /tmp and will be deleted after this function invocation.'
              : undefined,
          },
          meta: { operation: 'write', encoding },
        };
      }

      // ── Append to file ─────────────────────────────────────────────────
      if (operation === 'append') {
        const appendData = parameters.inputData ?? parameters.fileContent ?? '';
        const appendContent = typeof appendData === 'string'
          ? appendData
          : JSON.stringify(appendData);
        const encoding: BufferEncoding = parameters.encoding || 'utf8';

        await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
        await fs.appendFile(resolvedPath, appendContent, { encoding });

        return {
          success: true,
          data: { appended: true, path: resolvedPath },
          meta: { operation: 'append', encoding },
        };
      }

      // ── Read file (default) ────────────────────────────────────────────
      const encoding: BufferEncoding = parameters.encoding || 'utf8';
      const readAsBinary: boolean = parameters.readAsBinary ?? false;

      let fileContent: string | string[];

      if (readAsBinary) {
        const buffer = await fs.readFile(resolvedPath);
        return {
          success: true,
          data: {
            binaryData: buffer.toString('base64'),
            mimeType: parameters.mimeType || 'application/octet-stream',
            fileName: path.basename(resolvedPath),
            fileSize: buffer.length,
          },
          meta: { operation: 'read', readAsBinary: true, fileSize: buffer.length },
        };
      }

      const raw = await fs.readFile(resolvedPath, { encoding });

      if (parameters.jsonParse) {
        try {
          const parsed = JSON.parse(raw);
          return {
            success: true,
            data: parsed,
            meta: { operation: 'read', encoding, parsed: true },
          };
        } catch {
          // Fall through — return as string if JSON parse fails
        }
      }

      fileContent = raw;

      const stats = await fs.stat(resolvedPath);

      return {
        success: true,
        data: {
          content: fileContent,
          fileName: path.basename(resolvedPath),
          filePath: resolvedPath,
          fileSize: stats.size,
          lastModified: stats.mtime.toISOString(),
        },
        meta: { operation: 'read', encoding, fileSize: stats.size },
      };

    } catch (err: any) {
      if (err.code === 'ENOENT') {
        return { success: false, error: `File not found: ${parameters.fileName || parameters.filePath}` };
      }
      if (err.code === 'EACCES') {
        return { success: false, error: `Permission denied: cannot access ${parameters.fileName || parameters.filePath}` };
      }
      return { success: false, error: `ReadWriteFile node error: ${err.message}` };
    }
  },
};
