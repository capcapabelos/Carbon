import { BlockEditorAPI } from './types';

export function buildMermaidDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
    wrapper.innerHTML = '';
    wrapper.style.margin = '16px 0';
    if (!settings?.code) {
      const ph = document.createElement('div');
      ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 32px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer;';
      ph.innerHTML = `<div style="font-size: 24px; margin-bottom: 8px;">📊</div><div style="font-size: 13px; font-weight: 500;">Click to write Mermaid syntax</div>`;
      wrapper.appendChild(ph);
    } else {
      const container = document.createElement('div');
      container.style.cssText = 'display: flex; justify-content: center; padding: 16px; border: 1px solid var(--ws-border-subtle); border-radius: 6px; background: var(--ws-bg); overflow: auto;';

      import('mermaid').then((mermaidObj) => {
        const mermaid = mermaidObj.default;
        mermaid.initialize({ startOnLoad: false, theme: 'default' });
        const id = 'mermaid-' + Math.random().toString(36).substring(2, 9);
        mermaid.render(id, settings.code).then(({ svg }) => {
          container.innerHTML = svg;
        }).catch((err) => {
          container.innerHTML = `<div style="color: var(--ws-danger); font-size: 12px; font-family: monospace; white-space: pre-wrap;">${err.message || 'Syntax Error'}</div>`;
        });
      });
      wrapper.appendChild(container);
    }
  }