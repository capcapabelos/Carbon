const fs = require('fs');
const path = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let code = fs.readFileSync(path, 'utf8');

const target1 =     if (blockType === 'object-property') {
      pendingOntologyBlockType.current = 'object-property';
      setShowOntologyPicker(true);
      return;
    }

    if (blockType === 'object-media') {
      setShowOntologyPicker(true);
      pendingOntologyBlockType.current = 'object-media';
      return;
    };

const repl1 =     if (['object-property', 'object-property-md', 'object-card', 'object-media'].includes(blockType)) {
      pendingOntologyBlockType.current = blockType;
      setShowOntologyPicker(true);
      return;
    };
    
if (code.includes(target1)) {
    code = code.replace(target1, repl1);
    console.log("Chunk 1 replaced!");
} else {
    code = code.replace(/if \\(blockType === 'object-property'\\) \\{[\\s\\S]*?return;\\s*\\}\\s*if \\(blockType === 'object-media'\\) \\{[\\s\\S]*?return;\\s*\\}/, repl1);
    console.log("Chunk 1 fallback replaced!");
}

const target2Regex = /triggerAutoSave\\(\\);\\s*return;\\s*\\}\\s*\\}, \\\[triggerAutoSave\\\]\\);/;
const match2 = code.match(target2Regex);
if(match2) {
    const repl2 = \      triggerAutoSave();
      return;
    }

    // OBJECT CARD - block-level embed
    if (pending === 'object-card') {
      const blockId = \\\lock-object-card-\\\-\\\\\\;
      const settings = {
        objectId: obj.id, objectName: obj.name,
        objectTypeId: ot.id, objectTypeName: ot.name,
        objectTypeIcon: iconName, objectTypeColor: color,
        properties: obj.properties,
        showProperties: true, showDescription: true,
      };

      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'object-card');
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      const card = document.createElement('div');
      card.className = 'blockObjectCard';
      card.style.cssText = \\\
        border: 1px solid var(--ws-border-strong);
        border-radius: 6px;
        padding: 12px 16px;
        background: var(--ws-bg-elevated);
        display: flex;
        align-items: flex-start;
        gap: 12px;
        cursor: pointer;
        user-select: none;
        margin: 8px 0;
      \\\;

      const iconWrap = document.createElement('div');
      iconWrap.style.cssText = \\\
        width: 32px; height: 32px; min-width: 32px;
        border-radius: 50%;
        background: \\\1A;
        display: flex; align-items: center; justify-content: center;
        color: \\\;
      \\\;
      iconWrap.innerHTML = iconHtml;
      card.appendChild(iconWrap);

      const content = document.createElement('div');
      content.style.cssText = 'flex: 1; min-width: 0;';
      
      const titleWrap = document.createElement('div');
      titleWrap.style.cssText = 'display: flex; align-items: center; gap: 8px; margin-bottom: 4px;';
      titleWrap.innerHTML = \\\<span style="font-weight: 600; font-size: 14px; color: var(--ws-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">\\\</span><span style="font-size: 11px; padding: 2px 6px; border-radius: 4px; background: var(--ws-bg-subtle); border: 1px solid var(--ws-border); color: var(--ws-text-secondary); white-space: nowrap;">\\\</span>\\\;
      content.appendChild(titleWrap);

      const propText = document.createElement('div');
      propText.style.cssText = 'font-size: 12px; color: var(--ws-text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
      propText.innerHTML = \\\Configure visible properties in the sidebar.\\\;
      content.appendChild(propText);

      card.appendChild(content);
      wrapper.appendChild(card);

      const saved = savedSelRange.current;
      if (saved && editor.contains(saved.startContainer)) {
        let insertRef = saved.startContainer;
        while (insertRef && insertRef.parentNode !== editor) insertRef = insertRef.parentNode;
        if (insertRef && insertRef.parentNode === editor) editor.insertBefore(wrapper, insertRef.nextSibling);
        else editor.appendChild(wrapper);
      } else editor.appendChild(wrapper);

      savedSelRange.current = null;
      const p = document.createElement('p'); p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'object-card', settings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);
      triggerAutoSave();
      return;
    }

    // OBJECT PROPERTY MARKDOWN - block-level embed
    if (pending === 'object-property-md') {
      const blockId = \\\lock-object-property-md-\\\-\\\\\\;
      const settings = {
        objectId: obj.id, objectName: obj.name,
        objectTypeId: ot.id, objectTypeName: ot.name,
        objectTypeIcon: iconName, objectTypeColor: color,
        properties: obj.properties,
        markdownProperty: '',
      };

      const wrapper = document.createElement('div');
      wrapper.setAttribute('data-block-id', blockId);
      wrapper.setAttribute('data-block-type', 'object-property-md');
      wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
      wrapper.setAttribute('data-block-selected', 'false');
      wrapper.setAttribute('contenteditable', 'false');

      const card = document.createElement('div');
      card.className = 'blockMarkdownCard';
      card.style.cssText = \\\
        border: 1px solid var(--ws-border-strong);
        border-radius: 6px;
        background: var(--ws-bg-subtle);
        margin: 8px 0;
        overflow: hidden;
      \\\;

      const header = document.createElement('div');
      header.style.cssText = \\\
        display: flex; align-items: center; gap: 8px;
        padding: 6px 12px;
        background: var(--ws-bg-elevated);
        border-bottom: 1px solid var(--ws-border);
        font-size: 11px; color: var(--ws-text-secondary);
      \\\;
      header.innerHTML = \\\<span style="display:inline-flex;align-items:center">\\\</span><span style="font-weight:600;color:var(--ws-text)">\\\</span><span style="color:var(--ws-text-quaternary);margin-left:auto">Markdown Sync</span>\\\;
      card.appendChild(header);

      const content = document.createElement('div');
      content.style.cssText = 'padding: 16px; font-size: 13px; color: var(--ws-text-tertiary); font-style: italic; background: var(--ws-bg);';
      content.innerHTML = 'Select a markdown property in the sidebar to render its contents here.';
      card.appendChild(content);

      wrapper.appendChild(card);

      const saved = savedSelRange.current;
      if (saved && editor.contains(saved.startContainer)) {
        let insertRef = saved.startContainer;
        while (insertRef && insertRef.parentNode !== editor) insertRef = insertRef.parentNode;
        if (insertRef && insertRef.parentNode === editor) editor.insertBefore(wrapper, insertRef.nextSibling);
        else editor.appendChild(wrapper);
      } else editor.appendChild(wrapper);

      savedSelRange.current = null;
      const p = document.createElement('p'); p.innerHTML = '<br>';
      editor.insertBefore(p, wrapper.nextSibling);

      editor.querySelectorAll('[data-block-selected="true"]').forEach(el => el.setAttribute('data-block-selected', 'false'));
      wrapper.setAttribute('data-block-selected', 'true');

      setActiveBlock({ id: blockId, type: 'object-property-md', settings });
      setActiveBlockEl(wrapper);
      setShowBlockSidebar(true);
      triggerAutoSave();
      return;
    }
  }, [triggerAutoSave]);\;

    code = code.replace(target2Regex, repl2);
    console.log("Chunk 2 replaced!");
} else {
    console.log("Chunk 2 NOT FOUND!");
}

fs.writeFileSync(path, code);
console.log("Done patching.");