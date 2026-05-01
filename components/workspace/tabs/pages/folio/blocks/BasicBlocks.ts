import { BlockEditorAPI, QuoteSettings, CodeBlockSettings, MathEquationSettings } from './types';

export function buildBookmarkDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.margin = '8px 0';
  if (!settings?.url) {
    const ph = document.createElement('div');
    ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 16px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer;';
    ph.innerHTML = `<div style="font-size: 20px; margin-bottom: 4px;">🔖</div><div style="font-size: 13px;">Add Bookmark URL</div>`;
    wrapper.appendChild(ph);
  } else {
    const card = document.createElement('a');
    card.href = settings.url;
    card.target = '_blank';
    card.rel = 'noopener noreferrer';
    card.style.cssText = 'display: flex; border: 1px solid var(--ws-border); border-radius: 6px; text-decoration: none; color: var(--ws-text); overflow: hidden; background: var(--ws-bg); transition: border-color 0.15s;';
    card.innerHTML = `<div style="padding: 16px; flex: 1; display: flex; flex-direction: column; justify-content: center;"><div style="font-size: 14px; font-weight: 500; margin-bottom: 4px;">${settings.title || settings.url}</div><div style="font-size: 12px; color: var(--ws-text-secondary); margin-bottom: 8px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${settings.description || ''}</div><div style="font-size: 11px; color: var(--ws-text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 300px;">${settings.url}</div></div>`;
    wrapper.appendChild(card);
  }
}

export function buildChartDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.margin = '16px 0';
  if (!settings?.dataJson) {
    const ph = document.createElement('div');
    ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 32px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer;';
    ph.innerHTML = `<div style="font-size: 24px; margin-bottom: 8px;">📈</div><div style="font-size: 13px; font-weight: 500;">Click to configure Chart JSON</div>`;
    wrapper.appendChild(ph);
  } else {
    const ph = document.createElement('div');
    ph.style.cssText = 'border: 1px solid var(--ws-border-subtle); border-radius: 6px; padding: 32px; text-align: center; color: var(--ws-text-secondary); background: var(--ws-bg); cursor: pointer;';
    ph.innerHTML = `<div style="font-size: 32px; margin-bottom: 8px;">📊</div><div style="font-size: 14px; font-weight: 500; text-transform: uppercase;">${settings.type} CHART PREVIEW</div><div style="font-size: 12px; margin-top: 8px; color: var(--ws-text-tertiary);">Interactive Charts are not natively rendered in editor view yet.</div>`;
    wrapper.appendChild(ph);
  }
}

function rebuildChecklist(wrapper: HTMLElement, settings: any) {
  // We don't have access to the exact API inside helper here, so we dispatch an event to trigger auto-save
  wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
  wrapper.dispatchEvent(new Event('input', { bubbles: true }));
  // we would ideally call buildChecklistDOM, but we need the API.
  // Wait, the caller is buildChecklistDOM so we can just call it there.
}

function buildChecklistItem(item: any, wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:flex-start;gap:8px;padding:2px 0;';

  const cbWrapper = document.createElement('div');
  cbWrapper.style.cssText = 'padding-top:2px;';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = item.checked;
  cb.style.cssText = 'width:16px;height:16px;margin:0;cursor:pointer;';
  cb.addEventListener('change', () => {
    item.checked = cb.checked;
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
    buildChecklistDOM(wrapper, settings, editorAPI);
  });
  cbWrapper.appendChild(cb);
  row.appendChild(cbWrapper);

  const textInput = document.createElement('input');
  textInput.setAttribute('data-checklist-text', 'true');
  textInput.type = 'text';
  textInput.value = item.text;
  textInput.placeholder = 'List item';
  textInput.style.cssText = `flex:1;border:none;background:none;outline:none;font-size:15px;color:var(--ws-text);font-family:inherit;padding:0;min-width:0;${item.checked ? 'text-decoration:line-through;color:var(--ws-text-tertiary);' : ''}`;
  
  textInput.addEventListener('input', () => {
    item.text = textInput.value;
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
  });
  
  textInput.addEventListener('keydown', (e) => {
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
        settings.items = settings.items.filter((it: any) => it.id !== item.id);
        wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
        editorAPI.triggerAutoSave();
        buildChecklistDOM(wrapper, settings, editorAPI);
      }
    }
  });

  row.appendChild(textInput);
  return row;
}

export function buildChecklistDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';

  // Progress bar
  if (settings.showProgress) {
    const checked = settings.items.filter((it: any) => it.checked).length;
    const total = settings.items.length;
    const pct = total > 0 ? Math.round((checked / total) * 100) : 0;

    const progress = document.createElement('div');
    progress.setAttribute('data-checklist-progress', 'true');
    progress.style.cssText = 'display:flex;align-items:center;gap:10px;padding:4px 0 10px;font-size:12px;color:var(--ws-text-tertiary);';
    progress.innerHTML = `
      <div style="flex:1;height:4px;background:var(--ws-border);border-radius:2px;overflow:hidden">
        <div style="height:100%;width:${pct}%;background:#2d72d2;border-radius:2px;transition:width 0.2s"></div>
      </div>
      <span>${checked}/${total}</span>
    `;
    wrapper.appendChild(progress);
  }

  // Items
  const list = document.createElement('div');
  list.setAttribute('data-checklist-list', 'true');
  list.style.cssText = 'display:flex;flex-direction:column;gap:2px;';

  for (const item of settings.items) {
    if (settings.hideChecked && item.checked) continue;
    const row = buildChecklistItem(item, wrapper, settings, editorAPI);
    list.appendChild(row);
  }

  wrapper.appendChild(list);

  // "Add item" button
  const addBtn = document.createElement('button');
  addBtn.style.cssText = 'display:flex;align-items:center;gap:6px;border:none;background:none;color:var(--ws-text-tertiary);font-size:13px;cursor:pointer;padding:6px 4px;font-family:inherit;margin-top:2px;';
  addBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M7 2v10M2 7h10"/></svg> Add item`;
  addBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const newItem = { id: `item-${Date.now()}`, text: '', checked: false };
    settings.items.push(newItem);
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
    buildChecklistDOM(wrapper, settings, editorAPI);
    requestAnimationFrame(() => {
      const inputs = wrapper.querySelectorAll<HTMLInputElement>('input[data-checklist-text]');
      const last = inputs[inputs.length - 1];
      last?.focus();
    });
  });
  wrapper.appendChild(addBtn);
}


