// scripts/migrate-canvas-ui-auth.js
// Strip legacy `X-User-Id` header + `?userId=...` from all UI fetches
// targeting /api/canvas-workflows or /api/integrations/orquestador.
// Endpoints now use Clerk session via requirePermission — the header
// and query param are dead plumbing that could mask auth bugs.

const fs = require('fs');
const path = require('path');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.next' || e.name === '.git') continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(e.name)) out.push(full);
  }
  return out;
}

const files = [
  ...walk(path.join(process.cwd(), 'components')),
  ...walk(path.join(process.cwd(), 'hooks')),
  ...walk(path.join(process.cwd(), 'lib')),
];

let changed = 0;
let queryReplacements = 0;
let headerReplacements = 0;

for (const file of files) {
  let src = fs.readFileSync(file, 'utf8');
  const before = src;

  // Pass 1: strip `?userId=...` / `&userId=...` from canvas/orquestador URLs.
  // Only when the line mentions one of the target paths — avoid touching other fetches.
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes('/api/canvas-workflows') && !line.includes('/api/integrations/orquestador')) continue;
    const orig = line;
    let next = orig.replace(/\?userId=[^&'"`)]+&/g, '?');
    next = next.replace(/&userId=[^&'"`)]+/g, '');
    next = next.replace(/\?userId=[^&'"`)]+/g, '');
    if (next !== orig) {
      lines[i] = next;
      queryReplacements++;
    }
  }
  src = lines.join('\n');

  // Pass 2: strip the `X-User-Id` header from fetch invocations. The header is
  // no longer read by the server — Clerk session is the source of truth — so
  // leaving stale identity on the wire is misleading.
  //
  // Match shapes (all on a single line to avoid cross-statement damage):
  //   'X-User-Id': userId
  //   'X-User-Id': userId,
  //   "X-User-Id": userId,
  //   'X-User-Id': `${userId}`,
  //   'X-User-Id': expr,   ← any expression up to comma or closing brace
  src = src.replace(
    /(,\s*)?['"]X-User-Id['"]\s*:\s*[^,}\n]+(,)?/g,
    (match) => {
      headerReplacements++;
      // If the match starts with leading comma, drop the whole thing.
      // Otherwise (first prop in the object) drop the trailing comma too.
      return '';
    },
  );

  // Collapse any now-empty headers: { } that resulted from a single-entry strip.
  // Not strictly necessary but keeps the diff clean.
  src = src.replace(/headers\s*:\s*\{\s*,?\s*\}\s*,?/g, '');
  // Tidy double commas that the header strip may have introduced.
  src = src.replace(/,\s*,/g, ',');
  src = src.replace(/\{\s*,/g, '{');

  if (src !== before) {
    fs.writeFileSync(file, src, 'utf8');
    changed++;
    console.log(`modified: ${path.relative(process.cwd(), file)}`);
  }
}

console.log('');
console.log('─ Summary ───────────────────────────────');
console.log(`Files changed:            ${changed}`);
console.log(`?userId= query strips:    ${queryReplacements}`);
console.log(`X-User-Id header strips:  ${headerReplacements}`);
