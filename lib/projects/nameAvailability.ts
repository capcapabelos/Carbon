// lib/projects/nameAvailability.ts
//
// Client helper for the inline-rename red-X / green-tick. Asks the
// server whether `name` is free for the artifact identified by its
// project_files id, in its own folder + type. Fail-OPEN: the live check
// is advisory only — the commit (PUT/PATCH) hits the unique index and is
// the real authority, so a transient check error must never show a false
// "taken".

export async function checkArtifactNameAvailable(
  fileId: string | null | undefined,
  name: string,
): Promise<boolean> {
  // Unsaved artifact (no file row yet) → nothing to collide with; the
  // server enforces uniqueness when it's first persisted.
  if (!fileId) return true;
  const trimmed = name.trim();
  if (!trimmed) return true;

  try {
    const res = await fetch(
      `/api/projects/name-available?fileId=${encodeURIComponent(fileId)}&name=${encodeURIComponent(trimmed)}`,
      { cache: 'no-store' },
    );
    if (!res.ok) return true;
    const body = await res.json().catch(() => ({} as any));
    return body?.available !== false;
  } catch {
    return true;
  }
}
