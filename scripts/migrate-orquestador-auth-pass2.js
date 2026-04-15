// scripts/migrate-orquestador-auth-pass2.js
// Second pass for orquestador routes that the primary regex missed.
// Handles variants: different error copy ("User ID missing"), inline without
// try/catch, differently-named response shape.
//
// Same transformation as pass 1 — auth block only, rest untouched.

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
const files = walk(ROOT);

// Permissive regex:
//   const userId = (req|request).headers.get('X-User-Id');
//   if (!userId) return NextResponse.json(..., { status: 401 });
// Matches any error shape, multi or single line.
const AUTH_RE = new RegExp(
  [
    String.raw`\s*const\s+userId\s*=\s*(?:req|request)\.headers\.get\(\s*['"]X-User-Id['"]\s*\)\s*;?`,
    String.raw`\s*if\s*\(\s*!userId\s*\)\s*`,
    String.raw`return\s+NextResponse\.json\(\s*\{[^}]*\}\s*,\s*\{\s*status\s*:\s*401\s*\}\s*\)\s*;?`,
  ].join(''),
  'g',
);

const REPLACEMENT = `
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;
`;

let modified = 0;
let replacementsTotal = 0;
let skipped = 0;

for (const file of files) {
  let src = fs.readFileSync(file, 'utf8');
  const orig = src;

  if (/requirePermission/.test(src)) {
    skipped++;
    continue;
  }

  const matches = src.match(AUTH_RE);
  if (!matches || matches.length === 0) {
    continue;
  }

  src = src.replace(AUTH_RE, REPLACEMENT);
  replacementsTotal += matches.length;

  if (!/from\s+['"]@\/lib\/graphs\/auth['"]/.test(src)) {
    const importMatches = [...src.matchAll(/^import\s+.+?from\s+['"][^'"]+['"]\s*;?\s*$/gm)];
    if (importMatches.length > 0) {
      const last = importMatches[importMatches.length - 1];
      const insertAt = last.index + last[0].length;
      src = src.slice(0, insertAt) + `\nimport { requirePermission } from '@/lib/graphs/auth';` + src.slice(insertAt);
    } else {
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
console.log(`Modified:                    ${modified}`);
console.log(`Handler auth blocks swapped: ${replacementsTotal}`);
console.log(`Already migrated:            ${skipped}`);
