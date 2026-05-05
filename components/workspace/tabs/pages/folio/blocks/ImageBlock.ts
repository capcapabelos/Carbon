/**
 * ImageBlock.ts — MS Word-style Image Block for FolioEditor
 *
 * Features:
 * - 8-point resize handles (4 corners + 4 edge midpoints)
 * - Corner handles maintain aspect ratio; edge handles resize freely
 * - Live size indicator tooltip during resize
 * - Floating toolbar: Layout, Style, Replace, Alt Text, Delete
 * - Layout modes: inline, center, wrap-left, wrap-right, full-width
 * - Image styles: default, rounded, shadow, bordered
 * - Editable caption below image
 * - Click-to-upload on empty placeholder
 * - Auto-upgrade raw <img> tags to managed Image Blocks
 */

import { BlockEditorAPI } from './types';

// ─── Layout helpers ──────────────────────────────────────────────────
function applyLayout(wrapper: HTMLElement, layout: string) {
  // Reset float/clear first
  wrapper.style.float = 'none';
  wrapper.style.clear = 'none';

  switch (layout) {
    case 'center':
      wrapper.style.cssText = 'display: flex; justify-content: center; align-items: center; flex-direction: column; width: 100%; margin: 16px 0; position: relative;';
      break;
    case 'wrap-left':
      wrapper.style.cssText = 'float: left; margin: 8px 16px 8px 0; max-width: 50%; position: relative; clear: left;';
      break;
    case 'wrap-right':
      wrapper.style.cssText = 'float: right; margin: 8px 0 8px 16px; max-width: 50%; position: relative; clear: right;';
      break;
    case 'full-width':
      wrapper.style.cssText = 'display: block; width: 100%; margin: 16px 0; position: relative;';
      break;
    case 'inline':
    default:
      wrapper.style.cssText = 'display: inline-block; max-width: 100%; margin: 8px 4px; vertical-align: middle; position: relative;';
      break;
  }
}

// ─── Style helpers ───────────────────────────────────────────────────
function applyImageStyle(img: HTMLImageElement, style: string) {
  img.style.borderRadius = '4px';
  img.style.border = 'none';
  img.style.boxShadow = 'none';

  switch (style) {
    case 'rounded':
      img.style.borderRadius = '12px';
      break;
    case 'shadow':
      img.style.borderRadius = '8px';
      img.style.boxShadow = '0 8px 24px rgba(0,0,0,0.12)';
      break;
    case 'bordered':
      img.style.borderRadius = '4px';
      img.style.border = '1px solid var(--ws-border-strong)';
      break;
    case 'default':
    default:
      img.style.borderRadius = '4px';
      break;
  }
}

// ─── Toolbar button factory ──────────────────────────────────────────
function createToolbarBtn(icon: string, title: string, onClick: () => void, active?: boolean): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.innerHTML = icon;
  btn.title = title;
  btn.style.cssText = `
    width: 28px; height: 28px; border: none;
    background: ${active ? 'var(--ws-bg-subtle)' : 'transparent'};
    border-radius: 4px; cursor: pointer; display: flex;
    align-items: center; justify-content: center;
    color: var(--ws-text-secondary); font-size: 14px;
    transition: background 0.1s;
  `;
  btn.onmouseenter = () => { btn.style.background = 'var(--ws-bg-subtle)'; };
  btn.onmouseleave = () => { btn.style.background = active ? 'var(--ws-bg-subtle)' : 'transparent'; };
  btn.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };
  btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); onClick(); };
  return btn;
}

function createDivider(): HTMLDivElement {
  const d = document.createElement('div');
  d.style.cssText = 'width: 1px; background: var(--ws-border); margin: 4px 2px; align-self: stretch;';
  return d;
}

// ─── 8-Point Resize System ──────────────────────────────────────────
type HandlePosition = 'top-left' | 'top' | 'top-right' | 'right' | 'bottom-right' | 'bottom' | 'bottom-left' | 'left';

