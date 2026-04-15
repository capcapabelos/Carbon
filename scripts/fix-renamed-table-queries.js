// scripts/fix-renamed-table-queries.js
// Surgical fix: replace .eq('user_id', userId) → .eq('created_by', userId)
// ONLY when the query is against a table that was renamed in the workspace migration.
//
// Renamed tables (user_id → created_by): see 20260419_workspaces_direct_tables.sql
// Non-renamed tables (kept user_id): objects, link_types, object_pending_links,
//   object_links, canvas_workflows, chat_sessions, twin_view_config, net, user_projects,
//   object_extractions, and any other table that didn't get the rename.

const fs = require('fs');
const path = require('path');

const RENAMED_TABLES = new Set([
  'object_types',
  'graphs',
  'graph_catalogs',
  'graph_explorer',
  'graph_import_runs',
  'explorer_config',
  'datasets',
  'user_credentials',
  'api_connections',
  'project_files',
]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '.git') continue;
      walk(full, out);
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

const roots = ['app/api', 'lib'];
const files = roots.flatMap(r => walk(path.join(process.cwd(), r)));

let totalReplaced = 0;
let filesChanged = 0;

// Match the whole chain from .from('TABLE') up to .eq('user_id', userId),
// including any intermediate method calls on the chain.
// We process each chain statement separately.
const fromRegex = /\.from\(\s*['"]([a-zA-Z_]+)['"]\s*\)/g;

for (const file of files) {
  let src = fs.readFileSync(file, 'utf8');
  const original = src;

  // Strategy: split the file into "statements" that begin at .from(...)
  // and extend until the next .from(...) or end-of-file. Within each segment,
  // if the table is renamed, replace .eq('user_id', userId) with created_by.

  const parts = [];
  let lastIndex = 0;
  let m;
  fromRegex.lastIndex = 0;
  while ((m = fromRegex.exec(src)) !== null) {
    parts.push({ start: m.index, table: m[1] });
  }

  if (parts.length === 0) continue;

  let result = src.slice(0, parts[0].start);
  for (let i = 0; i < parts.length; i++) {
    const segStart = parts[i].start;
    const segEnd = i + 1 < parts.length ? parts[i + 1].start : src.length;
    let segment = src.slice(segStart, segEnd);
    if (RENAMED_TABLES.has(parts[i].table)) {
      const before = segment;
      segment = segment.replace(/\.eq\(\s*['"]user_id['"]\s*,\s*userId\s*\)/g, ".eq('created_by', userId)");
      if (before !== segment) {
        const count = (before.match(/\.eq\(\s*['"]user_id['"]\s*,\s*userId\s*\)/g) || []).length;
        totalReplaced += count;
      }
    }
    result += segment;
  }

  if (result !== original) {
    fs.writeFileSync(file, result, 'utf8');
    filesChanged++;
    console.log(`modified: ${path.relative(process.cwd(), file)}`);
  }
}

console.log(`\nTotal replacements: ${totalReplaced}`);
console.log(`Files changed: ${filesChanged}`);
