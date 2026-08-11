// components/workspace/tabs/mediaset/shared.ts
// Formatters shared across the Carbon-migrated DataAssetView pieces —
// ported unchanged from the legacy DataAssetView.tsx (same behavior, this
// pass only moves presentation to Carbon).
import { resolveMedia, extOf } from '@/lib/media/mediaTypes';

export interface ManifestItem {
  mediaItemRid: string;
  timestamp: string;
  path: string;
  mimeType: string;
  bytes: number;
}

export function parseRow(data: Record<string, any>): ManifestItem {
  let mimeType = 'application/octet-stream';
  let bytes = 0;
  try {
    const ref = typeof data.media_reference === 'string' ? JSON.parse(data.media_reference) : data.media_reference;
    if (ref && typeof ref === 'object') {
      mimeType = ref.mimeType || mimeType;
      bytes = Number(ref.bytes) || 0;
    }
  } catch { /* leave defaults */ }
  return {
    mediaItemRid: String(data.media_item_rid ?? ''),
    timestamp: String(data.timestamp ?? ''),
    path: String(data.path ?? ''),
    mimeType,
    bytes,
  };
}

export function fmtRelative(iso: string | null | undefined): string {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const mins = Math.floor((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))}${sizes[i]}`;
}

// "Image • PNG (.png)" when the set is uniform; "Multimodal" otherwise.
export function describeSchema(items: ManifestItem[], multimodal: boolean): string {
  if (multimodal) return 'Multimodal';
  if (items.length === 0) return '—';
  const fams = new Set<string>();
  const exts = new Set<string>();
  for (const it of items) {
    fams.add(resolveMedia({ mimeType: it.mimeType, path: it.path }).label);
    const e = extOf(it.path);
    if (e) exts.add(e);
  }
  if (fams.size === 1) {
    const fam = [...fams][0];
    if (exts.size === 1) {
      const e = [...exts][0];
      return `${fam} • ${e.toUpperCase()} (.${e})`;
    }
    return fam;
  }
  return 'Multimodal';
}

export function describeSize(count: number, bytes?: number | null, noun: string = 'item'): string {
  const itemsStr = `${count} ${noun}${count === 1 ? '' : 's'}`;
  const b = formatBytes(bytes);
  return b ? `${itemsStr} • ${b}` : itemsStr;
}
