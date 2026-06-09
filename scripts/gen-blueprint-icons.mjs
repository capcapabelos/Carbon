// scripts/gen-blueprint-icons.mjs
// ─────────────────────────────────────────────────────────────────────
// Deterministic generator: pulls EVERY Blueprint 16px icon path verbatim
// from the official @blueprintjs/icons package and emits a regenerable TS
// module consumed by IconColorPicker.tsx.
//
// Run:  node scripts/gen-blueprint-icons.mjs
// Bump: edit VERSION below to track a newer @blueprintjs/icons release.
// ─────────────────────────────────────────────────────────────────────
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const VERSION = '5.10.0';
const BASE = `https://unpkg.com/@blueprintjs/icons@${VERSION}`;
const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = process.argv[2] || resolve(
  __dirname,
  '../components/workspace/tabs/modelmanager/objecttype/blueprintIcons.generated.ts',
);

async function getText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.text();
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: n }, worker));
  return out;
}

function parsePathFile(js, name) {
  // Format: export default ["...","..."];\n//# sourceMappingURL=...
  const start = js.indexOf('[');
  const end = js.indexOf(']', start);
  if (start < 0 || end < 0) throw new Error(`unparseable path file: ${name}`);
  const arr = JSON.parse(js.slice(start, end + 1));
  if (!Array.isArray(arr) || arr.some(s => typeof s !== 'string')) {
    throw new Error(`bad path array: ${name}`);
  }
  return arr;
}

const main = async () => {
  console.error('Fetching icons.json…');
  const meta = JSON.parse(await getText(`${BASE}/icons.json`));
  console.error(`  ${meta.length} icons listed`);

  console.error('Fetching all 16px path files…');
  let failures = 0;
  const entries = await pool(meta, 24, async (m) => {
    try {
      const js = await getText(`${BASE}/lib/esm/generated/16px/paths/${m.iconName}.js`);
      return [m.iconName, parsePathFile(js, m.iconName), m.group];
    } catch (e) {
      failures++;
      console.error(`  ! ${m.iconName}: ${e.message}`);
      return null;
    }
  });

  const ok = entries.filter(Boolean);
  console.error(`  fetched ${ok.length} ok, ${failures} failed`);
  if (failures) throw new Error(`${failures} icon(s) failed to fetch — aborting`);

  // Validate: every path begins with a moveto command (M/m).
  for (const [name, paths] of ok) {
    for (const d of paths) {
      if (!/^[Mm]/.test(d.trim())) {
        throw new Error(`path for "${name}" does not start with moveto: ${d.slice(0, 12)}`);
      }
    }
  }

  // Alphabetical map for stable diffs.
  const sorted = [...ok].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  // Group buckets in icons.json order; icons alpha within their group.
  const groupOrder = [];
  const groups = new Map();
  const okNames = new Set(ok.map(e => e[0]));
  for (const m of meta) {
    if (!groups.has(m.group)) { groups.set(m.group, []); groupOrder.push(m.group); }
    if (okNames.has(m.iconName)) groups.get(m.group).push(m.iconName);
  }

  const L = [];
  L.push('// blueprintIcons.generated.ts');
  L.push('// ═══════════════════════════════════════════════════════════════════');
  L.push(`// AUTO-GENERATED from @blueprintjs/icons@${VERSION} — DO NOT EDIT BY HAND.`);
  L.push('// Regenerate with: node scripts/gen-blueprint-icons.mjs');
  L.push(`// Every 16px icon path, verbatim from the official package (${ok.length} icons).`);
  L.push('// ═══════════════════════════════════════════════════════════════════');
  L.push('');
  L.push('/** Every Blueprint 16px icon, name (kebab-case) → SVG path array (viewBox 0 0 16 16). */');
  L.push('export const BP_ICONS_16: Record<string, string[]> = {');
  for (const [name, paths] of sorted) {
    L.push(`  ${JSON.stringify(name)}: ${JSON.stringify(paths)},`);
  }
  L.push('};');
  L.push('');
  L.push('/** Blueprint icon names bucketed by the official `group` taxonomy (icons.json). */');
  L.push('export const BP_ICON_GROUPS: { group: string; icons: string[] }[] = [');
  for (const g of groupOrder) {
    const icons = groups.get(g);
    if (!icons || !icons.length) continue;
    L.push(`  { group: ${JSON.stringify(g)}, icons: ${JSON.stringify(icons)} },`);
  }
  L.push('];');
  L.push('');

  await writeFile(OUT, L.join('\n'), 'utf8');
  console.error(`\nWrote ${OUT}`);
  console.error(`  BP_ICONS_16: ${ok.length} icons`);
  console.error(`  BP_ICON_GROUPS: ${groupOrder.filter(g => groups.get(g)?.length).length} groups`);
};

main().catch(e => { console.error(e); process.exit(1); });
