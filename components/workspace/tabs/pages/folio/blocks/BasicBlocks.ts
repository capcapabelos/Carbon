import { BlockEditorAPI, QuoteSettings, CodeBlockSettings, MathEquationSettings } from './types';

// ════════════════════════════════════════════════════════════════════
// BOOKMARK BLOCK
// ════════════════════════════════════════════════════════════════════
export function buildBookmarkDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.margin = '8px 0';

  if (!settings?.url) {
    const ph = document.createElement('div');
    ph.style.cssText = 'border:1px dashed var(--ws-border);border-radius:8px;padding:20px;text-align:center;color:var(--ws-text-tertiary);background:var(--ws-bg-subtle);cursor:pointer;';
    ph.innerHTML = `<div style="font-size:24px;margin-bottom:6px">🔖</div><div style="font-size:13px;font-weight:500">Add Bookmark URL</div><div style="font-size:12px;margin-top:4px;">Paste any link to create a card preview</div>`;

    const inp = document.createElement('input');
    inp.type = 'text'; inp.placeholder = 'https://...';
    inp.style.cssText = 'display:block;width:100%;max-width:400px;margin:12px auto 0;padding:8px 12px;border:1px solid var(--ws-border-strong);border-radius:6px;background:var(--ws-bg);color:var(--ws-text);outline:none;font-size:13px;';
    inp.onclick = e => e.stopPropagation();
    inp.onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const url = inp.value.trim();
        if (!url) return;
        const s = { ...settings, url };
        wrapper.setAttribute('data-block-settings', JSON.stringify(s));
        buildBookmarkDOM(wrapper, s, editorAPI);
        wrapper.dispatchEvent(new Event('input', { bubbles: true }));
      }
      e.stopPropagation();
    };
    ph.appendChild(inp);
    wrapper.appendChild(ph);
  } else {
    const card = document.createElement('a');
    card.href = settings.url; card.target = '_blank'; card.rel = 'noopener noreferrer';
    card.style.cssText = 'display:flex;border:1px solid var(--ws-border);border-radius:8px;text-decoration:none;color:var(--ws-text);overflow:hidden;background:var(--ws-bg);transition:border-color 0.15s;';
    card.onmouseover = () => { card.style.borderColor = 'var(--ws-primary)'; };
    card.onmouseout = () => { card.style.borderColor = 'var(--ws-border)'; };

    let hostname = '';
    try { hostname = new URL(settings.url).hostname; } catch { hostname = settings.url; }

    card.innerHTML = `
      <div style="padding:14px 18px;flex:1;display:flex;flex-direction:column;justify-content:center;gap:4px;">
        <div style="font-size:14px;font-weight:600;">${settings.title || hostname}</div>
        <div style="font-size:12px;color:var(--ws-text-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${settings.description || settings.url}</div>
        <div style="font-size:11px;color:var(--ws-text-tertiary);display:flex;align-items:center;gap:4px;margin-top:2px;">
          🌐 <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${settings.url}</span>
        </div>
      </div>
    `;
    wrapper.appendChild(card);
  }
}

// ════════════════════════════════════════════════════════════════════
// CHART BLOCK (placeholder — interactive canvas rendering pending)
// ════════════════════════════════════════════════════════════════════
export function buildChartDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.margin = '16px 0';

  if (!settings?.dataJson) {
    const ph = document.createElement('div');
    ph.style.cssText = 'border:1px dashed var(--ws-border);border-radius:8px;padding:40px;text-align:center;color:var(--ws-text-tertiary);background:var(--ws-bg-subtle);cursor:pointer;';
    ph.innerHTML = `<div style="font-size:32px;margin-bottom:8px">📈</div><div style="font-size:14px;font-weight:500">Add Chart Data (JSON)</div><div style="font-size:12px;margin-top:4px;">Click the block properties panel to configure</div>`;
    wrapper.appendChild(ph);
  } else {
    const ph = document.createElement('div');
    ph.style.cssText = 'border:1px solid var(--ws-border-subtle);border-radius:8px;padding:32px;text-align:center;color:var(--ws-text-secondary);background:var(--ws-bg);';
    ph.innerHTML = `<div style="font-size:36px;margin-bottom:8px">📊</div><div style="font-size:14px;font-weight:600;text-transform:uppercase;">${settings.type || 'Bar'} Chart</div><div style="font-size:12px;margin-top:6px;color:var(--ws-text-tertiary);">Chart rendering coming soon.</div>`;
    wrapper.appendChild(ph);
  }
}