interface HandleConfig {
  pos: HandlePosition;
  cursor: string;
  /** Placement: [top|bottom|vcenter, left|right|hcenter] */
  vertical: 'top' | 'bottom' | 'vcenter';
  horizontal: 'left' | 'right' | 'hcenter';
  /** Does this handle resize in the X direction? */
  resizeX: boolean;
  /** Does this handle resize in the Y direction? */
  resizeY: boolean;
  /** Is this a corner handle (maintains aspect ratio)? */
  isCorner: boolean;
  /** Invert X direction? (left handles shrink when moving right) */
  invertX: boolean;
  /** Invert Y direction? (top handles shrink when moving down) */
  invertY: boolean;
}

const HANDLE_CONFIGS: HandleConfig[] = [
  { pos: 'top-left', cursor: 'nwse-resize', vertical: 'top', horizontal: 'left', resizeX: true, resizeY: true, isCorner: true, invertX: true, invertY: true },
  { pos: 'top', cursor: 'ns-resize', vertical: 'top', horizontal: 'hcenter', resizeX: false, resizeY: true, isCorner: false, invertX: false, invertY: true },
  { pos: 'top-right', cursor: 'nesw-resize', vertical: 'top', horizontal: 'right', resizeX: true, resizeY: true, isCorner: true, invertX: false, invertY: true },
  { pos: 'right', cursor: 'ew-resize', vertical: 'vcenter', horizontal: 'right', resizeX: true, resizeY: false, isCorner: false, invertX: false, invertY: false },
  { pos: 'bottom-right', cursor: 'nwse-resize', vertical: 'bottom', horizontal: 'right', resizeX: true, resizeY: true, isCorner: true, invertX: false, invertY: false },
  { pos: 'bottom', cursor: 'ns-resize', vertical: 'bottom', horizontal: 'hcenter', resizeX: false, resizeY: true, isCorner: false, invertX: false, invertY: false },
  { pos: 'bottom-left', cursor: 'nesw-resize', vertical: 'bottom', horizontal: 'left', resizeX: true, resizeY: true, isCorner: true, invertX: true, invertY: false },
  { pos: 'left', cursor: 'ew-resize', vertical: 'vcenter', horizontal: 'left', resizeX: true, resizeY: false, isCorner: false, invertX: true, invertY: false },
];

const MIN_SIZE = 30;

