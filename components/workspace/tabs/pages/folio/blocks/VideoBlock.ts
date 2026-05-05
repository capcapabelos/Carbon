import { BlockEditorAPI } from './types';

// ─── URL helper ──────────────────────────────────────────────────────────────
function getEmbedUrl(url: string): string {
  if (url.includes('youtube.com/watch?v=')) {
    const v = new URL(url).searchParams.get('v');
    return v ? `https://www.youtube.com/embed/${v}?autoplay=0&rel=0` : url;
  }
  if (url.includes('youtu.be/')) {
    const v = url.split('youtu.be/')[1].split('?')[0];
    return `https://www.youtube.com/embed/${v}?autoplay=0&rel=0`;
  }
  if (url.includes('vimeo.com/')) {
    const v = url.split('vimeo.com/')[1].split('?')[0];
    return `https://player.vimeo.com/video/${v}`;
  }
  return url;
}

// ─── Layout helper ───────────────────────────────────────────────────────────
function applyVideoLayout(wrapper: HTMLElement, layout: string) {
  const styleMap: Record<string, string> = {
    inline:     'display:block;width:100%;margin:8px 0;position:relative;',
    center:     'display:flex;justify-content:center;width:100%;margin:16px 0;position:relative;flex-direction:column;align-items:center;',
    'wrap-left':  'float:left;margin:8px 16px 8px 0;max-width:50%;position:relative;',
    'wrap-right': 'float:right;margin:8px 0 8px 16px;max-width:50%;position:relative;',
    'full-width': 'display:block;width:100%;margin:8px 0;position:relative;',
  };
  wrapper.style.cssText = styleMap[layout] || styleMap['inline'];
}

