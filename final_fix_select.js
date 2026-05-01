const fs = require('fs');
const file = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let content = fs.readFileSync(file, 'utf8');

// Replace deselection
content = content.replace(
  /editor\?\.querySelectorAll\('\[data-block-selected="true"\]'\)\.forEach\(el => \{\r?\n\s*el\.setAttribute\('data-block-selected', 'false'\);\r?\n\s*\}\);/,
  `editor?.querySelectorAll('[data-block-selected="true"]').forEach(el => {
      el.setAttribute('data-block-selected', 'false');
      const bType = el.getAttribute('data-block-type');
      const bSettings = JSON.parse(el.getAttribute('data-block-settings') || '{}');
      if (bType === 'image') buildImageDOM(el, bSettings, editorAPI);
      else if (bType === 'video') buildVideoDOM(el, bSettings, editorAPI);
    });`
);

// Replace selection
content = content.replace(
  /if \(blockEl\.getAttribute\('data-block-inline'\) !== 'true'\) \{\r?\n\s*e\.stopPropagation\(\);\r?\n\s*blockEl\.setAttribute\('data-block-selected', 'true'\);\r?\n\s*\}/,
  `if (blockEl.getAttribute('data-block-inline') !== 'true') {
        e.stopPropagation();
        blockEl.setAttribute('data-block-selected', 'true');
        if (blockType === 'image') buildImageDOM(blockEl, settings, editorAPI);
        else if (blockType === 'video') buildVideoDOM(blockEl, settings, editorAPI);
      }`
);

fs.writeFileSync(file, content);