function attachResizeHandles(
  container: HTMLDivElement,
  img: HTMLImageElement,
  wrapper: HTMLElement,
  settings: any,
  editorAPI: BlockEditorAPI
) {
  // Size indicator tooltip
  const sizeIndicator = document.createElement('div');
  sizeIndicator.style.cssText = `
    position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
    background: rgba(0,0,0,0.75); color: white; font-size: 11px; font-weight: 600;
    padding: 3px 8px; border-radius: 4px; pointer-events: none;
    z-index: 30; display: none; white-space: nowrap; font-family: monospace;
  `;
  container.appendChild(sizeIndicator);

  for (const cfg of HANDLE_CONFIGS) {
    const handle = document.createElement('div');
    handle.className = 'resize-handle';
    handle.style.cssText = `
      position: absolute; width: 10px; height: 10px;
      background: white; border: 1.5px solid var(--ws-primary);
      border-radius: 1px; z-index: 10;
      box-shadow: 0 1px 3px rgba(0,0,0,0.2);
      cursor: ${cfg.cursor};
      transition: transform 0.1s;
    `;

    // Position the handle
    if (cfg.vertical === 'top') handle.style.top = '-5px';
    else if (cfg.vertical === 'bottom') handle.style.bottom = '-5px';
    else { handle.style.top = '50%'; handle.style.marginTop = '-5px'; }

    if (cfg.horizontal === 'left') handle.style.left = '-5px';
    else if (cfg.horizontal === 'right') handle.style.right = '-5px';
    else { handle.style.left = '50%'; handle.style.marginLeft = '-5px'; }

    // Hover effect
    handle.onmouseenter = () => { handle.style.transform = 'scale(1.2)'; };
    handle.onmouseleave = () => { handle.style.transform = 'scale(1)'; };

    // Drag-to-resize
    handle.onmousedown = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const startX = e.clientX;
      const startY = e.clientY;
      const startWidth = img.offsetWidth;
      const startHeight = img.offsetHeight;
      const aspectRatio = startWidth / startHeight;

      sizeIndicator.style.display = 'block';
      sizeIndicator.textContent = `${startWidth} × ${startHeight}`;

      // Prevent text selection during resize
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = cfg.cursor;

      const onMouseMove = (moveEvent: MouseEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;

        let newWidth = startWidth;
        let newHeight = startHeight;

        if (cfg.isCorner) {
          // Corner: maintain aspect ratio based on the dominant axis
          const effectiveDx = cfg.invertX ? -dx : dx;
          const effectiveDy = cfg.invertY ? -dy : dy;

          // Use the larger delta to drive the resize
          const deltaByX = effectiveDx;
          const deltaByY = effectiveDy * aspectRatio;
          const delta = Math.abs(deltaByX) > Math.abs(deltaByY) ? deltaByX : deltaByY;

          newWidth = Math.max(MIN_SIZE, startWidth + delta);
          newHeight = Math.round(newWidth / aspectRatio);
        } else {
          // Edge: resize freely in one direction
          if (cfg.resizeX) {
            const effectiveDx = cfg.invertX ? -dx : dx;
            newWidth = Math.max(MIN_SIZE, startWidth + effectiveDx);
          }
          if (cfg.resizeY) {
            const effectiveDy = cfg.invertY ? -dy : dy;
            newHeight = Math.max(MIN_SIZE, startHeight + effectiveDy);
          }
        }

        img.style.width = `${newWidth}px`;
        img.style.height = cfg.isCorner ? 'auto' : `${newHeight}px`;

        sizeIndicator.textContent = `${Math.round(newWidth)} × ${Math.round(cfg.isCorner ? newWidth / aspectRatio : newHeight)}`;
      };

      const onMouseUp = () => {
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = '';
        sizeIndicator.style.display = 'none';

        const finalSettings = {
          ...settings,
          width: img.offsetWidth,
          height: img.offsetHeight,
        };
        wrapper.setAttribute('data-block-settings', JSON.stringify(finalSettings));
        wrapper.dispatchEvent(new Event('input', { bubbles: true }));
        editorAPI.triggerAutoSave();
      };

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    };

    container.appendChild(handle);
  }
}

// ─── Floating Toolbar ────────────────────────────────────────────────
function attachFloatingToolbar(
  container: HTMLDivElement,
  img: HTMLImageElement,
  wrapper: HTMLElement,
  settings: any,
  editorAPI: BlockEditorAPI
) {
  const layout = settings.layout || 'inline';
  const styleClass = settings.imageStyle || 'default';

  const tb = document.createElement('div');
  tb.className = 'image-floating-toolbar';
  tb.style.cssText = `
    position: absolute; top: -44px; left: 50%; transform: translateX(-50%);
    background: var(--ws-bg); border: 1px solid var(--ws-border);
    border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.12);
    display: flex; gap: 2px; padding: 4px; z-index: 20; white-space: nowrap;
  `;

  const rebuildWith = (newSettings: any) => {
    wrapper.setAttribute('data-block-settings', JSON.stringify(newSettings));
    buildImageDOM(wrapper, newSettings, editorAPI);
    wrapper.dispatchEvent(new Event('input', { bubbles: true }));
    editorAPI.triggerAutoSave();
  };

  // ── Layout buttons ──
  tb.appendChild(createToolbarBtn('⊞', 'Inline', () => rebuildWith({ ...settings, layout: 'inline' }), layout === 'inline'));
  tb.appendChild(createToolbarBtn('⊟', 'Center', () => rebuildWith({ ...settings, layout: 'center' }), layout === 'center'));
  tb.appendChild(createToolbarBtn('◧', 'Wrap Left', () => rebuildWith({ ...settings, layout: 'wrap-left' }), layout === 'wrap-left'));
  tb.appendChild(createToolbarBtn('◨', 'Wrap Right', () => rebuildWith({ ...settings, layout: 'wrap-right' }), layout === 'wrap-right'));
  tb.appendChild(createToolbarBtn('⬛', 'Full Width', () => rebuildWith({ ...settings, layout: 'full-width' }), layout === 'full-width'));

  tb.appendChild(createDivider());

  // ── Style buttons ──
  tb.appendChild(createToolbarBtn('▫', 'Default', () => rebuildWith({ ...settings, imageStyle: 'default' }), styleClass === 'default'));
  tb.appendChild(createToolbarBtn('▢', 'Rounded', () => rebuildWith({ ...settings, imageStyle: 'rounded' }), styleClass === 'rounded'));
  tb.appendChild(createToolbarBtn('◻', 'Shadow', () => rebuildWith({ ...settings, imageStyle: 'shadow' }), styleClass === 'shadow'));
  tb.appendChild(createToolbarBtn('▣', 'Bordered', () => rebuildWith({ ...settings, imageStyle: 'bordered' }), styleClass === 'bordered'));

  tb.appendChild(createDivider());

  // ── Replace Image ──
  tb.appendChild(createToolbarBtn('🔄', 'Replace Image', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = (ev) => {
      const f = (ev.target as HTMLInputElement).files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = (re) => {
        rebuildWith({ ...settings, url: re.target?.result as string });
      };
      reader.readAsDataURL(f);
    };
    input.click();
  }));

  // ── Alt Text ──
  tb.appendChild(createToolbarBtn('✎', 'Edit Alt Text', () => {
    const current = settings.altText || '';
    const newAlt = prompt('Alt text (accessibility):', current);
    if (newAlt !== null) {
      rebuildWith({ ...settings, altText: newAlt });
    }
  }));

  container.appendChild(tb);
}