// ════════════════════════════════════════════════════════════════════
// CHECKLIST BLOCK
// ════════════════════════════════════════════════════════════════════
function buildChecklistItem(item: any, wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;padding:4px 0;border-radius:4px;';

  // Custom checkbox
  const cbWrap = document.createElement('div');
  cbWrap.style.cssText = 'padding-top:1px;flex-shrink:0;';

  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = item.checked;
  cb.style.cssText = 'width:16px;height:16px;cursor:pointer;accent-color:var(--ws-primary);margin:0;';

  cb.addEventListener('change', () => {
    item.checked = cb.checked;
    textInput.style.textDecoration = cb.checked ? 'line-through' : 'none';
    textInput.style.color = cb.checked ? 'var(--ws-text-tertiary)' : 'var(--ws-text)';
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
    // Rebuild progress if shown
    if (settings.showProgress) buildChecklistDOM(wrapper, settings, editorAPI);
  });
  cbWrap.appendChild(cb);
  row.appendChild(cbWrap);

  const textInput = document.createElement('input');
  textInput.setAttribute('data-checklist-text', 'true');
  textInput.type = 'text';
  textInput.value = item.text;
  textInput.placeholder = 'Add a task…';
  textInput.style.cssText = `flex:1;border:none;background:none;outline:none;font-size:15px;color:${item.checked ? 'var(--ws-text-tertiary)' : 'var(--ws-text)'};font-family:inherit;padding:0;min-width:0;text-decoration:${item.checked ? 'line-through' : 'none'};transition:color 0.15s;`;

  textInput.addEventListener('input', () => {
    item.text = textInput.value;
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
  });

  textInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const idx = settings.items.findIndex((it: any) => it.id === item.id);
      const newItem = { id: `item-${Date.now()}`, text: '', checked: false };
      settings.items.splice(idx + 1, 0, newItem);
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      editorAPI.triggerAutoSave();
      buildChecklistDOM(wrapper, settings, editorAPI);
      setTimeout(() => {
        const inputs = wrapper.querySelectorAll<HTMLInputElement>('input[data-checklist-text]');
        if (inputs[idx + 1]) inputs[idx + 1].focus();
      }, 10);
    } else if (e.key === 'Backspace' && textInput.value === '') {
      e.preventDefault();
      if (settings.items.length > 1) {
        const idx = settings.items.findIndex((it: any) => it.id === item.id);
        settings.items = settings.items.filter((it: any) => it.id !== item.id);
        wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
        editorAPI.triggerAutoSave();
        buildChecklistDOM(wrapper, settings, editorAPI);
        setTimeout(() => {
          const inputs = wrapper.querySelectorAll<HTMLInputElement>('input[data-checklist-text]');
          if (inputs[idx - 1]) inputs[idx - 1].focus();
        }, 10);
      }
    }
  });

  row.appendChild(textInput);
  return row;
}

