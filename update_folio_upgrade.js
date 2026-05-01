const fs = require('fs');
const file = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let content = fs.readFileSync(file, 'utf8');

// 1. Add import
if (!content.includes('upgradeRawImageToBlock')) {
  content = content.replace(
    /import \{ buildImageDOM \} from '\.\/blocks\/ImageBlock';/,
    "import { buildImageDOM, upgradeRawImageToBlock } from './blocks/ImageBlock';"
  );
}

// 2. Add raw image upgrade logic in handleEditorClick
const rawImgLogic = `
    // Check if clicked on a raw image (pasted from web/HTML)
    const rawImg = target.closest('img');
    const isInsideBlock = target.closest('[data-block-id]');
    if (rawImg && !isInsideBlock) {
      const wrapper = upgradeRawImageToBlock(rawImg, editorAPI);
      if (wrapper) {
        const blockId = wrapper.getAttribute('data-block-id') || '';
        const settings = JSON.parse(wrapper.getAttribute('data-block-settings') || '{}');
        setActiveBlock({ id: blockId, type: 'image', settings });
        setActiveBlockEl(wrapper);
        e.stopPropagation();
        triggerAutoSave();
        return;
      }
    }
`;

if (!content.includes('upgradeRawImageToBlock(rawImg')) {
  content = content.replace(
    /    \/\/ Check if clicked on a resource link — navigate directly/,
    rawImgLogic + '\n    // Check if clicked on a resource link — navigate directly'
  );
}

fs.writeFileSync(file, content);
