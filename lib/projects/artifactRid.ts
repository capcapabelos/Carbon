// lib/projects/artifactRid.ts
// ═══════════════════════════════════════════════════════════════════
// Resource identifier (RID) for a project_files artifact — Foundry-style,
// transmuted to the Node paradigm:
//
//   ri.node.main.<kind>.<uuid>
//
//   · `node` — the product namespace.
//   · `main` — the instance.
//   · `<kind>` — the artifact type, hyphenated (object_type → object-type,
//                training_run → training-run, …) so it reads like Foundry's
//                `media-set` / `source` resource kinds.
//   · `<uuid>` — the project_files id.
//
// Folders aren't a typed resource — they're identified by their bare UUID.
// ═══════════════════════════════════════════════════════════════════

export function buildArtifactRid(type: string, fileId: string): string {
  if (type === 'folder') return fileId;
  const kind = type.replace(/_/g, '-');
  return `ri.node.main.${kind}.${fileId}`;
}
