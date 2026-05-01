import { BlockEditorAPI, ToggleSettings } from './types';

export function buildToggleDOM(wrapper: HTMLElement, settings: ToggleSettings, editorAPI: BlockEditorAPI) {
  const isExpanded = wrapper.getAttribute('data-toggle-expanded') !== 'false';
  // On first build, use defaultExpanded
  const expanded = wrapper.hasAttribute('data-toggle-expanded') ? isExpanded : settings.defaultExpanded;

  const existingContent = wrapper.getAttribute('data-toggle-content') || '';
  wrapper.innerHTML = '';
  wrapper.style.cssText = 'border:1px solid var(--ws-border-strong);border-radius:6px;overflow:hidden;';
  wrapper.setAttribute('data-toggle-expanded', String(expanded));

  // Header
  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;gap:8px;padding:10px 14px;background:var(--ws-bg-subtle);cursor:pointer;user-select:none;';

  // Arrow
  const arrow = document.createElement('span');
  arrow.style.cssText = `flex-shrink:0;transition:transform 0.15s;transform:rotate(${expanded ? '90deg' : '0deg'});color:var(--ws-text-tertiary);`;
  arrow.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 2l4 4-4 4"/></svg>';
  header.appendChild(arrow);

  // Heading input
  const headingEl = document.createElement('input');
  headingEl.type = 'text';
  headingEl.value = settings.heading || '';
  headingEl.placeholder = 'Toggle heading…';
  headingEl.style.cssText = 'flex:1;border:none;outline:none;background:transparent;font-size:14px;font-weight:600;font-family:inherit;padding:0;color:var(--ws-text);';
  headingEl.addEventListener('input', (e) => {
    e.stopPropagation();
    settings.heading = headingEl.value;
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
  });
  headingEl.addEventListener('keydown', (e) => { e.stopPropagation(); });
  headingEl.addEventListener('click', (e) => { e.stopPropagation(); });
  header.appendChild(headingEl);

  // Toggle click on header (but not on input)
  header.addEventListener('click', (e) => {
    if (e.target === headingEl) return;
    e.stopPropagation();
    const next = !(wrapper.getAttribute('data-toggle-expanded') === 'true');
    wrapper.setAttribute('data-toggle-expanded', String(next));
    buildToggleDOM(wrapper, settings, editorAPI);
    // Sync sidebar
    const blockId = wrapper.getAttribute('data-block-id') || '';
    editorAPI.setActiveBlock({ id: blockId, type: 'toggle', settings: { ...settings } });
    editorAPI.setActiveBlockEl(wrapper);
    editorAPI.setShowBlockSidebar(true);
    editorAPI.triggerAutoSave();
  });

  wrapper.appendChild(header);

  // Body (editable, only when expanded)
  if (expanded) {
    const body = document.createElement('div');
    body.setAttribute('data-toggle-body', 'true');
    body.style.cssText = 'padding:12px 16px;border-top:1px solid var(--ws-border);';

    const bodyContent = document.createElement('div');
    bodyContent.setAttribute('contenteditable', 'true');
    bodyContent.style.cssText = 'font-size:14px;line-height:1.7;color:var(--ws-text);outline:none;min-height:24px;';
    bodyContent.innerHTML = existingContent || '<p style="margin:0">Toggle content…</p>';
    bodyContent.addEventListener('input', (e) => {
      e.stopPropagation();
      wrapper.setAttribute('data-toggle-content', bodyContent.innerHTML);
      editorAPI.triggerAutoSave();
    });
    bodyContent.addEventListener('keydown', (e) => { e.stopPropagation(); });

    body.appendChild(bodyContent);
    wrapper.appendChild(body);
  }
}
