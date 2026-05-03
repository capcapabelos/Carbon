import { BlockEditorAPI } from './types';

// ════════════════════════════════════════════════════════════════════
// WORKFLOW STATUS BLOCK — Live workflow execution status card
// ════════════════════════════════════════════════════════════════════
// Embeds a compact card showing a workflow's current status (active,
// paused, error), last run time, and node count. Fetches data from
// the existing /api/canvas-workflows/{id} endpoint.

export interface WorkflowStatusSettings {
  workflowId: string;
  workflowName: string;
  showLastRun: boolean;
}

const STATUS_BADGES: Record<string, { emoji: string; label: string; color: string; bg: string }> = {
  active:   { emoji: '🟢', label: 'Active',   color: '#22C55E', bg: 'rgba(34,197,94,0.08)'  },
  paused:   { emoji: '🟡', label: 'Paused',   color: '#EAB308', bg: 'rgba(234,179,8,0.08)'  },
  error:    { emoji: '🔴', label: 'Error',    color: '#EF4444', bg: 'rgba(239,68,68,0.08)'  },
  draft:    { emoji: '⚪', label: 'Draft',    color: '#6B7280', bg: 'rgba(107,114,128,0.08)' },
  archived: { emoji: '🗄️', label: 'Archived', color: '#6B7280', bg: 'rgba(107,114,128,0.08)' },
};

export function buildWorkflowStatusDOM(wrapper: HTMLElement, settings: WorkflowStatusSettings, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.margin = '16px 0';

  if (!settings?.workflowId) {
    // ── Empty state ──
    const ph = document.createElement('div');
    ph.style.cssText = 'border:1px dashed var(--ws-border);border-radius:8px;padding:32px;text-align:center;color:var(--ws-text-tertiary);background:var(--ws-bg-subtle);cursor:pointer;';
    ph.innerHTML = `
      <div style="font-size:28px;margin-bottom:8px">⚙️</div>
      <div style="font-size:14px;font-weight:500">Workflow Status</div>
      <div style="font-size:12px;margin-top:4px;">Select a workflow from the block properties panel</div>
    `;
    wrapper.appendChild(ph);
    return;
  }

  // ── Container (loading state first) ──
  const container = document.createElement('div');
  container.style.cssText = 'border:1px solid var(--ws-border-subtle, rgba(255,255,255,0.06));border-radius:10px;overflow:hidden;background:var(--ws-bg, #111);';

  const loading = document.createElement('div');
  loading.style.cssText = 'padding:24px;text-align:center;color:var(--ws-text-tertiary);font-size:12px;';
  loading.textContent = 'Loading workflow status…';
  container.appendChild(loading);
  wrapper.appendChild(container);

  // ── Fetch & render ──
  (async () => {
    try {
      const res = await fetch(`/api/canvas-workflows/${settings.workflowId}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const workflow = data.workflow || data;
      const status = workflow.status || 'draft';
      const badge = STATUS_BADGES[status] || STATUS_BADGES.draft;
      const nodeCount = workflow.nodes?.length || workflow.node_count || 0;
      const lastRun = workflow.last_run_at || workflow.lastRunAt || null;
      const totalRuns = workflow.total_runs || workflow.totalRuns || 0;
      const name = workflow.name || settings.workflowName || 'Untitled Workflow';

      container.innerHTML = '';

      // ── Header ──
      const header = document.createElement('div');
      header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid var(--ws-border, rgba(255,255,255,0.06));';

      const titleArea = document.createElement('div');
      titleArea.style.cssText = 'display:flex;align-items:center;gap:10px;min-width:0;';
      titleArea.innerHTML = `
        <div style="width:32px;height:32px;border-radius:8px;background:rgba(245,158,11,0.1);display:flex;align-items:center;justify-content:center;font-size:16px;flex-shrink:0;">⚡</div>
        <div style="min-width:0;">
          <div style="font-size:13px;font-weight:600;color:var(--ws-text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${name}</div>
          <div style="font-size:11px;color:var(--ws-text-quaternary);margin-top:1px;">${nodeCount} node${nodeCount !== 1 ? 's' : ''}</div>
        </div>
      `;
      header.appendChild(titleArea);

      // Status badge
      const badgeEl = document.createElement('div');
      badgeEl.style.cssText = `display:flex;align-items:center;gap:5px;padding:4px 10px;border-radius:20px;background:${badge.bg};font-size:11px;font-weight:600;color:${badge.color};flex-shrink:0;`;
      badgeEl.innerHTML = `<span style="font-size:8px;">${badge.emoji}</span> ${badge.label}`;
      header.appendChild(badgeEl);

      container.appendChild(header);

      // ── Body — stats ──
      if (settings.showLastRun !== false) {
        const body = document.createElement('div');
        body.style.cssText = 'display:flex;gap:0;';

        // Stat card helper
        const statCard = (label: string, value: string, icon: string) => {
          const card = document.createElement('div');
          card.style.cssText = 'flex:1;padding:12px 16px;border-right:1px solid var(--ws-border-subtle, rgba(255,255,255,0.04));';
          card.innerHTML = `
            <div style="font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;color:var(--ws-text-quaternary);margin-bottom:4px;">${icon} ${label}</div>
            <div style="font-size:14px;font-weight:600;color:var(--ws-text);">${value}</div>
          `;
          return card;
        };

        const lastRunStr = lastRun
          ? new Date(lastRun).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
          : '—';

        body.appendChild(statCard('Last Run', lastRunStr, '🕐'));
        body.appendChild(statCard('Total Runs', totalRuns.toLocaleString(), '📊'));
        body.appendChild(statCard('Status', badge.label, badge.emoji));

        // Remove last border-right
        const cards = body.children;
        if (cards.length > 0) {
          (cards[cards.length - 1] as HTMLElement).style.borderRight = 'none';
        }

        container.appendChild(body);
      }
    } catch (err: any) {
      container.innerHTML = `<div style="padding:20px;text-align:center;color:#dc3232;font-size:12px;">⚠ Failed to load workflow: ${err.message || 'Unknown error'}</div>`;
    }
  })();
}
