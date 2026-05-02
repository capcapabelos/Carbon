import { BlockEditorAPI } from './types';

// ─── Callout theme presets ────────────────────────────────────────────────────
const THEMES: Record<string, { bg: string; border: string; accent: string; text: string; icon: string; label: string }> = {
  info:    { bg: 'rgba(45,114,210,0.08)',  border: 'rgba(45,114,210,0.3)',  accent: '#2d72d2', text: 'var(--ws-text)', icon: 'ℹ️',  label: 'Note'    },
  success: { bg: 'rgba(35,171,90,0.08)',   border: 'rgba(35,171,90,0.3)',   accent: '#23ab5a', text: 'var(--ws-text)', icon: '✅',  label: 'Tip'     },
  warning: { bg: 'rgba(250,160,0,0.08)',   border: 'rgba(250,160,0,0.3)',   accent: '#c87300', text: 'var(--ws-text)', icon: '⚠️',  label: 'Warning' },
  danger:  { bg: 'rgba(220,50,50,0.08)',   border: 'rgba(220,50,50,0.3)',   accent: '#dc3232', text: 'var(--ws-text)', icon: '🚫',  label: 'Danger'  },
  purple:  { bg: 'rgba(130,80,220,0.08)',  border: 'rgba(130,80,220,0.3)',  accent: '#8250dc', text: 'var(--ws-text)', icon: '💡',  label: 'Idea'    },
  neutral: { bg: 'var(--ws-bg-subtle)',    border: 'var(--ws-border)',      accent: 'var(--ws-text-secondary)', text: 'var(--ws-text)', icon: '📌', label: 'Note' },
};

// Quick emoji options for the picker
const EMOJI_LIST = ['ℹ️', '✅', '⚠️', '🚫', '💡', '📌', '🔥', '💎', '🎯', '🧪', '📋', '🔗', '📝', '🎉', '⭐', '🛡️'];

