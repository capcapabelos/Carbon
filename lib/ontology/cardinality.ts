// lib/ontology/cardinality.ts
// Canonical cardinality helpers — the single source of truth for how a
// link's cardinality is rendered across every ontology surface (Object
// Explorer, the canvas link modal, …). Maps a stored cardinality to the
// regulation Blueprint cardinality icons (one-to-one / one-to-many /
// many-to-one / many-to-many) and to a human label. Icon keys are
// hyphenated; stored cardinality is underscored, so callers resolve
// through cardinalityIconName().

export const CARDINALITY_LABEL: Record<string, string> = {
  one_to_one: 'One to one',
  one_to_many: 'One to many',
  many_to_one: 'Many to one',
  many_to_many: 'Many to many',
};

const ICON_KEYS = new Set(['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many']);

export function cardinalityIconName(card: string): string {
  const key = (card || '').replace(/_/g, '-');
  return ICON_KEYS.has(key) ? key : 'one-to-many';
}

// Re-express a source→target cardinality from the current type's point of
// view. When the current type is the link target, the two halves swap
// (a many_to_one link reads as one_to_many looking back from the target).
export function orientCardinality(card: string, currentIsSource: boolean): string {
  const c = card || 'many_to_one';
  if (currentIsSource) return c;
  const [a = 'many', b = 'one'] = c.split('_to_');
  return `${b}_to_${a}`;
}
