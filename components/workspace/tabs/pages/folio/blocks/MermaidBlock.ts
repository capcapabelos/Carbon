import { BlockEditorAPI } from './types';

export function buildMermaidDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  const existingCode = wrapper.getAttribute('data-mermaid-code') || settings?.code || '';
  wrapper.innerHTML = '';
  wrapper.style.cssText = 'margin:12px 0;border-radius:10px;overflow:hidden;border:1px solid var(--ws-border);';

  // ── Header bar ──────────────────────────────────────────────────────
  const header = document.createElement('div');
  header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:8px 14px;background:var(--ws-bg-subtle);font-size:12px;color:var(--ws-text-secondary);border-bottom:1px solid var(--ws-border);';

  const titleEl = document.createElement('div');
  titleEl.style.cssText = 'display:flex;align-items:center;gap:6px;font-weight:600;';
  titleEl.innerHTML = '📊 <span>Mermaid Diagram</span>';
  header.appendChild(titleEl);

  // Toggle between code and preview
  const isPreview = wrapper.getAttribute('data-mermaid-view') === 'preview';

  const toggleBtn = document.createElement('button');
  toggleBtn.textContent = isPreview ? '✏️ Edit' : '👁 Preview';
  toggleBtn.style.cssText = 'background:rgba(0,0,0,0.06);border:none;border-radius:4px;padding:3px 10px;font-size:11px;cursor:pointer;color:var(--ws-text-secondary);font-family:inherit;';
  toggleBtn.onmouseover = () => { toggleBtn.style.background = 'rgba(0,0,0,0.1)'; };
  toggleBtn.onmouseout = () => { toggleBtn.style.background = 'rgba(0,0,0,0.06)'; };
  toggleBtn.onclick = (e) => {
    e.stopPropagation();
    wrapper.setAttribute('data-mermaid-view', isPreview ? 'edit' : 'preview');
    buildMermaidDOM(wrapper, { ...settings, code: wrapper.getAttribute('data-mermaid-code') || existingCode }, editorAPI);
  };
  header.appendChild(toggleBtn);

  wrapper.appendChild(header);

  // ── PREVIEW MODE ─────────────────────────────────────────────────────
  if (isPreview && existingCode.trim()) {
    const previewBox = document.createElement('div');
    previewBox.style.cssText = 'display:flex;justify-content:center;padding:20px;background:var(--ws-bg);min-height:80px;overflow:auto;';

    import('mermaid').then((mermaidObj) => {
      const mermaid = mermaidObj.default;
      mermaid.initialize({ startOnLoad: false, theme: 'default' });
      const id = 'mermaid-' + Math.random().toString(36).substring(2, 9);
      mermaid.render(id, existingCode).then(({ svg }) => {
        previewBox.innerHTML = svg;
      }).catch((err) => {
        previewBox.innerHTML = `<div style="color:#dc3232;font-size:12px;font-family:monospace;white-space:pre-wrap;padding:8px;">❌ ${err.message || 'Syntax Error'}</div>`;
      });
    }).catch(() => {
      previewBox.innerHTML = '<div style="color:var(--ws-text-tertiary);font-size:13px;padding:16px;text-align:center;">Mermaid library not available. Install with: npm install mermaid</div>';
    });

    wrapper.appendChild(previewBox);
    return;
  }

  // ── EDIT MODE (default) ──────────────────────────────────────────────
  const editorContainer = document.createElement('div');
  editorContainer.style.cssText = 'background:#0d0d1a;position:relative;';

  const textarea = document.createElement('textarea');
  textarea.style.cssText = [
    'width:100%;min-height:120px;max-height:400px;',
    'padding:14px 16px;background:transparent;',
    'color:#e2e8f0;border:none;outline:none;',
    'font-family:"Fira Code","Cascadia Code","JetBrains Mono",monospace;',
    'font-size:13px;line-height:1.7;resize:vertical;tab-size:2;',
    'scrollbar-width:thin;',
  ].join('');
  textarea.value = existingCode;
  textarea.spellcheck = false;
  textarea.placeholder = `graph TD
    A[Start] --> B{Decision}
    B -->|Yes| C[OK]
    B -->|No| D[Cancel]`;

  textarea.addEventListener('input', () => {
    settings.code = textarea.value;
    wrapper.setAttribute('data-mermaid-code', textarea.value);
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
    // Auto-resize
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 400)}px`;
  });
  textarea.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      textarea.value = textarea.value.substring(0, start) + '  ' + textarea.value.substring(end);
      textarea.selectionStart = textarea.selectionEnd = start + 2;
    }
  });

  editorContainer.appendChild(textarea);
  wrapper.appendChild(editorContainer);

  // Auto-size on mount
  requestAnimationFrame(() => {
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, 100), 400)}px`;
  });

  // ── Help hint ─────────────────────────────────────────────────────────
  const hint = document.createElement('div');
  hint.style.cssText = 'padding:6px 14px;font-size:11px;color:var(--ws-text-tertiary);background:var(--ws-bg-subtle);border-top:1px solid var(--ws-border);';
  hint.textContent = '💡 Tip: Write Mermaid syntax above, then click "Preview" to render your diagram.';
  wrapper.appendChild(hint);
}