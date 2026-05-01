import { BlockEditorAPI } from './types';

export function buildVideoDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
    wrapper.innerHTML = '';

    const layout = settings.layout || 'inline';
    if (layout === 'inline') {
      wrapper.style.cssText = 'display: inline-block; width: 100%; max-width: 100%; margin: 8px 0; position: relative;';
    } else if (layout === 'center') {
      wrapper.style.cssText = 'display: flex; justify-content: center; width: 100%; margin: 16px 0; position: relative; flex-direction: column; align-items: center;';
    } else if (layout === 'wrap-left') {
      wrapper.style.cssText = 'float: left; margin: 8px 16px 8px 0; max-width: 50%; position: relative;';
    } else if (layout === 'wrap-right') {
      wrapper.style.cssText = 'float: right; margin: 8px 0 8px 16px; max-width: 50%; position: relative;';
    }

    if (!settings?.url) {
      const ph = document.createElement('div');
      ph.style.cssText = 'border: 1px solid var(--ws-border); border-radius: 6px; padding: 16px; background: var(--ws-bg-subtle); display: flex; flex-direction: column; gap: 12px; margin: 8px 0;';

      const header = document.createElement('div');
      header.style.cssText = 'display: flex; align-items: center; gap: 8px; color: var(--ws-text); font-weight: 500; font-size: 14px;';
      header.innerHTML = '🎥 <span>Add Video</span>';

      const inputRow = document.createElement('div');
      inputRow.style.cssText = 'display: flex; gap: 8px;';

      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = 'Paste YouTube, Vimeo link...';
      input.style.cssText = 'flex: 1; padding: 8px 12px; border: 1px solid var(--ws-border-strong); border-radius: 4px; background: var(--ws-bg); color: var(--ws-text); outline: none; font-size: 13px;';

      const embedBtn = document.createElement('button');
      embedBtn.textContent = 'Embed';
      embedBtn.style.cssText = 'padding: 8px 16px; background: var(--ws-primary); color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 13px; font-weight: 500;';

      const uploadBtn = document.createElement('button');
      uploadBtn.textContent = 'Upload File';
      uploadBtn.style.cssText = 'padding: 8px 16px; background: transparent; color: var(--ws-text-secondary); border: 1px solid var(--ws-border-strong); border-radius: 4px; cursor: pointer; font-size: 13px; font-weight: 500;';

      const processUrl = (url: string) => {
        if (!url) return;
        const newSettings = { ...settings, url };
        wrapper.setAttribute('data-block-settings', JSON.stringify(newSettings));
        buildVideoDOM(wrapper, newSettings, editorAPI);
        wrapper.dispatchEvent(new Event('input', { bubbles: true }));
      };

      embedBtn.onclick = (e) => { e.preventDefault(); processUrl(input.value); };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); processUrl(input.value); }
        e.stopPropagation();
      };

      uploadBtn.onclick = (e) => {
        e.preventDefault();
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'video/mp4, video/webm, video/ogg';
        fileInput.onchange = (ev) => {
          const file = (ev.target as HTMLInputElement).files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = (re) => {
            processUrl(re.target?.result as string);
          };
          reader.readAsDataURL(file);
        };
        fileInput.click();
      };

      inputRow.appendChild(input);
      inputRow.appendChild(embedBtn);
      inputRow.appendChild(uploadBtn);

      ph.appendChild(header);
      ph.appendChild(inputRow);

      wrapper.appendChild(ph);
    } else {
      const container = document.createElement('div');
      container.style.cssText = 'position: relative; display: inline-block; width: 100%; user-select: none;';
      container.contentEditable = 'false';

      const width = settings.width || 640;
      container.style.width = typeof width === 'number' ? `${width}px` : width;
      container.style.maxWidth = '100%';

      const aspectWrapper = document.createElement('div');
      aspectWrapper.style.cssText = 'position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 8px; background: var(--ws-bg-subtle);';

      const isBase64 = settings.url.startsWith('data:video');

      if (isBase64 || settings.url.endsWith('.mp4') || settings.url.endsWith('.webm')) {
        const video = document.createElement('video');
        video.src = settings.url;
        video.controls = true;
        video.style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; border-radius: 8px; object-fit: contain;';
        aspectWrapper.appendChild(video);
      } else {
        const iframe = document.createElement('iframe');
        let finalUrl = settings.url;
        if (finalUrl.includes('youtube.com/watch?v=')) {
          const v = new URL(finalUrl).searchParams.get('v');
          if (v) finalUrl = `https://www.youtube.com/embed/${v}`;
          else {
            let match = finalUrl.match(/embed\/([^?&]+)/);
            if (!match) {
              finalUrl = finalUrl.replace('watch?v=', 'embed/');
              const ampersand = finalUrl.indexOf('&');
              if (ampersand > -1) finalUrl = finalUrl.substring(0, ampersand);
            }
          }
        } else if (finalUrl.includes('youtu.be/')) {
          const v = finalUrl.split('youtu.be/')[1].split('?')[0];
          finalUrl = `https://www.youtube.com/embed/${v}`;
        } else if (finalUrl.includes('vimeo.com/')) {
          const v = finalUrl.split('vimeo.com/')[1].split('?')[0];
          finalUrl = `https://player.vimeo.com/video/${v}`;
        }

        iframe.src = finalUrl;
        iframe.frameBorder = '0';
        iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
        iframe.allowFullscreen = true;
        iframe.style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; border-radius: 8px; border: none;';
        aspectWrapper.appendChild(iframe);
      }

      container.appendChild(aspectWrapper);

      const isSelected = wrapper.getAttribute('data-block-selected') === 'true';

      if (isSelected) {
        container.style.outline = '3px solid var(--ws-primary)';
        container.style.outlineOffset = '2px';
        container.style.borderRadius = '8px';

        const positions = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
        positions.forEach(pos => {
          const handle = document.createElement('div');
          handle.className = 'resize-handle';
          handle.style.cssText = `
            position: absolute; width: 12px; height: 12px; background: var(--ws-primary); border: 2px solid white; border-radius: 50%; z-index: 10;
          `;
          if (pos.includes('top')) handle.style.top = '-6px'; else handle.style.bottom = '-6px';
          if (pos.includes('left')) handle.style.left = '-6px'; else handle.style.right = '-6px';

          if (pos === 'top-left' || pos === 'bottom-right') handle.style.cursor = 'nwse-resize';
          else handle.style.cursor = 'nesw-resize';

          handle.onmousedown = (e) => {
            e.preventDefault();
            e.stopPropagation();
            const startX = e.clientX;
            const startWidth = container.offsetWidth;

            const dragOverlay = document.createElement('div');
            dragOverlay.style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 999;';
            aspectWrapper.appendChild(dragOverlay);

            const onMouseMove = (moveEvent: MouseEvent) => {
              const dx = moveEvent.clientX - startX;
              const isLeft = pos.includes('left');
              const newWidth = isLeft ? startWidth - dx : startWidth + dx;
              if (newWidth > 200) {
                container.style.width = `${newWidth}px`;
              }
            };

            const onMouseUp = () => {
              document.removeEventListener('mousemove', onMouseMove);
              document.removeEventListener('mouseup', onMouseUp);
              dragOverlay.remove();
              const finalSettings = { ...settings, width: container.offsetWidth };
              wrapper.setAttribute('data-block-settings', JSON.stringify(finalSettings));
              wrapper.dispatchEvent(new Event('input', { bubbles: true }));
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
          };
          container.appendChild(handle);
        });

        const tb = document.createElement('div');
        tb.className = 'video-floating-toolbar';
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
          buildVideoDOM(wrapper, s, editorAPI);
          wrapper.dispatchEvent(new Event('input', { bubbles: true }));
        };

        tb.appendChild(createBtn('◫', 'Inline', () => updateLayout('inline'), layout === 'inline'));
        tb.appendChild(createBtn('⊟', 'Center', () => updateLayout('center'), layout === 'center'));
        tb.appendChild(createBtn('◧', 'Wrap Left', () => updateLayout('wrap-left'), layout === 'wrap-left'));
        tb.appendChild(createBtn('◨', 'Wrap Right', () => updateLayout('wrap-right'), layout === 'wrap-right'));

        const divi = document.createElement('div'); divi.style.cssText = 'width: 1px; background: var(--ws-border); margin: 4px;'; tb.appendChild(divi);

        tb.appendChild(createBtn('🔄', 'Replace Video', () => {
          const s = { ...settings };
          delete s.url;
          wrapper.setAttribute('data-block-settings', JSON.stringify(s));
          buildVideoDOM(wrapper, s, editorAPI);
          wrapper.dispatchEvent(new Event('input', { bubbles: true }));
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

        wrapper.appendChild(cap);
      }
    }
  }