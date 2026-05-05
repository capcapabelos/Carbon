// lib/graphs/cypher-compiler.ts
// ═══════════════════════════════════════════════════════════════════
// Compiles Explorer search chips into a valid Cypher query string.
//
// Chip patterns:
//   [Animal] — (any) → [Diet]
//   → MATCH (n0:Animal)-[r0]->(n1:Diet) RETURN n0, r0, n1 LIMIT 30
//
//   [Animal weight:50] — EATS → [Diet isCarnivore:true]
//   → MATCH (n0:Animal)-[r0:EATS]->(n1:Diet)
//     WHERE n0.weight CONTAINS '50' AND n1.isCarnivore CONTAINS 'true'
//     RETURN n0, r0, n1 LIMIT 30
//
//   [Animal] —*1..3→ [Diet]
//   → MATCH path = (n0:Animal)-[*1..3]->(n1:Diet)
//     RETURN nodes(path), relationships(path) LIMIT 30
// ═══════════════════════════════════════════════════════════════════

interface ChipNode {
  kind: 'node';
  label: string;
  filter?: { propName: string; value: string; dataType?: string };
}

interface ChipRel {
  kind: 'rel';
  label: string | null;
}

interface ChipPath {
  kind: 'path';
  minDepth: number;
  maxDepth: number;
}

type Chip = ChipNode | ChipRel | ChipPath;

function ident(s: string): string {
  return s.replace(/[^a-zA-Z0-9_]/g, '_');
}

function escape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function compileCypher(chips: Chip[], limit = 30): string {
  // Separate chips by type
  const nodeChips: (ChipNode & { idx: number })[] = [];
  const relChips: (ChipRel & { idx: number })[] = [];
  let pathChip: ChipPath | null = null;

  for (let i = 0; i < chips.length; i++) {
    const c = chips[i];
    if (c.kind === 'node') nodeChips.push({ ...c, idx: i });
    else if (c.kind === 'rel') relChips.push({ ...c, idx: i });
    else if (c.kind === 'path') pathChip = c;
  }

  if (nodeChips.length === 0) return '';

  // ── Single node (no relationships) ────────────────────────────
  if (nodeChips.length === 1) {
    const n = nodeChips[0];
    const alias = 'n0';
    const label = ident(n.label);
    let cypher = `MATCH (${alias}:${label})`;
    if (n.filter) {
      const isNumericOrBool = n.filter.dataType === 'number' || n.filter.dataType === 'boolean' || n.filter.dataType === 'date';
      const operator = isNumericOrBool ? '=' : 'CONTAINS';
      cypher += ` WHERE ${alias}.${ident(n.filter.propName)} ${operator} '${escape(n.filter.value)}'`;
    }
    cypher += ` RETURN ${alias} LIMIT ${limit}`;
    return cypher;
  }

  // ── Variable-length path ──────────────────────────────────────
  if (pathChip && nodeChips.length === 2) {
    const from = nodeChips[0];
    const to = nodeChips[1];
    const fromLabel = ident(from.label);
    const toLabel = ident(to.label);

    let cypher = `MATCH path = (n0:${fromLabel})-[*${pathChip.minDepth}..${pathChip.maxDepth}]->(n1:${toLabel})`;

    const wheres: string[] = [];
    if (from.filter) {
      const isNumericOrBool = from.filter.dataType === 'number' || from.filter.dataType === 'boolean' || from.filter.dataType === 'date';
      wheres.push(`n0.${ident(from.filter.propName)} ${isNumericOrBool ? '=' : 'CONTAINS'} '${escape(from.filter.value)}'`);
    }
    if (to.filter) {
      const isNumericOrBool = to.filter.dataType === 'number' || to.filter.dataType === 'boolean' || to.filter.dataType === 'date';
      wheres.push(`n1.${ident(to.filter.propName)} ${isNumericOrBool ? '=' : 'CONTAINS'} '${escape(to.filter.value)}'`);
    }
    if (wheres.length > 0) cypher += ` WHERE ${wheres.join(' AND ')}`;

    cypher += ` RETURN nodes(path) AS _nodes, relationships(path) AS _rels LIMIT ${limit}`;
    return cypher;
  }

  // ── Chain pattern: N — R → N — R → N ... ─────────────────────
  // Build MATCH clause by walking chips in order
  const aliases: { nodes: string[]; rels: string[] } = { nodes: [], rels: [] };
  let matchParts = '';
  let nodeIdx = 0;
  let relIdx = 0;

  for (let i = 0; i < chips.length; i++) {
    const chip = chips[i];
    if (chip.kind === 'node') {
      const alias = `n${nodeIdx}`;
      aliases.nodes.push(alias);
      if (nodeIdx === 0) {
        matchParts += `(${alias}:${ident(chip.label)})`;
      } else {
        matchParts += `(${alias}:${ident(chip.label)})`;
      }
      nodeIdx++;
    } else if (chip.kind === 'rel') {
      const alias = `r${relIdx}`;
      aliases.rels.push(alias);
      const relType = chip.label ? `:${ident(chip.label)}` : '';
      matchParts += `-[${alias}${relType}]->`;
      relIdx++;
    }
    // Skip path chips in chain mode
  }

  let cypher = `MATCH ${matchParts}`;

  // WHERE clauses from filters
  const wheres: string[] = [];
  let ni = 0;
  for (const chip of chips) {
    if (chip.kind === 'node') {
      if (chip.filter) {
        const isNumericOrBool = chip.filter.dataType === 'number' || chip.filter.dataType === 'boolean' || chip.filter.dataType === 'date';
        wheres.push(`n${ni}.${ident(chip.filter.propName)} ${isNumericOrBool ? '=' : 'CONTAINS'} '${escape(chip.filter.value)}'`);
      }
      ni++;
    }
  }
  if (wheres.length > 0) cypher += ` WHERE ${wheres.join(' AND ')}`;

  // RETURN all aliases
  const returnAliases = [...aliases.nodes, ...aliases.rels].join(', ');
  cypher += ` RETURN ${returnAliases} LIMIT ${limit}`;

  return cypher;
}