export function buildChecklistDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.padding = '4px 0';

  const total = settings.items?.length || 0;
  const checked = settings.items?.filter((it: any) => it.checked).length || 0;

  // ── Progress bar ─────────────────────────────────────────────────
  if (settings.showProgress && total > 0) {
    const pct = Math.round((checked / total) * 100);
    const progress = document.createElement('div');
    progress.style.cssText = 'display:flex;align-items:center;gap:10px;padding:0 0 10px;font-size:12px;color:var(--ws-text-tertiary);';
    progress.innerHTML = `
      <div style="flex:1;height:5px;background:var(--ws-border);border-radius:3px;overflow:hidden;">
        <div style="height:100%;width:${pct}%;background:var(--ws-primary);border-radius:3px;transition:width 0.3s ease;"></div>
      </div>
      <span style="font-weight:500;white-space:nowrap;">${checked}/${total} done</span>
    `;
    wrapper.appendChild(progress);
  }

  // ── Items ─────────────────────────────────────────────────────────
  const list = document.createElement('div');
  list.setAttribute('data-checklist-list', 'true');
  list.style.cssText = 'display:flex;flex-direction:column;gap:1px;';
  for (const item of (settings.items || [])) {
    if (settings.hideChecked && item.checked) continue;
    list.appendChild(buildChecklistItem(item, wrapper, settings, editorAPI));
  }
  wrapper.appendChild(list);

  // ── "Add item" button ─────────────────────────────────────────────
  const addBtn = document.createElement('button');
  addBtn.style.cssText = 'display:flex;align-items:center;gap:6px;border:none;background:none;color:var(--ws-text-tertiary);font-size:13px;cursor:pointer;padding:6px 2px;font-family:inherit;margin-top:4px;border-radius:4px;';
  addBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M7 2v10M2 7h10"/></svg> Add item`;
  addBtn.onmouseover = () => { addBtn.style.color = 'var(--ws-text)'; };
  addBtn.onmouseout = () => { addBtn.style.color = 'var(--ws-text-tertiary)'; };
  addBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!settings.items) settings.items = [];
    const newItem = { id: `item-${Date.now()}`, text: '', checked: false };
    settings.items.push(newItem);
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
    buildChecklistDOM(wrapper, settings, editorAPI);
    requestAnimationFrame(() => {
      const inputs = wrapper.querySelectorAll<HTMLInputElement>('input[data-checklist-text]');
      inputs[inputs.length - 1]?.focus();
    });
  });
  wrapper.appendChild(addBtn);
}

// ════════════════════════════════════════════════════════════════════
// MATH EQUATION BLOCK
// ════════════════════════════════════════════════════════════════════
export function buildMathEquationDOM(wrapper: HTMLElement, settings: MathEquationSettings, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.cssText = 'margin:12px 0;border-radius:10px;overflow:hidden;border:1px solid var(--ws-border);';

  const isEditing = wrapper.getAttribute('data-math-editing') === 'true';

  // ── Header bar ──
  const header = document.createElement('div');
  header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:6px 14px;background:var(--ws-bg-subtle);font-size:11px;color:var(--ws-text-tertiary);border-bottom:1px solid var(--ws-border);';
  header.innerHTML = '<span style="font-weight:600;">∑ Math Equation</span>';

  const toggleBtn = document.createElement('button');
  toggleBtn.textContent = isEditing ? '👁 Preview' : '✏️ Edit';
  toggleBtn.style.cssText = 'background:rgba(0,0,0,0.06);border:none;border-radius:4px;padding:3px 10px;font-size:11px;cursor:pointer;color:var(--ws-text-secondary);font-family:inherit;';
  toggleBtn.onclick = (e) => {
    e.stopPropagation();
    wrapper.setAttribute('data-math-editing', isEditing ? 'false' : 'true');
    buildMathEquationDOM(wrapper, settings, editorAPI);
  };
  header.appendChild(toggleBtn);
  wrapper.appendChild(header);

  if (isEditing) {
    // ── Edit mode: textarea ──
    const textarea = document.createElement('textarea');
    textarea.value = settings.expression || '';
    textarea.placeholder = '\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}';
    textarea.spellcheck = false;
    textarea.style.cssText = 'width:100%;min-height:80px;padding:12px 16px;background:#0d0d1a;color:#e2e8f0;border:none;outline:none;font-family:"Fira Code","Cascadia Code",monospace;font-size:13px;line-height:1.7;resize:vertical;';
    textarea.addEventListener('input', () => {
      settings.expression = textarea.value;
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      editorAPI.triggerAutoSave();
    });
    textarea.addEventListener('keydown', (e) => e.stopPropagation());
    wrapper.appendChild(textarea);
    requestAnimationFrame(() => textarea.focus());
  } else {
    // ── Preview mode: rendered KaTeX (display mode) ──
    const rendered = document.createElement('div');
    rendered.style.cssText = 'text-align:center;padding:20px 16px;background:var(--ws-bg);min-height:40px;overflow-x:auto;';

    const expr = settings.expression || '';
    if (!expr.trim()) {
      rendered.innerHTML = '<span style="color:var(--ws-text-quaternary);font-style:italic;">Click Edit to write a LaTeX equation</span>';
    } else {
      try {
        // Try window.katex first (CDN loaded), then the npm import
        const katexLib = (window as any).katex;
        if (katexLib) {
          rendered.innerHTML = katexLib.renderToString(expr, { throwOnError: true, displayMode: true });
          rendered.querySelectorAll('[style]').forEach(el => { (el as HTMLElement).style.removeProperty('color'); });
        } else {
          // Fallback — render via editorAPI (inline mode) 
          rendered.innerHTML = editorAPI.renderLatex(expr);
          rendered.style.fontSize = '18px';
        }
      } catch (err: any) {
        rendered.innerHTML = `<div style="color:#dc3232;font-size:12px;font-family:monospace;padding:8px;">❌ ${(err?.message || 'Invalid LaTeX').replace(/</g, '&lt;')}</div>`;
      }
    }
    wrapper.appendChild(rendered);
  }
}

