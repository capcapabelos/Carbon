// "Download as CSV" — client trigger for the dataset CSV export engine
// (GET /api/datasets/[id]/export). Fetches the attachment (same-origin →
// session cookies ride along), then drives a browser download via an
// object URL. Surfaces failures as a toast. Kept free of workspace/shell
// context — it's a local browser action, not app navigation.

import { toast } from 'sonner';

export async function downloadDatasetCsv(datasetId: string, fallbackName: string): Promise<void> {
  try {
    const res = await fetch(`/api/datasets/${encodeURIComponent(datasetId)}/export`);
    if (!res.ok) {
      let message = `Download failed (HTTP ${res.status}).`;
      try {
        const body = await res.json();
        if (body?.message || body?.error) message = body.message ?? body.error;
      } catch { /* non-JSON body */ }
      toast.error('Could not download CSV', { description: message, duration: 6000 });
      return;
    }

    const blob = await res.blob();
    // Prefer the server-set filename (Content-Disposition); fall back to the
    // node's table name when the header isn't readable.
    const cd = res.headers.get('Content-Disposition') || '';
    const match = cd.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1]
      || `${(fallbackName || 'dataset').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120) || 'dataset'}.csv`;

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    toast.error('Could not download CSV', {
      description: err instanceof Error ? err.message : 'Network error.',
      duration: 6000,
    });
  }
}
