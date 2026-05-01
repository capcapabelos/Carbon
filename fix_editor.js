const fs = require('fs');
const file = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let content = fs.readFileSync(file, 'utf8');

content = content.replace(/if \(blockType === 'image'\) buildImageDOM\(wrapper, \{\}, editorAPI\);/, 
  "if (blockType === 'image') buildImageDOM(wrapper, meta || {}, editorAPI);");

content = content.replace(/else if \(blockType === 'video'\) buildVideoDOM\(wrapper, \{\}, editorAPI\);/, 
  "else if (blockType === 'video') buildVideoDOM(wrapper, meta || {}, editorAPI);");
content = content.replace(/else if \(blockType === 'file'\) buildFileDOM\(wrapper, \{\}, editorAPI\);/, 
  "else if (blockType === 'file') buildFileDOM(wrapper, meta || {}, editorAPI);");

content = content.replace(/setActiveBlock\(\{ id: blockId, type: blockType, settings: \{\} \}\);\r?\n\s+setActiveBlockEl\(wrapper\);\r?\n\s+setShowBlockSidebar\(true\);/, 
  "setActiveBlock({ id: blockId, type: blockType, settings: meta || {} });\n      setActiveBlockEl(wrapper);\n      if (blockType !== 'image') setShowBlockSidebar(true);");

content = content.replace(/setActiveBlock\(\{ id: blockId, type: blockType, settings \}\);\r?\n\s+setActiveBlockEl\(blockEl\);\r?\n\s+setShowBlockSidebar\(true\);/, 
  "setActiveBlock({ id: blockId, type: blockType, settings });\n      setActiveBlockEl(blockEl);\n      if (blockType !== 'image') setShowBlockSidebar(true);");

fs.writeFileSync(file, content);