// ════════════════════════════════════════════════════════════════════
// FILE BLOCK
// ════════════════════════════════════════════════════════════════════
export function buildFileDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.margin = '8px 0';

  if (!settings?.url) {
    const ph = document.createElement('div');
    ph.style.cssText = 'border:1px dashed var(--ws-border);border-radius:8px;padding:20px;display:flex;flex-direction:column;align-items:center;gap:10px;color:var(--ws-text-tertiary);background:var(--ws-bg-subtle);cursor:pointer;';
    ph.innerHTML = `<div style="font-size:28px;">📎</div><div style="font-size:13px;font-weight:500;">Attach a File</div>`;

    const uploadBtn = document.createElement('button');
    uploadBtn.textContent = 'Choose File';
    uploadBtn.style.cssText = 'padding:8px 18px;border:1px solid var(--ws-border-strong);border-radius:6px;background:var(--ws-bg);color:var(--ws-text);cursor:pointer;font-size:13px;';
    uploadBtn.onclick = e => {
      e.stopPropagation();
      const fi = document.createElement('input');
      fi.type = 'file';
      fi.onchange = (ev) => {
        const file = (ev.target as HTMLInputElement).files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (re) => {
          const s = { ...settings, url: re.target?.result as string, fileName: file.name, fileSize: file.size };
          wrapper.setAttribute('data-block-settings', JSON.stringify(s));
          buildFileDOM(wrapper, s, editorAPI);
          wrapper.dispatchEvent(new Event('input', { bubbles: true }));
        };
        reader.readAsDataURL(file);
      };
      fi.click();
    };
    ph.appendChild(uploadBtn);
    wrapper.appendChild(ph);
  } else {
    const sizeStr = settings.fileSize ? ` · ${(settings.fileSize / 1024).toFixed(1)} KB` : '';
    const card = document.createElement('a');
    card.href = settings.url; card.download = settings.fileName || 'file';
    card.style.cssText = 'display:flex;align-items:center;padding:14px 18px;border:1px solid var(--ws-border);border-radius:8px;text-decoration:none;color:var(--ws-text);background:var(--ws-bg);transition:background 0.15s;gap:14px;';
    card.onmouseover = () => { card.style.background = 'var(--ws-bg-hover)'; };
    card.onmouseout = () => { card.style.background = 'var(--ws-bg)'; };
    card.innerHTML = `
      <div style="font-size:24px;flex-shrink:0;">📎</div>
      <div style="flex:1;min-width:0;">
        <div style="font-size:14px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${settings.fileName || 'Download File'}</div>
        <div style="font-size:12px;color:var(--ws-text-tertiary);margin-top:2px;">${sizeStr || settings.url}</div>
      </div>
      <div style="font-size:13px;color:var(--ws-primary);flex-shrink:0;font-weight:500;">⬇ Download</div>
    `;
    wrapper.appendChild(card);
  }
}

// ════════════════════════════════════════════════════════════════════
// COLUMNS BLOCK
// ════════════════════════════════════════════════════════════════════
export function buildColumnsDOM(wrapper: HTMLElement, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  const container = document.createElement('div');
  container.style.cssText = 'display:flex;gap:16px;margin:8px 0;width:100%;';
  for (let i = 0; i < 2; i++) {
    const col = document.createElement('div');
    col.style.cssText = 'flex:1;min-height:60px;padding:10px;border:1px dashed var(--ws-border);border-radius:6px;outline:none;';
    col.setAttribute('contenteditable', 'true');
    const p = document.createElement('p'); p.innerHTML = '<br>';
    col.appendChild(p);
    container.appendChild(col);
  }
  wrapper.appendChild(container);
}

