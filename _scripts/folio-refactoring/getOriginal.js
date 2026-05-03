const { execSync } = require('child_process');
const fs = require('fs');

const output = execSync('git show HEAD:components/workspace/tabs/pages/folio/FolioEditor.tsx', { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
fs.writeFileSync('E:/DATA/Ngoding/Node/original_utf8_direct.tsx', output);
console.log('Saved to original_utf8_direct.tsx. Lines: ' + output.split('\n').length);
