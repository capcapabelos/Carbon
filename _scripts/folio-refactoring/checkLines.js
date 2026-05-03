const fs = require('fs');
const lines = fs.readFileSync('components/workspace/tabs/pages/folio/FolioEditor.tsx', 'utf8').split('\n');
console.log(lines.slice(2085, 2115).join('\n'));