// ════════════════════════════════════════════════════════════════════
// BLOCK QUOTE
// ════════════════════════════════════════════════════════════════════
const QUOTE_COLORS: Record<string, { bar: string; bg: string; label: string }> = {
  blue:   { bar: '#2d72d2', bg: 'rgba(45,114,210,0.06)',  label: 'Blue'   },
  green:  { bar: '#23ab5a', bg: 'rgba(35,171,90,0.06)',   label: 'Green'  },
  orange: { bar: '#c87300', bg: 'rgba(200,115,0,0.06)',   label: 'Orange' },
  gray:   { bar: '#777',    bg: 'var(--ws-bg-subtle)',     label: 'Gray'   },
};

export function buildQuoteDOM(wrapper: HTMLElement, settings: QuoteSettings, editorAPI: BlockEditorAPI) {
  const existingContent = wrapper.getAttribute('data-quote-content') || '';
  const colorKey = (settings as any).color || 'blue';
  const colorDef = QUOTE_COLORS[colorKey] || QUOTE_COLORS.blue;

  wrapper.innerHTML = '';
  wrapper.style.cssText = 'position:relative;margin:8px 0;';

  const blockquote = document.createElement('blockquote');
  blockquote.style.cssText = `margin:0;padding:14px 20px 14px 20px;border-left:4px solid ${colorDef.bar};background:${colorDef.bg};border-radius:0 8px 8px 0;`;

  // Color picker row (appears above content)
  const colorRow = document.createElement('div');
  colorRow.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:8px;';
  Object.entries(QUOTE_COLORS).forEach(([key, def]) => {
    const dot = document.createElement('button');
    const isActive = key === colorKey;
    dot.title = def.label;
    dot.style.cssText = `width:12px;height:12px;border-radius:50%;background:${def.bar};border:${isActive ? '2px solid #fff' : '2px solid transparent'};outline:${isActive ? `2px solid ${def.bar}` : 'none'};cursor:pointer;padding:0;flex-shrink:0;`;
    dot.onclick = e => {
      e.stopPropagation();
      (settings as any).color = key;
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      buildQuoteDOM(wrapper, settings, editorAPI);
      editorAPI.triggerAutoSave();
    };
    colorRow.appendChild(dot);
  });
  blockquote.appendChild(colorRow);

  // Editable content
  const contentDiv = document.createElement('div');
  contentDiv.setAttribute('contenteditable', 'true');
  contentDiv.style.cssText = 'margin:0;min-height:24px;outline:none;font-size:15px;font-style:italic;line-height:1.7;color:var(--ws-text);';
  contentDiv.innerHTML = existingContent || '<br>';

  contentDiv.addEventListener('input', () => {
    wrapper.setAttribute('data-quote-content', contentDiv.innerHTML);
    editorAPI.triggerAutoSave();
  });
  contentDiv.addEventListener('keydown', e => { e.stopPropagation(); });

  blockquote.appendChild(contentDiv);
  wrapper.appendChild(blockquote);
}

// ════════════════════════════════════════════════════════════════════
// CODE BLOCK
// ════════════════════════════════════════════════════════════════════
const CODE_LANGUAGES = [
  'text', 'javascript', 'typescript', 'python', 'java', 'go', 'rust',
  'c', 'cpp', 'csharp', 'html', 'css', 'sql', 'bash', 'json', 'yaml', 'markdown',
];

