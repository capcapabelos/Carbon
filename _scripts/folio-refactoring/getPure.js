const { execSync } = require('child_process');
const fs = require('fs');
const buffer = execSync('git show HEAD:components/workspace/tabs/pages/folio/FolioEditor.tsx', { maxBuffer: 10 * 1024 * 1024 });
fs.writeFileSync('original_pure.tsx', buffer);
console.log('Saved original_pure.tsx. Size: ' + buffer.length);