export function buildCalloutDOM(wrapper: HTMLElement, settings: any, editorAPI: BlockEditorAPI) {
  const theme = THEMES[settings.style || 'info'] || THEMES.info;
  const isCollapsed = settings.collapsed === true;
  const icon = settings.icon || theme.icon;
  const existingBody = wrapper.getAttribute('data-callout-content') || '';

  wrapper.innerHTML = '';
  wrapper.style.cssText = `
    border: 1px solid ${theme.border};
    background: ${theme.bg};
    border-radius: 10px;
    overflow: hidden;
    margin: 8px 0;
    transition: border-color 0.2s;
  `;

  // ── HEADER ROW ─────────────────────────────────────────────────────────────
  const header = document.createElement('div');
  header.style.cssText = `display:flex;align-items:center;gap:10px;padding:12px 16px;${settings.collapsible ? 'cursor:pointer;' : ''}`;

  // Collapse arrow
  if (settings.collapsible) {
    const arrow = document.createElement('span');
    arrow.style.cssText = `flex-shrink:0;transition:transform 0.2s;transform:rotate(${isCollapsed ? '0deg' : '90deg'});color:${theme.accent};display:flex;align-items:center;`;
    arrow.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 2l4 4-4 4"/></svg>';
    header.appendChild(arrow);
    header.addEventListener('click', (e) => {
      e.stopPropagation();
      settings.collapsed = !settings.collapsed;
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      buildCalloutDOM(wrapper, settings, editorAPI);
      editorAPI.triggerAutoSave();
    });
  }

  // ── EMOJI ICON (clickable picker) ─────────────────────────────────────────
  const iconWrapper = document.createElement('div');
  iconWrapper.style.cssText = 'position:relative;flex-shrink:0;';

  const iconEl = document.createElement('button');
  iconEl.style.cssText = 'font-size:20px;line-height:1;border:none;background:transparent;cursor:pointer;padding:2px;border-radius:4px;display:flex;align-items:center;';
  iconEl.title = 'Change emoji';
  iconEl.textContent = icon;
  iconEl.onmouseover = () => { iconEl.style.background = 'rgba(0,0,0,0.08)'; };
  iconEl.onmouseout = () => { iconEl.style.background = 'transparent'; };

  // Emoji picker popup
  iconEl.onclick = (e) => {
    e.stopPropagation();
    const existing = iconWrapper.querySelector('.emoji-picker-popup');
    if (existing) { existing.remove(); return; }

    const picker = document.createElement('div');
    picker.className = 'emoji-picker-popup';
    picker.style.cssText = [
      'position:absolute;top:100%;left:0;z-index:30;',
      'background:var(--ws-bg-elevated);border:1px solid var(--ws-border-strong);',
      'border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.15);',
      'padding:8px;display:grid;grid-template-columns:repeat(8,1fr);gap:4px;width:200px;',
    ].join('');

    EMOJI_LIST.forEach(em => {
      const btn = document.createElement('button');
      btn.textContent = em; btn.title = em;
      btn.style.cssText = 'font-size:18px;border:none;background:transparent;cursor:pointer;padding:4px;border-radius:4px;';
      btn.onmouseover = () => { btn.style.background = 'var(--ws-bg-hover)'; };
      btn.onmouseout = () => { btn.style.background = 'transparent'; };
      btn.onclick = (ev) => {
        ev.stopPropagation();
        settings.icon = em;
        wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
        buildCalloutDOM(wrapper, settings, editorAPI);
        editorAPI.triggerAutoSave();
      };
      picker.appendChild(btn);
    });

    iconWrapper.appendChild(picker);
    // Close on outside click
    setTimeout(() => {
      const close = (ev: MouseEvent) => {
        if (!picker.contains(ev.target as Node)) { picker.remove(); document.removeEventListener('click', close); }
      };
      document.addEventListener('click', close);
    }, 0);
  };

  iconWrapper.appendChild(iconEl);
  header.appendChild(iconWrapper);

  // ── TITLE INPUT ────────────────────────────────────────────────────────────
  const titleEl = document.createElement('input');
  titleEl.type = 'text';
  titleEl.value = settings.title || '';
  titleEl.placeholder = theme.label;
  titleEl.style.cssText = `flex:1;border:none;outline:none;background:transparent;font-size:14px;font-weight:600;font-family:inherit;padding:0;color:${theme.accent};`;
  titleEl.addEventListener('input', e => {
    e.stopPropagation();
    settings.title = titleEl.value;
    wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
    editorAPI.triggerAutoSave();
  });
  titleEl.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const bodyEl = wrapper.querySelector('[data-callout-body] [contenteditable]') as HTMLElement;
      bodyEl?.focus();
    }
    e.stopPropagation();
  });
  header.appendChild(titleEl);

  // ── THEME PICKER ───────────────────────────────────────────────────────────
  const themeContainer = document.createElement('div');
  themeContainer.style.cssText = 'display:flex;gap:5px;flex-shrink:0;';

  const themeColors: Record<string, string> = {
    info: '#2d72d2', success: '#23ab5a', warning: '#c87300',
    danger: '#dc3232', purple: '#8250dc', neutral: '#888',
  };
  Object.entries(themeColors).forEach(([themeKey, color]) => {
    const dot = document.createElement('button');
    dot.title = themeKey;
    const isActive = (settings.style || 'info') === themeKey;
    dot.style.cssText = `width:14px;height:14px;border-radius:50%;background:${color};border:${isActive ? '2px solid #fff' : '2px solid transparent'};outline:${isActive ? `2px solid ${color}` : 'none'};cursor:pointer;padding:0;flex-shrink:0;`;
    dot.onclick = e => {
      e.stopPropagation();
      settings.style = themeKey;
      // Reset icon to new theme default only if user hasn't customized it
      if (!settings.icon || settings.icon === THEMES[settings.style]?.icon) {
        settings.icon = THEMES[themeKey].icon;
      }
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      buildCalloutDOM(wrapper, settings, editorAPI);
      editorAPI.triggerAutoSave();
    };
    themeContainer.appendChild(dot);
  });
  header.appendChild(themeContainer);

  wrapper.appendChild(header);

  // ── BODY (editable content) ────────────────────────────────────────────────
  if (!isCollapsed) {
    const bodyWrap = document.createElement('div');
    bodyWrap.setAttribute('data-callout-body', 'true');
    bodyWrap.style.cssText = 'padding:0 16px 14px 52px;';

    const bodyContent = document.createElement('div');
    bodyContent.setAttribute('contenteditable', 'true');
    bodyContent.style.cssText = `font-size:14px;line-height:1.65;color:${theme.text};outline:none;min-height:20px;`;
    bodyContent.innerHTML = existingBody || '<p style="margin:0">Type your content here…</p>';

    bodyContent.addEventListener('input', e => {
      e.stopPropagation();
      wrapper.setAttribute('data-callout-content', bodyContent.innerHTML);
      editorAPI.triggerAutoSave();
    });
    bodyContent.addEventListener('keydown', e => { e.stopPropagation(); });

    bodyWrap.appendChild(bodyContent);
    wrapper.appendChild(bodyWrap);
  }
}