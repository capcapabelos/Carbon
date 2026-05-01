const fs = require('fs');
const file = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let content = fs.readFileSync(file, 'utf8');

const target1 = `    // Deselect all blocks first
    editor?.querySelectorAll('[data-block-selected="true"]').forEach(el => {
      el.setAttribute('data-block-selected', 'false');
    });`;

const rep1 = `    // Deselect all blocks first
    editor?.querySelectorAll('[data-block-selected="true"]').forEach(el => {
      el.setAttribute('data-block-selected', 'false');
      const bType = el.getAttribute('data-block-type');
      const bSettings = JSON.parse(el.getAttribute('data-block-settings') || '{}');
      if (bType === 'image') buildImageDOM(el, bSettings, editorAPI);
      else if (bType === 'video') buildVideoDOM(el, bSettings, editorAPI);
    });`;

content = content.replace(target1, rep1);

const target2 = `      // Block-level blocks (table, checklist, media) — also visually select
      if (blockEl.getAttribute('data-block-inline') !== 'true') {
        e.stopPropagation();
        blockEl.setAttribute('data-block-selected', 'true');
      }`;

const rep2 = `      // Block-level blocks (table, checklist, media) — also visually select
      if (blockEl.getAttribute('data-block-inline') !== 'true') {
        e.stopPropagation();
        blockEl.setAttribute('data-block-selected', 'true');
        if (blockType === 'image') buildImageDOM(blockEl, settings, editorAPI);
        else if (blockType === 'video') buildVideoDOM(blockEl, settings, editorAPI);
      }`;

content = content.replace(target2, rep2);

fs.writeFileSync(file, content);