export function buildMathEquationDOM(wrapper: HTMLElement, settings: MathEquationSettings, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.cssText = 'text-align:center;padding:16px 12px;';

  const rendered = document.createElement('div');
  rendered.innerHTML = editorAPI.renderLatex(settings.expression);
  // Force dark-mode text color on KaTeX elements
  rendered.querySelectorAll('[style]').forEach(el => {
    (el as HTMLElement).style.removeProperty('color');
  });
  wrapper.appendChild(rendered);
}

export function buildFileDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  wrapper.style.margin = '8px 0';
  if (!settings?.url) {
    const ph = document.createElement('div');
    ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 16px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer;';
    ph.innerHTML = `<div style="font-size: 20px; margin-bottom: 4px;">📎</div><div style="font-size: 13px;">Add File URL</div>`;
    wrapper.appendChild(ph);
  } else {
    const card = document.createElement('a');
    card.href = settings.url;
    card.target = '_blank';
    card.rel = 'noopener noreferrer';
    card.style.cssText = 'display: flex; align-items: center; padding: 12px 16px; border: 1px solid var(--ws-border); border-radius: 6px; text-decoration: none; color: var(--ws-text); background: var(--ws-bg); transition: background 0.15s; cursor: pointer;';
    card.innerHTML = `<div style="font-size: 20px; margin-right: 12px; color: var(--ws-text-secondary);">📎</div><div style="flex: 1; min-width: 0;"><div style="font-size: 14px; font-weight: 500; margin-bottom: 2px;">${settings.fileName || 'Download File'}</div><div style="font-size: 12px; color: var(--ws-text-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 400px;">${settings.url}</div></div>`;
    wrapper.appendChild(card);
  }
}

export function buildColumnsDOM(wrapper: HTMLElement, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  const container = document.createElement('div');
  container.style.cssText = 'display: flex; gap: 16px; margin: 8px 0; width: 100%;';

  for (let i = 0; i < 2; i++) {
    const col = document.createElement('div');
    col.style.cssText = 'flex: 1; min-height: 50px; padding: 8px; border: 1px dashed var(--ws-border); border-radius: 6px;';
    col.setAttribute('contenteditable', 'true');
    const p = document.createElement('p');
    p.innerHTML = '<br>';
    col.appendChild(p);
    container.appendChild(col);
  }
  wrapper.appendChild(container);
}

export function buildQuoteDOM(wrapper: HTMLElement, settings: QuoteSettings, editorAPI: BlockEditorAPI) {
  const existingContent = wrapper.getAttribute('data-quote-content') || '';
  wrapper.innerHTML = '';
  
  const blockquote = document.createElement('blockquote');
  blockquote.style.cssText = 'margin:12px 0;padding:12px 20px;border-left:3px solid #2d72d2;background:var(--ws-bg-subtle);color:var(--ws-text);border-radius:0 6px 6px 0;font-style:italic;';
  
  const contentP = document.createElement('p');
  contentP.setAttribute('contenteditable', 'true');
  contentP.style.cssText = 'margin:0;min-height:24px;outline:none;';
  contentP.innerHTML = existingContent || '<br>';
  contentP.addEventListener('input', () => {
    wrapper.setAttribute('data-quote-content', contentP.innerHTML);
    editorAPI.triggerAutoSave();
  });
  
  blockquote.appendChild(contentP);
  wrapper.appendChild(blockquote);
}

export function buildCodeBlockDOM(wrapper: HTMLElement, settings: CodeBlockSettings, editorAPI: BlockEditorAPI) {
  const existingCode = wrapper.getAttribute('data-code-content') || settings.code || '';
  wrapper.innerHTML = '';
  
  const container = document.createElement('div');
  container.style.cssText = 'margin:12px 0;border:1px solid var(--ws-border);border-radius:6px;overflow:hidden;background:#1e1e1e;';
  
  const header = document.createElement('div');
  header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:6px 12px;background:#2d2d2d;color:#888;font-size:12px;font-family:monospace;';
  header.innerHTML = `<span>${settings.language || 'text'}</span>`;
  
  const contentArea = document.createElement('textarea');
  contentArea.style.cssText = 'width:100%;min-height:100px;padding:12px;background:transparent;color:#d4d4d4;border:none;outline:none;font-family:monospace;font-size:13px;resize:vertical;';
  contentArea.value = existingCode;
  
  contentArea.addEventListener('input', () => {
    wrapper.setAttribute('data-code-content', contentArea.value);
    settings.code = contentArea.value;
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
  });
  
  container.appendChild(header);
  container.appendChild(contentArea);
  wrapper.appendChild(container);
}
