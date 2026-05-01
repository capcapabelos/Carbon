import { BlockEditorAPI, CalloutSettings } from './types';
import { getPreset } from '../sidebar/CalloutConfig';

export function buildCalloutDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
    const preset = getPreset(settings.style || 'info');
    const borderStyle = settings.showBorder !== false
      ? `border:1px solid ${preset.border};`
      : 'border:none;';

    wrapper.innerHTML = '';
    wrapper.style.cssText = `
      ${borderStyle}
      background:${preset.bg};
      border-radius:8px;
      overflow:hidden;
    `;

    // Header row (icon + title + optional collapse toggle)
    const header = document.createElement('div');
    header.setAttribute('data-callout-header', 'true');
    header.style.cssText = `display:flex;align-items:center;gap:10px;padding:12px 16px;${settings.collapsible ? 'cursor:pointer;' : ''}`;

    // Collapse arrow (if collapsible)
    if (settings.collapsible) {
      const arrow = document.createElement('span');
      arrow.style.cssText = `flex-shrink:0;transition:transform 0.15s;transform:rotate(${settings.collapsed ? '0deg' : '90deg'});color:${preset.accent};`;
      arrow.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 2l4 4-4 4"/></svg>';
      header.appendChild(arrow);

      header.addEventListener('click', (e) => {
        e.stopPropagation();
        settings.collapsed = !settings.collapsed;
        wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
        buildCalloutDOM(wrapper, settings, editorAPI);
        // Activate in sidebar
        const blockId = wrapper.getAttribute('data-block-id') || '';
        editorAPI.setActiveBlock({ id: blockId, type: 'callout', settings: { ...settings } });
        editorAPI.setActiveBlockEl(wrapper);
        editorAPI.setShowBlockSidebar(true);
        editorAPI.triggerAutoSave();
      });
    }

    // Icon
    const iconEl = document.createElement('span');
    iconEl.style.cssText = 'font-size:18px;flex-shrink:0;line-height:1;';
    iconEl.textContent = settings.icon || preset.icon;
    header.appendChild(iconEl);

    // Title (editable)
    const titleEl = document.createElement('input');
    titleEl.type = 'text';
    titleEl.value = settings.title || '';
    titleEl.placeholder = preset.label;
    titleEl.style.cssText = `flex:1;border:none;outline:none;background:transparent;font-size:14px;font-weight:600;font-family:inherit;padding:0;color:${preset.text};`;
    titleEl.addEventListener('input', (e) => {
      e.stopPropagation();
      settings.title = titleEl.value;
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      editorAPI.triggerAutoSave();
    });
    titleEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const bodyEl = wrapper.querySelector('[data-callout-body] [contenteditable]') as HTMLElement;
        bodyEl?.focus();
      }
    });
    header.appendChild(titleEl);

    wrapper.appendChild(header);

    // Body (editable rich text) — hidden if collapsed
    if (!settings.collapsed) {
      const bodyWrap = document.createElement('div');
      bodyWrap.setAttribute('data-callout-body', 'true');
      bodyWrap.style.cssText = 'padding:0 16px 14px 44px;';

      const bodyContent = document.createElement('div');
      bodyContent.setAttribute('contenteditable', 'true');
      bodyContent.style.cssText = `font-size:14px;line-height:1.6;color:${preset.text};outline:none;min-height:20px;`;

      // Preserve existing body content on rebuild
      const existingBody = wrapper.getAttribute('data-callout-content') || '';
      bodyContent.innerHTML = existingBody || '<p style="margin:0">Type your content here…</p>';

      bodyContent.addEventListener('input', (e) => {
        e.stopPropagation();
        wrapper.setAttribute('data-callout-content', bodyContent.innerHTML);
        editorAPI.triggerAutoSave();
      });

      // Prevent the editor from handling events inside the callout body
      bodyContent.addEventListener('keydown', (e) => { e.stopPropagation(); });

      bodyWrap.appendChild(bodyContent);
      wrapper.appendChild(bodyWrap);
    }
}