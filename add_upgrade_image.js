const fs = require('fs');
const file = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/blocks/ImageBlock.ts';
let content = fs.readFileSync(file, 'utf8');

const upgradeLogic = `
export function upgradeRawImageToBlock(img: HTMLImageElement, editorAPI: import('./types').BlockEditorAPI): HTMLElement | null {
  if (!img || !img.parentNode) return null;
  // Don't upgrade if it's already inside a block
  if (img.closest('[data-block-id]')) return null;

  const wrapper = document.createElement('div');
  const blockId = 'blk_' + Math.random().toString(36).substr(2, 9);
  wrapper.setAttribute('data-block-id', blockId);
  wrapper.setAttribute('data-block-type', 'image');
  wrapper.setAttribute('data-block-selected', 'true');
  
  const settings = { url: img.src, layout: 'inline' };
  wrapper.setAttribute('data-block-settings', JSON.stringify(settings));
  
  img.parentNode.replaceChild(wrapper, img);
  buildImageDOM(wrapper, settings, editorAPI);
  
  return wrapper;
}
`;

if (!content.includes('upgradeRawImageToBlock')) {
  content += '\n' + upgradeLogic;
  fs.writeFileSync(file, content);
}