// ─── Main build function ──────────────────────────────────────────────────────
export function buildVideoDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';
  const layout = settings.layout || 'inline';
  applyVideoLayout(wrapper, layout);

  // ── EMPTY PLACEHOLDER ─────────────────────────────────────────────────────
  if (!settings?.url) {
    const ph = document.createElement('div');
    ph.style.cssText = [
      'border:2px dashed var(--ws-border-strong);border-radius:10px;',
      'padding:32px 24px;background:var(--ws-bg-subtle);',
      'display:flex;flex-direction:column;align-items:center;gap:16px;',
      'margin:8px 0;cursor:pointer;transition:border-color 0.2s;',
    ].join('');

    ph.innerHTML = `
      <div style="font-size:36px;line-height:1;">🎥</div>
      <div style="font-size:15px;font-weight:600;color:var(--ws-text);">Add a Video</div>
      <div style="font-size:12px;color:var(--ws-text-tertiary);">Supports YouTube, Vimeo, or direct MP4 upload</div>
    `;
    ph.onmouseover = () => { ph.style.borderColor = 'var(--ws-primary)'; };
    ph.onmouseout = () => { ph.style.borderColor = 'var(--ws-border-strong)'; };

    const inputRow = document.createElement('div');
    inputRow.style.cssText = 'display:flex;gap:8px;width:100%;max-width:480px;';

    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Paste YouTube or Vimeo URL…';
    input.style.cssText = [
      'flex:1;padding:9px 14px;border:1px solid var(--ws-border-strong);',
      'border-radius:6px;background:var(--ws-bg);color:var(--ws-text);',
      'outline:none;font-size:13px;font-family:inherit;',
    ].join('');
    input.onclick = e => e.stopPropagation();
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); processUrl(input.value); } e.stopPropagation(); };

    const embedBtn = document.createElement('button');
    embedBtn.textContent = 'Embed';
    embedBtn.style.cssText = 'padding:9px 18px;background:var(--ws-primary);color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px;font-weight:500;white-space:nowrap;';
    embedBtn.onclick = e => { e.preventDefault(); e.stopPropagation(); processUrl(input.value); };

    const uploadBtn = document.createElement('button');
    uploadBtn.textContent = '📁 Upload';
    uploadBtn.style.cssText = 'padding:9px 14px;background:transparent;color:var(--ws-text-secondary);border:1px solid var(--ws-border-strong);border-radius:6px;cursor:pointer;font-size:13px;white-space:nowrap;';
    uploadBtn.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      const fi = document.createElement('input');
      fi.type = 'file'; fi.accept = 'video/mp4,video/webm,video/ogg';
      fi.onchange = (ev) => {
        const file = (ev.target as HTMLInputElement).files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (re) => processUrl(re.target?.result as string);
        reader.readAsDataURL(file);
      };
      fi.click();
    };

    const processUrl = (url: string) => {
      if (!url.trim()) return;
      const s = { ...settings, url: url.trim() };
      wrapper.setAttribute('data-block-settings', JSON.stringify(s));
      buildVideoDOM(wrapper, s, editorAPI);
      wrapper.dispatchEvent(new Event('input', { bubbles: true }));
    };

    inputRow.appendChild(input);
    inputRow.appendChild(embedBtn);
    inputRow.appendChild(uploadBtn);
    ph.appendChild(inputRow);
    wrapper.appendChild(ph);
    return;
  }

  // ── VIDEO PLAYER ──────────────────────────────────────────────────────────
  const isSelected = wrapper.getAttribute('data-block-selected') === 'true';
  const container = document.createElement('div');
  container.style.cssText = 'position:relative;display:block;user-select:none;';
  container.contentEditable = 'false';

  const playerWidth = layout === 'full-width' ? '100%' : `${settings.width || 640}px`;
  container.style.width = playerWidth;
  container.style.maxWidth = '100%';

  // Aspect ratio wrapper (16:9)
  const aspectBox = document.createElement('div');
  aspectBox.style.cssText = 'position:relative;padding-bottom:56.25%;height:0;overflow:hidden;border-radius:10px;background:#111;';

  const isLocal = settings.url.startsWith('data:video') || /\.(mp4|webm|ogg)$/i.test(settings.url);
  if (isLocal) {
    const video = document.createElement('video');
    video.src = settings.url;
    video.controls = true;
    video.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;border-radius:10px;object-fit:contain;background:#000;';
    aspectBox.appendChild(video);
  } else {
    const iframe = document.createElement('iframe');
    iframe.src = getEmbedUrl(settings.url);
    iframe.frameBorder = '0';
    iframe.allow = 'accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture;fullscreen';
    iframe.allowFullscreen = true;
    iframe.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;border:none;border-radius:10px;';
    aspectBox.appendChild(iframe);
  }
  container.appendChild(aspectBox);

  // ── SELECTED STATE: toolbar + resize handles ──────────────────────────────
  if (isSelected) {
    container.style.outline = '2px solid var(--ws-primary)';
    container.style.outlineOffset = '2px';
    container.style.borderRadius = '10px';

    // Floating Toolbar
    const tb = document.createElement('div');
    tb.style.cssText = [
      'position:absolute;top:-44px;left:50%;transform:translateX(-50%);',
      'background:var(--ws-bg-elevated);border:1px solid var(--ws-border-strong);',
      'border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,0.12);',
      'display:flex;align-items:center;gap:2px;padding:4px 6px;z-index:20;white-space:nowrap;',
    ].join('');

    const mkBtn = (icon: string, title: string, onClick: () => void, active = false) => {
      const btn = document.createElement('button');
      btn.innerHTML = icon; btn.title = title;
      btn.style.cssText = `width:28px;height:28px;border:none;border-radius:5px;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:13px;color:var(--ws-text-secondary);background:${active ? 'rgba(45,114,210,0.12)' : 'transparent'};`;
      btn.onmouseover = () => { btn.style.background = 'var(--ws-bg-hover)'; };
      btn.onmouseout = () => { btn.style.background = active ? 'rgba(45,114,210,0.12)' : 'transparent'; };
      btn.onclick = e => { e.preventDefault(); e.stopPropagation(); onClick(); };
      return btn;
    };

    const divider = () => { const d = document.createElement('div'); d.style.cssText = 'width:1px;height:18px;background:var(--ws-border);margin:0 2px;'; return d; };

    const setLayout = (l: string) => {
      const s = { ...settings, layout: l };
      wrapper.setAttribute('data-block-settings', JSON.stringify(s));
      buildVideoDOM(wrapper, s, editorAPI);
      wrapper.dispatchEvent(new Event('input', { bubbles: true }));
    };

    // SVG icons for layout
    const icoInline = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1" y="3" width="12" height="8" rx="1.5"/></svg>';
    const icoCenter = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="8" height="8" rx="1"/><path d="M1 7h2M11 7h2"/></svg>';
    const icoLeft = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1" y="3" width="7" height="8" rx="1"/><path d="M10 5h3M10 7h3M10 9h3"/></svg>';
    const icoRight = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="6" y="3" width="7" height="8" rx="1"/><path d="M1 5h3M1 7h3M1 9h3"/></svg>';
    const icoFull = '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1" y="4" width="12" height="6" rx="1"/><path d="M1 4V2M13 4V2M1 10v2M13 10v2"/></svg>';

    tb.appendChild(mkBtn(icoInline, 'Inline', () => setLayout('inline'), layout === 'inline'));
    tb.appendChild(mkBtn(icoCenter, 'Center', () => setLayout('center'), layout === 'center'));
    tb.appendChild(mkBtn(icoLeft, 'Wrap Left', () => setLayout('wrap-left'), layout === 'wrap-left'));
    tb.appendChild(mkBtn(icoRight, 'Wrap Right', () => setLayout('wrap-right'), layout === 'wrap-right'));
    tb.appendChild(mkBtn(icoFull, 'Full Width', () => setLayout('full-width'), layout === 'full-width'));
    tb.appendChild(divider());
    tb.appendChild(mkBtn('🔄', 'Replace Video', () => {
      const s = { ...settings }; delete s.url;
      wrapper.setAttribute('data-block-settings', JSON.stringify(s));
      buildVideoDOM(wrapper, s, editorAPI);
    }));

    container.appendChild(tb);

    // Resize handles (right edge only — width)
    [{ pos: 'right', cursor: 'ew-resize', style: 'position:absolute;right:-5px;top:50%;transform:translateY(-50%);width:10px;height:28px;background:var(--ws-primary);border:2px solid #fff;border-radius:4px;cursor:ew-resize;z-index:10;' }].forEach(({ pos, cursor, style }) => {
      const h = document.createElement('div');
      h.style.cssText = style;
      h.onmousedown = (e) => {
        e.preventDefault(); e.stopPropagation();
        const startX = e.clientX;
        const startW = container.offsetWidth;
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;cursor:ew-resize;z-index:999;';
        document.body.appendChild(overlay);
        const onMove = (ev: MouseEvent) => {
          const newW = Math.max(300, startW + (ev.clientX - startX));
          container.style.width = `${newW}px`;
        };
        const onUp = () => {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          overlay.remove();
          const s = { ...settings, width: container.offsetWidth };
          wrapper.setAttribute('data-block-settings', JSON.stringify(s));
          wrapper.dispatchEvent(new Event('input', { bubbles: true }));
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      };
      container.appendChild(h);
    });
  }

  wrapper.appendChild(container);

  // Caption
  if (isSelected || settings.caption) {
    const cap = document.createElement('div');
    cap.style.cssText = 'text-align:center;font-size:13px;color:var(--ws-text-secondary);margin-top:6px;padding:2px;outline:none;min-height:20px;';
    cap.contentEditable = isSelected ? 'true' : 'false';
    cap.setAttribute('data-placeholder', 'Type a caption...');
    cap.textContent = settings.caption || (isSelected ? 'Type a caption...' : '');
    if (!settings.caption && isSelected) cap.style.color = 'var(--ws-text-tertiary)';
    cap.onfocus = () => { if (cap.textContent === 'Type a caption...') { cap.textContent = ''; cap.style.color = 'var(--ws-text-secondary)'; } };
    cap.onblur = () => {
      const val = cap.textContent?.trim() || '';
      const s = { ...settings, caption: val };
      wrapper.setAttribute('data-block-settings', JSON.stringify(s));
      wrapper.dispatchEvent(new Event('input', { bubbles: true }));
    };
    cap.onkeydown = (e) => e.stopPropagation();
    wrapper.appendChild(cap);
  }
}