const fs = require('fs');
const file = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/blocks/ImageBlock.ts';
let content = fs.readFileSync(file, 'utf8');

// 1. Upgrade handles to look professional (square, white, subtle shadow)
content = content.replace(
  /handle\.style\.cssText = `\s*position: absolute; width: 12px; height: 12px; background: var\(--ws-primary\); border: 2px solid white; border-radius: 50%; z-index: 10;\s*`;/g,
  `handle.style.cssText = \`
            position: absolute; width: 10px; height: 10px; background: white; border: 1px solid var(--ws-primary); border-radius: 1px; z-index: 10; box-shadow: 0 1px 2px rgba(0,0,0,0.2);
          \`;`
);

// 2. Fix handles offset to match the new size (10px -> -5px)
content = content.replace(
  /if \(pos\.includes\('top'\)\) handle\.style\.top = '-6px'; else handle\.style\.bottom = '-6px';/g,
  "if (pos.includes('top')) handle.style.top = '-5px'; else handle.style.bottom = '-5px';"
);
content = content.replace(
  /if \(pos\.includes\('left'\)\) handle\.style\.left = '-6px'; else handle\.style\.right = '-6px';/g,
  "if (pos.includes('left')) handle.style.left = '-5px'; else handle.style.right = '-5px';"
);

// 3. Fix the image outline to be more professional (no 3px solid, just the handles)
content = content.replace(
  /img\.style\.outline = '3px solid var\(--ws-primary\)';\s*img\.style\.outlineOffset = '2px';/g,
  `img.style.outline = '1px solid var(--ws-primary)';
        img.style.outlineOffset = '0px';`
);

// 4. Update upgradeRawImageToBlock to preserve width/height
content = content.replace(
  /const settings = \{ url: img\.src, layout: 'inline' \};/,
  `const width = img.style.width || img.getAttribute('width') || undefined;
  const height = img.style.height || img.getAttribute('height') || undefined;
  const settings = { url: img.src, layout: 'inline', width, height };`
);

fs.writeFileSync(file, content);
