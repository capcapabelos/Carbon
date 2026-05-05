import { BlockEditorAPI } from './types';

// ════════════════════════════════════════════════════════════════════
// QUERY RESULT BLOCK — Live dataset mini-table embed
// ════════════════════════════════════════════════════════════════════
// Embeds a compact, read-only table showing the first N rows from a
// selected dataset. Fetches data via the existing /api/datasets endpoint.
// Supports manual refresh and auto-refresh (polling).

export interface QueryResultSettings {
  datasetId: string;
  datasetName: string;
  maxRows: number;
  autoRefresh: boolean;
  lastRefreshed: string;
}

let refreshTimers = new Map<string, ReturnType<typeof setInterval>>();

export function buildQueryResultDOM(wrapper: HTMLElement, settings: QueryResultSettings, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.margin = '16px 0';

  // Clean up existing timer for this block
  const blockId = wrapper.getAttribute('data-block-id') || '';
  if (refreshTimers.has(blockId)) {
    clearInterval(refreshTimers.get(blockId)!);
    refreshTimers.delete(blockId);
  }

  if (!settings?.datasetId) {
    // ── Empty state ──
    const ph = document.createElement('div');
    ph.style.cssText = 'border:1px dashed var(--ws-border);border-radius:8px;padding:32px;text-align:center;color:var(--ws-text-tertiary);background:var(--ws-bg-subtle);cursor:pointer;';
    ph.innerHTML = `
      <div style="font-size:28px;margin-bottom:8px">📊</div>
      <div style="font-size:14px;font-weight:500">Query Result</div>
      <div style="font-size:12px;margin-top:4px;">Select a dataset from the block properties panel</div>
    `;
    wrapper.appendChild(ph);
    return;
  }

  // ── Container ──
  const container = document.createElement('div');
  container.style.cssText = 'border:1px solid var(--ws-border-subtle, rgba(255,255,255,0.06));border-radius:10px;overflow:hidden;background:var(--ws-bg, #111);';

  // ── Header ──
  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:10px 16px;background:var(--ws-bg-subtle, rgba(255,255,255,0.03));border-bottom:1px solid var(--ws-border, rgba(255,255,255,0.06));gap:8px;';

  const titleArea = document.createElement('div');
  titleArea.style.cssText = 'display:flex;align-items:center;gap:8px;min-width:0;';
  titleArea.innerHTML = `
    <span style="font-size:14px;">📋</span>
    <span style="font-size:13px;font-weight:600;color:var(--ws-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${settings.datasetName || 'Dataset'}</span>
  `;
  header.appendChild(titleArea);

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';

  const statusSpan = document.createElement('span');
  statusSpan.style.cssText = 'font-size:10px;color:var(--ws-text-quaternary);white-space:nowrap;';
  statusSpan.textContent = 'Loading…';
  actions.appendChild(statusSpan);

  const refreshBtn = document.createElement('button');
  refreshBtn.textContent = '↻';
  refreshBtn.title = 'Refresh data';
  refreshBtn.style.cssText = 'background:rgba(255,255,255,0.06);border:none;border-radius:4px;padding:4px 8px;font-size:13px;cursor:pointer;color:var(--ws-text-secondary);transition:background 0.15s;';
  refreshBtn.onmouseover = () => { refreshBtn.style.background = 'rgba(255,255,255,0.1)'; };
  refreshBtn.onmouseout = () => { refreshBtn.style.background = 'rgba(255,255,255,0.06)'; };
  actions.appendChild(refreshBtn);

  header.appendChild(actions);
  container.appendChild(header);

  // ── Table body (loading state) ──
  const tableWrap = document.createElement('div');
  tableWrap.style.cssText = 'max-height:340px;overflow:auto;scrollbar-width:thin;';

  const loadingDiv = document.createElement('div');
  loadingDiv.style.cssText = 'padding:24px;text-align:center;color:var(--ws-text-tertiary);font-size:12px;';
  loadingDiv.textContent = 'Fetching data…';
  tableWrap.appendChild(loadingDiv);
  container.appendChild(tableWrap);
  wrapper.appendChild(container);

  // ── Fetch & render ──
  const maxRows = settings.maxRows || 10;

  const fetchAndRender = async () => {
    statusSpan.textContent = 'Loading…';
    try {
      const res = await fetch(`/api/datasets?datasetId=${settings.datasetId}&rows=true&pageSize=${maxRows}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const rows: any[] = data.rows || data.data || [];
      const columns: string[] = data.columns || (rows.length > 0 ? Object.keys(rows[0]) : []);

      tableWrap.innerHTML = '';

      if (rows.length === 0) {
        tableWrap.innerHTML = '<div style="padding:20px;text-align:center;color:var(--ws-text-quaternary);font-size:12px;">No data rows found</div>';
      } else {
        const table = document.createElement('table');
        table.style.cssText = 'width:100%;border-collapse:collapse;font-size:12px;';

        // Header row
        const thead = document.createElement('thead');
        const hrow = document.createElement('tr');
        columns.forEach(col => {
          const th = document.createElement('th');
          th.textContent = col;
          th.style.cssText = 'text-align:left;padding:8px 12px;font-size:11px;font-weight:600;color:var(--ws-text-secondary);background:var(--ws-bg-subtle, rgba(255,255,255,0.02));border-bottom:1px solid var(--ws-border);white-space:nowrap;position:sticky;top:0;';
          hrow.appendChild(th);
        });
        thead.appendChild(hrow);
        table.appendChild(thead);

        // Data rows
        const tbody = document.createElement('tbody');
        rows.forEach((row, ri) => {
          const tr = document.createElement('tr');
          tr.style.cssText = ri % 2 === 0 ? '' : 'background:rgba(255,255,255,0.015);';
          columns.forEach(col => {
            const td = document.createElement('td');
            const val = row[col];
            td.textContent = val === null || val === undefined ? '—' : String(val);
            td.style.cssText = 'padding:6px 12px;border-bottom:1px solid var(--ws-border-subtle, rgba(255,255,255,0.04));color:var(--ws-text);max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        tableWrap.appendChild(table);
      }

      const now = new Date();
      const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      statusSpan.textContent = `${rows.length} row${rows.length !== 1 ? 's' : ''} · ${timeStr}`;

      // Persist last refresh time
      settings.lastRefreshed = now.toISOString();
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    } catch (err: any) {
      tableWrap.innerHTML = `<div style="padding:20px;text-align:center;color:#dc3232;font-size:12px;">⚠ Failed to load: ${err.message || 'Unknown error'}</div>`;
      statusSpan.textContent = 'Error';
    }
  };

  // Initial fetch
  fetchAndRender();

  // Refresh button
  refreshBtn.onclick = (e) => {
    e.stopPropagation();
    fetchAndRender();
  };

  // Auto-refresh polling (30s)
  if (settings.autoRefresh) {
    const timer = setInterval(fetchAndRender, 30000);
    refreshTimers.set(blockId, timer);
  }
}