export function buildCodeBlockDOM(wrapper: HTMLElement, settings: CodeBlockSettings, editorAPI: BlockEditorAPI) {
  const existingCode = wrapper.getAttribute('data-code-content') || settings.code || '';
  const lang = (settings as any).language || 'text';

  wrapper.innerHTML = '';
  wrapper.style.cssText = 'margin:12px 0;border-radius:10px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.15);';

  // ── Header bar ────────────────────────────────────────────────────
  const header = document.createElement('div');
  header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:8px 14px;background:#1a1a2e;color:#888;font-size:12px;font-family:monospace;gap:8px;';

  // Language selector
  const langSelect = document.createElement('select');
  langSelect.style.cssText = 'background:transparent;border:none;color:#aaa;font-size:12px;cursor:pointer;outline:none;font-family:monospace;';
  CODE_LANGUAGES.forEach(l => {
    const opt = document.createElement('option');
    opt.value = l; opt.textContent = l;
    if (l === lang) opt.selected = true;
    langSelect.appendChild(opt);
  });
  langSelect.addEventListener('change', () => {
    (settings as any).language = langSelect.value;
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
    buildCodeBlockDOM(wrapper, settings, editorAPI);
  });
  langSelect.addEventListener('click', e => e.stopPropagation());
  header.appendChild(langSelect);

  // Mac-style dots
  const dots = document.createElement('div');
  dots.style.cssText = 'display:flex;gap:5px;';
  ['#ff5f57','#febc2e','#28c840'].forEach(color => {
    const d = document.createElement('div');
    d.style.cssText = `width:10px;height:10px;border-radius:50%;background:${color};`;
    dots.appendChild(d);
  });
  header.appendChild(dots);

  // Copy button
  const copyBtn = document.createElement('button');
  copyBtn.textContent = '⎘ Copy';
  copyBtn.style.cssText = 'background:rgba(255,255,255,0.08);color:#ccc;border:none;border-radius:4px;padding:3px 10px;font-size:11px;cursor:pointer;font-family:monospace;';
  copyBtn.title = 'Copy code';
  copyBtn.onmouseover = () => { copyBtn.style.background = 'rgba(255,255,255,0.15)'; };
  copyBtn.onmouseout = () => { copyBtn.style.background = 'rgba(255,255,255,0.08)'; };
  copyBtn.onclick = async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(contentArea.value);
      copyBtn.textContent = '✓ Copied!';
      copyBtn.style.color = '#28c840';
      setTimeout(() => { copyBtn.textContent = '⎘ Copy'; copyBtn.style.color = '#ccc'; }, 2000);
    } catch {
      copyBtn.textContent = '✗ Failed';
      setTimeout(() => { copyBtn.textContent = '⎘ Copy'; }, 2000);
    }
  };
  header.appendChild(copyBtn);

  // ── Code textarea ──────────────────────────────────────────────────
  const codeWrap = document.createElement('div');
  codeWrap.style.cssText = 'background:#0d0d1a;position:relative;';

  const contentArea = document.createElement('textarea');
  contentArea.style.cssText = [
    'width:100%;min-height:100px;max-height:500px;',
    'padding:14px 16px;background:transparent;',
    'color:#e2e8f0;border:none;outline:none;',
    'font-family:"Fira Code","Cascadia Code","JetBrains Mono",monospace;',
    'font-size:13px;line-height:1.7;resize:vertical;tab-size:2;',
    'scrollbar-width:thin;',
  ].join('');
  contentArea.value = existingCode;
  contentArea.spellcheck = false;
  contentArea.placeholder = `// Write ${lang} code here…`;

  contentArea.addEventListener('input', () => {
    wrapper.setAttribute('data-code-content', contentArea.value);
    settings.code = contentArea.value;
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
    // Auto-resize textarea
    contentArea.style.height = 'auto';
    contentArea.style.height = `${Math.min(contentArea.scrollHeight, 500)}px`;
  });
  contentArea.addEventListener('keydown', (e) => {
    e.stopPropagation();
    // Tab key inserts 2 spaces
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = contentArea.selectionStart;
      const end = contentArea.selectionEnd;
      contentArea.value = contentArea.value.substring(0, start) + '  ' + contentArea.value.substring(end);
      contentArea.selectionStart = contentArea.selectionEnd = start + 2;
    }
  });

  codeWrap.appendChild(contentArea);
  wrapper.appendChild(header);
  wrapper.appendChild(codeWrap);

  // Auto-size on mount
  requestAnimationFrame(() => {
    contentArea.style.height = 'auto';
    contentArea.style.height = `${Math.min(Math.max(contentArea.scrollHeight, 80), 500)}px`;
  });
}
