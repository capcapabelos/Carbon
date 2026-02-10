// components/dashboard/map/shared/constants.ts

export const VIEWS = [
  { id: 'signals',       label: 'Signals',   shortcut: '1', description: 'Source signal map' },
  { id: 'explorer',      label: 'Explorer',  shortcut: '2', description: 'Object browser' },
  { id: 'vertex',        label: 'Vertex',    shortcut: '3', description: 'Knowledge graph' },
  { id: 'cortex',        label: 'Cortex',    shortcut: '4', description: 'Pipeline intelligence' },
  { id: 'quiver',        label: 'Quiver',    shortcut: '5', description: 'Time-series' },
  { id: 'contour',       label: 'Contour',   shortcut: '6', description: 'Cohort analysis' },
  { id: 'gaia',          label: 'GAIA',      shortcut: '7', description: 'Geospatial' },
  { id: 'audit',         label: 'Audit',     shortcut: '8', description: 'System audit trail' },
] as const;

export type ViewId = typeof VIEWS[number]['id'];

export const CATEGORY_COLORS: Record<string, string> = {
  DOCUMENT: '#3b82f6', EMAIL: '#f59e0b', WEB: '#10b981', ECOMMERCE: '#8b5cf6',
  COMMUNICATION: '#ec4899', DATABASE: '#06b6d4', API: '#f97316', UNCATEGORIZED: '#6b7280',
};

export const OBJECT_COLORS: Record<string, string> = {
  person: '#3b82f6', organization: '#8b5cf6', product: '#10b981', location: '#f59e0b',
  event: '#ec4899', document: '#06b6d4', transaction: '#f97316', project: '#6366f1', default: '#6b7280',
};

export const SERVICE_ICONS: Record<string, string> = {
  notion: '📝', drive: '📁', box: '📦', cloudflare: '☁️', hubspot: '🟠', figma: '🎨',
  oracle: '🔴', mysql: '🐬', postgresql: '🐘', supabase: '⚡', dynamodb: '🟡', sqlserver: '🔷',
  gmail: '📧', shopify: '🛍️', slack: '💬', outlook: '📨', meta: '🔵', discord: '💜',
};

export const STATUS_COLORS: Record<string, string> = {
  processing: '#f59e0b', completed: '#10b981', failed: '#ef4444',
  ingested: '#3b82f6', extracted: '#6366f1', resolved: '#8b5cf6',
  enriched: '#a855f7', kinetic: '#ec4899', patterned: '#f97316', analyzed: '#10b981',
};

export const catColor = (c: string) => CATEGORY_COLORS[c] || CATEGORY_COLORS.UNCATEGORIZED;
export const objColor = (t: string) => OBJECT_COLORS[t] || OBJECT_COLORS.default;
export const serviceIcon = (t: string) => { for (const k of Object.keys(SERVICE_ICONS)) if (t.toLowerCase().startsWith(k)) return SERVICE_ICONS[k]; return null; };
export const relTime = (d: string) => { const m = Math.floor((Date.now() - new Date(d).getTime()) / 60000); if (m < 1) return 'now'; if (m < 60) return `${m}m`; const h = Math.floor(m / 60); if (h < 24) return `${h}h`; return `${Math.floor(h / 24)}d`; };
export const trunc = (s: string, n: number) => s.length <= n ? s : s.slice(0, n - 1) + '…';