// ─── Caption ─────────────────────────────────────────────────────────
function attachCaption(
  wrapper: HTMLElement,
  settings: any,
  isSelected: boolean,
  editorAPI: BlockEditorAPI
) {
  if (!settings.caption && !isSelected) return;

  const cap = document.createElement('div');
  cap.style.cssText = `
    text-align: center; font-size: 13px; color: var(--ws-text-secondary);
    margin-top: 8px; padding: 4px 8px; outline: none;
    min-width: 80px; max-width: 100%; line-height: 1.4;
  `;
  cap.contentEditable = isSelected ? 'true' : 'false';

  if (settings.caption) {
    cap.textContent = settings.caption;
  } else if (isSelected) {
    cap.textContent = 'Type a caption...';
    cap.style.color = 'var(--ws-text-tertiary)';
    cap.style.fontStyle = 'italic';
  }

  cap.onfocus = () => {
    if (cap.textContent === 'Type a caption...') {
      cap.textContent = '';
      cap.style.color = 'var(--ws-text-secondary)';
      cap.style.fontStyle = 'normal';
    }
  };

  cap.onblur = () => {
    const val = cap.textContent?.trim() || '';
    const isPlaceholder = val === 'Type a caption...' || val === '';
    const newSettings = { ...settings, caption: isPlaceholder ? '' : val };
    wrapper.setAttribute('data-block-settings', JSON.stringify(newSettings));
    wrapper.dispatchEvent(new Event('input', { bubbles: true }));
    editorAPI.triggerAutoSave();
  };

  // Prevent editor-level key handling from interfering
  cap.onkeydown = (e) => { e.stopPropagation(); };
  cap.onpaste = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const text = e.clipboardData?.getData('text/plain') || '';
    document.execCommand('insertText', false, text);
  };

  wrapper.appendChild(cap);
}

