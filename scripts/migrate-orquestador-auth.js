// scripts/migrate-orquestador-auth.js
// Adds Clerk-session auth to every orquestador route in one surgical pass.
//
// Before (every route):
//
//   import { NextRequest, NextResponse } from 'next/server';
//   import { getXxxCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
//
//   export async function POST(req: NextRequest) {
//     try {
//       const userId = req.headers.get('X-User-Id');
//       if (!userId) return NextResponse.json({ success: false, error: 'User ID required' }, { status: 401 });
//
// After:
//
//   import { NextRequest, NextResponse } from 'next/server';
//   import { getXxxCredentials, validateCredentials } from '@/lib/canvas/helper/credentials';
//   import { requirePermission } from '@/lib/graphs/auth';
//
//   export async function POST(req: NextRequest) {
//     try {
//       const ctx = await requirePermission('write');
//       if (!ctx.ok) return ctx.response;
//       const { userId, workspaceId } = ctx;
//
// The rest of each handler (body parsing, external API call, response) is
// untouched — these routes are thin relays around external SDKs and the only
// cross-cutting concern being changed is the auth layer. Credential lookup
// still funnels through getUserCredentials(userId, ...) which itself sits on
// supabase service-role and RLS-bypass — that's a follow-up for workspace-
// aware credential selection, not blocking for this migration.

const fs = require('fs');
const path = require('path');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.name === 'route.ts') out.push(full);
  }
  return out;
}

const ROOT = path.join(process.cwd(), 'app', 'api', 'integrations', 'orquestador');
if (!fs.existsSync(ROOT)) {
  console.error(`orquestador root not found: ${ROOT}`);
  process.exit(1);
}

const files = walk(ROOT);

// Regex to match the legacy auth block. Tolerant of formatting variants:
//   · one-line or multi-line
//   · `req.headers` or `request.headers`
//   · optional blank line between `const userId = ...` and the `if`
const AUTH_RE = new RegExp(
  [
    String.raw`\s*const\s+userId\s*=\s*(?:req|request)\.headers\.get\(\s*['"]X-User-Id['"]\s*\)\s*;?`,
    String.raw`\s*if\s*\(\s*!userId\s*\)\s*\{?\s*`,
    String.raw`\s*return\s+NextResponse\.json\(\s*\{\s*success\s*:\s*false\s*,\s*error\s*:\s*['"]User ID required['"]\s*\}\s*,\s*\{\s*status\s*:\s*401\s*\}\s*\)\s*;?\s*`,
    String.raw`\s*\}?\s*;?`,
  ].join(''),
  'g',
);

const REPLACEMENT = `
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;
`;

let modified = 0;
let skippedAlreadyMigrated = 0;
let skippedNoMatch = 0;
let replacementsTotal = 0;

for (const file of files) {
  let src = fs.readFileSync(file, 'utf8');
  const orig = src;

  // Already migrated — skip.
  if (/from\s+['"]@\/lib\/graphs\/auth['"]/.test(src) && /requirePermission/.test(src)) {
    skippedAlreadyMigrated++;
    continue;
  }

  // Count matches; multi-handler files (GET + POST) need multiple replacements.
  const matches = src.match(AUTH_RE);
  if (!matches || matches.length === 0) {
    skippedNoMatch++;
    continue;
  }

  // Replace auth block(s)
  src = src.replace(AUTH_RE, REPLACEMENT);
  replacementsTotal += matches.length;

  // Inject requirePermission import just after the last existing import line.
  if (!/from\s+['"]@\/lib\/graphs\/auth['"]/.test(src)) {
    const importMatches = [...src.matchAll(/^import\s+.+?from\s+['"][^'"]+['"]\s*;?\s*$/gm)];
    if (importMatches.length > 0) {
      const last = importMatches[importMatches.length - 1];
      const insertAt = last.index + last[0].length;
      src = src.slice(0, insertAt) + `\nimport { requirePermission } from '@/lib/graphs/auth';` + src.slice(insertAt);
    } else {
      // No imports — put it at the top.
      src = `import { requirePermission } from '@/lib/graphs/auth';\n` + src;
    }
  }

  if (src !== orig) {
    fs.writeFileSync(file, src, 'utf8');
    modified++;
    console.log(`modified (${matches.length} handler${matches.length === 1 ? '' : 's'}): ${path.relative(process.cwd(), file)}`);
  }
}

console.log('');
console.log('─ Summary ───────────────────────────────');
console.log(`Total route.ts files:        ${files.length}`);
console.log(`Modified:                    ${modified}`);
console.log(`Handler auth blocks swapped: ${replacementsTotal}`);
console.log(`Already migrated (skipped):  ${skippedAlreadyMigrated}`);
console.log(`No match (skipped):          ${skippedNoMatch}`);
