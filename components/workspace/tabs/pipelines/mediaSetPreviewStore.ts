// components/workspace/tabs/pipelines/mediaSetPreviewStore.ts
// Ephemeral, session-scoped store of object URLs for freshly-uploaded media
// set items. The node.data carries only file METADATA (JSON-serialisable);
// the actual bytes can't ride the spec, so the canvas stashes object URLs here
// at spawn time and the bottom-panel "Display media" view reads them to render
// real thumbnails. Lost on reload (URLs revoke with the document) — the view
// degrades to placeholder cards when an entry is absent.

export interface MediaPreviewItem {
  name: string;
  type: string;
  size: number;
  /** Object URL — present only for the current session, image types only. */
  url?: string;
}

const store = new Map<string, MediaPreviewItem[]>();

export function setMediaSetPreview(nodeId: string, items: MediaPreviewItem[]): void {
  store.set(nodeId, items);
}

export function getMediaSetPreview(nodeId: string): MediaPreviewItem[] | undefined {
  return store.get(nodeId);
}