// ─── Empty Placeholder (click-to-upload) ─────────────────────────────
function buildPlaceholder(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  const ph = document.createElement('div');
  ph.style.cssText = `
    border: 2px dashed var(--ws-border); border-radius: 8px;
    padding: 40px 32px; text-align: center;
    color: var(--ws-text-tertiary); background: var(--ws-bg-subtle);
    cursor: pointer; transition: all 0.15s;
    display: flex; flex-direction: column; align-items: center; gap: 8px;
  `;
  ph.innerHTML = `
    <div style="font-size: 32px; opacity: 0.6;">🖼️</div>
    <div style="font-size: 13px; font-weight: 500;">Click to upload image</div>
    <div style="font-size: 11px; color: var(--ws-text-quaternary);">or drag & drop</div>
  `;

  ph.onmouseenter = () => {
    ph.style.borderColor = 'var(--ws-primary)';
    ph.style.background = 'rgba(45, 114, 210, 0.04)';
  };
  ph.onmouseleave = () => {
    ph.style.borderColor = 'var(--ws-border)';
    ph.style.background = 'var(--ws-bg-subtle)';
  };

  ph.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = (ev) => {
      const f = (ev.target as HTMLInputElement).files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = (re) => {
        const newSettings = { ...settings, url: re.target?.result as string };
        wrapper.setAttribute('data-block-settings', JSON.stringify(newSettings));
        wrapper.setAttribute('data-block-selected', 'true');
        buildImageDOM(wrapper, newSettings, editorAPI);
        wrapper.dispatchEvent(new Event('input', { bubbles: true }));
        editorAPI.triggerAutoSave();
      };
      reader.readAsDataURL(f);
    };
    input.click();
  };

  wrapper.appendChild(ph);
}

// ═════════════════════════════════════════════════════════════════════
// MAIN EXPORT: buildImageDOM
// ═════════════════════════════════════════════════════════════════════
export function buildImageDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  wrapper.innerHTML = '';

  const layout = settings.layout || 'inline';
  applyLayout(wrapper, layout);

  // ── No URL → show placeholder ──
  if (!settings?.url) {
    buildPlaceholder(wrapper, settings, editorAPI);
    return;
  }

  // ── Build image container ──
  const container = document.createElement('div');
  container.style.cssText = 'position: relative; display: inline-block; max-width: 100%; user-select: none;';
  container.contentEditable = 'false';

  const img = document.createElement('img');
  img.src = settings.url;
  img.alt = settings.altText || 'Image';
  img.draggable = false; // Prevent browser default drag

  // Apply dimensions
  if (settings.width) {
    img.style.width = typeof settings.width === 'number' ? `${settings.width}px` : settings.width;
  } else if (layout === 'full-width') {
    img.style.width = '100%';
  } else {
    img.style.maxWidth = '100%';
  }

  if (settings.height && !settings.width) {
    img.style.height = typeof settings.height === 'number' ? `${settings.height}px` : settings.height;
  } else {
    img.style.height = 'auto';
  }

  img.style.display = 'block';

  // Apply image style
  applyImageStyle(img, settings.imageStyle || 'default');

  container.appendChild(img);

  // ── Selection state ──
  const isSelected = wrapper.getAttribute('data-block-selected') === 'true';

  if (isSelected) {
    // Selection outline on the image
    img.style.outline = '2px solid var(--ws-primary)';
    img.style.outlineOffset = '1px';

    // 8-point resize handles
    attachResizeHandles(container, img, wrapper, settings, editorAPI);

    // Floating toolbar
    attachFloatingToolbar(container, img, wrapper, settings, editorAPI);
  }

  wrapper.appendChild(container);

  // Caption (shown when selected or when caption exists)
  attachCaption(wrapper, settings, isSelected, editorAPI);
}

// ═════════════════════════════════════════════════════════════════════
// UTILITY: upgradeRawImageToBlock
// Converts a raw <img> tag (e.g. from paste) into a managed Image Block
// ═════════════════════════════════════════════════════════════════════
export function upgradeRawImageToBlock(img: HTMLImageElement, editorAPI: BlockEditorAPI): HTMLElement | null {
  if (!img || !img.parentNode) return null;
  if (img.closest('[data-block-id]')) return null;

  const wrapper = document.createElement('div');
  const blockId = 'blk_' + Math.random().toString(36).substr(2, 9);
  wrapper.setAttribute('data-block-id', blockId);
  wrapper.setAttribute('data-block-type', 'image');
  wrapper.setAttribute('data-block-selected', 'true');
  wrapper.setAttribute('contenteditable', 'false');

  const width = img.offsetWidth || undefined;
  const settings = { url: img.src, layout: 'inline', width };
  wrapper.setAttribute('data-block-settings', JSON.stringify(settings));

  img.parentNode.replaceChild(wrapper, img);
  buildImageDOM(wrapper, settings, editorAPI);

  return wrapper;
}
