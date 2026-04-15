// scripts/strip-dashboards-userid-queryparam.js
// Strip `userId=...` from every fetch URL targeting /api/dashboards.
// Identical surgical pattern used on /api/model, /api/studio, /api/datasets.
// Endpoints already ignore the param — this is cosmetic cleanup.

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
  ...walk(path.join(process.cwd(), 'app')),
];

let changed = 0;
let replacements = 0;

for (const file of files) {
  let src = fs.readFileSync(file, 'utf8');
  const before = src;

  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('/api/dashboards')) continue;
    const orig = lines[i];

    let next = orig.replace(/\?userId=[^&'"`)]+&/g, '?');
    next = next.replace(/&userId=[^&'"`)]+/g, '');
    next = next.replace(/\?userId=[^&'"`)]+/g, '');

    if (next !== orig) {
      lines[i] = next;
      replacements++;
    }
  }

  src = lines.join('\n');
  if (src !== before) {
    fs.writeFileSync(file, src, 'utf8');
    changed++;
    console.log(`modified: ${path.relative(process.cwd(), file)}`);
  }
}

console.log(`\nFiles changed: ${changed}`);
console.log(`Lines updated: ${replacements}`);
