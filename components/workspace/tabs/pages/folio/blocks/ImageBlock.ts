import { BlockEditorAPI } from './types';

export function buildImageDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
    wrapper.innerHTML = '';

    const layout = settings.layout || 'inline';
    if (layout === 'inline') {
      wrapper.style.cssText = 'display: inline-block; max-width: 100%; margin: 8px 4px; vertical-align: middle; position: relative;';
    } else if (layout === 'center') {
      wrapper.style.cssText = 'display: flex; justify-content: center; width: 100%; margin: 16px 0; position: relative; flex-direction: column; align-items: center;';
    } else if (layout === 'wrap-left') {
      wrapper.style.cssText = 'float: left; margin: 8px 16px 8px 0; max-width: 50%; position: relative;';
    } else if (layout === 'wrap-right') {
      wrapper.style.cssText = 'float: right; margin: 8px 0 8px 16px; max-width: 50%; position: relative;';
    }

    if (!settings?.url) {
      // Should not be hit anymore due to direct upload, but keeping fallback
      const ph = document.createElement('div');
      ph.style.cssText = 'border: 1px dashed var(--ws-border); border-radius: 6px; padding: 32px; text-align: center; color: var(--ws-text-tertiary); background: var(--ws-bg-subtle); cursor: pointer; transition: background 0.15s;';
      ph.innerHTML = `<div style="font-size: 24px; margin-bottom: 8px;">🖼️</div><div style="font-size: 13px; font-weight: 500;">Image Block (Empty)</div>`;
      wrapper.appendChild(ph);
    } else {
      const container = document.createElement('div');
      container.style.cssText = 'position: relative; display: inline-block; max-width: 100%; user-select: none;';
      container.contentEditable = 'false';

      const img = document.createElement('img');
      img.src = settings.url;
      img.alt = settings.altText || 'Image';
      img.draggable = true;

      if (settings.width) {
        img.style.width = typeof settings.width === 'number' ? `${settings.width}px` : settings.width;
      } else {
        img.style.maxWidth = '100%';
      }

      img.style.height = 'auto';
      img.style.display = 'block';

      const styleClass = settings.imageStyle || 'default';
      if (styleClass === 'rounded') img.style.borderRadius = '12px';
      else if (styleClass === 'shadow') { img.style.borderRadius = '8px'; img.style.boxShadow = '0 8px 24px rgba(0,0,0,0.12)'; }
      else if (styleClass === 'bordered') { img.style.borderRadius = '4px'; img.style.border = '1px solid var(--ws-border-strong)'; }
      else img.style.borderRadius = '4px';

      container.appendChild(img);

      const isSelected = wrapper.getAttribute('data-block-selected') === 'true';

      if (isSelected) {
        img.style.outline = '1px solid var(--ws-primary)';
        img.style.outlineOffset = '0px';

        const positions = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
        positions.forEach(pos => {
          const handle = document.createElement('div');
          handle.className = 'resize-handle';
          handle.style.cssText = `
            position: absolute; width: 10px; height: 10px; background: white; border: 1px solid var(--ws-primary); border-radius: 1px; z-index: 10; box-shadow: 0 1px 2px rgba(0,0,0,0.2);
          `;
          if (pos.includes('top')) handle.style.top = '-5px'; else handle.style.bottom = '-5px';
          if (pos.includes('left')) handle.style.left = '-5px'; else handle.style.right = '-5px';

          if (pos === 'top-left' || pos === 'bottom-right') handle.style.cursor = 'nwse-resize';
          else handle.style.cursor = 'nesw-resize';

          handle.onmousedown = (e) => {
            e.preventDefault();
            e.stopPropagation();
            const startX = e.clientX;
            const startWidth = img.offsetWidth;

            const onMouseMove = (moveEvent: MouseEvent) => {
              const dx = moveEvent.clientX - startX;
              const isLeft = pos.includes('left');
              const newWidth = isLeft ? startWidth - dx : startWidth + dx;
              if (newWidth > 50) {
                img.style.width = `${newWidth}px`;
              }
            };

            const onMouseUp = () => {
              document.removeEventListener('mousemove', onMouseMove);
              document.removeEventListener('mouseup', onMouseUp);
              const finalSettings = { ...settings, width: img.offsetWidth };
              wrapper.setAttribute('data-block-settings', JSON.stringify(finalSettings));
              wrapper.dispatchEvent(new Event('input', { bubbles: true }));
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
          };
          container.appendChild(handle);
        });

        const tb = document.createElement('div');
        tb.className = 'image-floating-toolbar';
        tb.style.cssText = `
          position: absolute; top: -48px; left: 50%; transform: translateX(-50%); background: var(--ws-bg); border: 1px solid var(--ws-border); border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); display: flex; gap: 4px; padding: 4px; z-index: 20; white-space: nowrap;
        `;

        const createBtn = (icon: string, title: string, onClick: () => void, active?: boolean) => {
          const btn = document.createElement('button');
          btn.innerHTML = icon;
          btn.title = title;
          btn.style.cssText = `
            width: 28px; height: 28px; border: none; background: ${active ? 'var(--ws-bg-subtle)' : 'transparent'}; border-radius: 4px; cursor: pointer; display: flex; align-items: center; justify-content: center; color: var(--ws-text-secondary); font-size: 14px;
          `;
          btn.onmouseover = () => btn.style.background = 'var(--ws-bg-subtle)';
          btn.onmouseout = () => btn.style.background = active ? 'var(--ws-bg-subtle)' : 'transparent';
          btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onClick(); };
          return btn;
        };

        const updateLayout = (l: string) => {
          const s = { ...settings, layout: l };
          wrapper.setAttribute('data-block-settings', JSON.stringify(s));
          buildImageDOM(wrapper, s, editorAPI);
          wrapper.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const updateStyle = (st: string) => {
          const s = { ...settings, imageStyle: st };
          wrapper.setAttribute('data-block-settings', JSON.stringify(s));
          buildImageDOM(wrapper, s, editorAPI);
          wrapper.dispatchEvent(new Event('input', { bubbles: true }));
        };

        tb.appendChild(createBtn('◫', 'Inline', () => updateLayout('inline'), layout === 'inline'));
        tb.appendChild(createBtn('⊟', 'Center', () => updateLayout('center'), layout === 'center'));
        tb.appendChild(createBtn('◧', 'Wrap Left', () => updateLayout('wrap-left'), layout === 'wrap-left'));
        tb.appendChild(createBtn('◨', 'Wrap Right', () => updateLayout('wrap-right'), layout === 'wrap-right'));

        const divi1 = document.createElement('div'); divi1.style.cssText = 'width: 1px; background: var(--ws-border); margin: 4px;'; tb.appendChild(divi1);

        tb.appendChild(createBtn('⬜', 'Default Style', () => updateStyle('default'), styleClass === 'default'));
        tb.appendChild(createBtn('▢', 'Rounded', () => updateStyle('rounded'), styleClass === 'rounded'));
        tb.appendChild(createBtn('🌫️', 'Shadow', () => updateStyle('shadow'), styleClass === 'shadow'));

        const divi2 = document.createElement('div'); divi2.style.cssText = 'width: 1px; background: var(--ws-border); margin: 4px;'; tb.appendChild(divi2);

        tb.appendChild(createBtn('🔄', 'Replace Image', () => {
          const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*';
          input.onchange = (ev) => {
            const f = (ev.target as HTMLInputElement).files?.[0]; if (!f) return;
            const r = new FileReader();
            r.onload = (re) => {
              const s = { ...settings, url: re.target?.result as string };
              wrapper.setAttribute('data-block-settings', JSON.stringify(s));
              buildImageDOM(wrapper, s, editorAPI);
              wrapper.dispatchEvent(new Event('input', { bubbles: true }));
            };
            r.readAsDataURL(f);
          };
          input.click();
        }));

        tb.appendChild(createBtn('🗑️', 'Delete', () => {
          const parent = wrapper.parentNode;
          wrapper.remove();
          if (parent) parent.dispatchEvent(new Event('input', { bubbles: true }));
        }));

        container.appendChild(tb);
      }

      wrapper.appendChild(container);

      if (settings.showCaption || isSelected || settings.caption) {
        const cap = document.createElement('div');
        cap.style.cssText = 'text-align: center; font-size: 13px; color: var(--ws-text-secondary); margin-top: 8px; padding: 4px; outline: none; min-width: 100px; max-width: 100%;';
        cap.contentEditable = isSelected ? 'true' : 'false';
        cap.setAttribute('data-placeholder', 'Type a caption...');
        cap.innerHTML = settings.caption || '';

        if (!settings.caption && isSelected) {
          cap.style.color = 'var(--ws-text-tertiary)';
          cap.textContent = 'Type a caption...';
        }

        cap.onfocus = () => {
          if (cap.textContent === 'Type a caption...') {
            cap.textContent = '';
            cap.style.color = 'var(--ws-text-secondary)';
          }
        };
        cap.onblur = () => {
          const val = cap.textContent?.trim();
          if (val === 'Type a caption...' || val === '') {
            const s = { ...settings, caption: '' };
            wrapper.setAttribute('data-block-settings', JSON.stringify(s));
            wrapper.dispatchEvent(new Event('input', { bubbles: true }));
          } else {
            const s = { ...settings, caption: val };
            wrapper.setAttribute('data-block-settings', JSON.stringify(s));
            wrapper.dispatchEvent(new Event('input', { bubbles: true }));
          }
        };
        cap.onkeydown = (e) => { e.stopPropagation(); };
        cap.onpaste = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const text = e.clipboardData?.getData('text/plain') || '';
          document.execCommand('insertText', false, text);
        };


        wrapper.appendChild(cap);
      }
    }
  }

export function upgradeRawImageToBlock(img: HTMLImageElement, editorAPI: import('./types').BlockEditorAPI): HTMLElement | null {
  if (!img || !img.parentNode) return null;
  // Don't upgrade if it's already inside a block
  if (img.closest('[data-block-id]')) return null;

  const wrapper = document.createElement('div');
  const blockId = 'blk_' + Math.random().toString(36).substr(2, 9);
  wrapper.setAttribute('data-block-id', blockId);
  wrapper.setAttribute('data-block-type', 'image');
  wrapper.setAttribute('data-block-selected', 'true');
  
  const width = img.style.width || img.getAttribute('width') || undefined;
  const height = img.style.height || img.getAttribute('height') || undefined;
  const settings = { url: img.src, layout: 'inline', width, height };
  wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
  
  img.parentNode.replaceChild(wrapper, img);
  buildImageDOM(wrapper, settings, editorAPI);
  
  return wrapper;
}
