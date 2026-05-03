const fs = require('fs');
const content = fs.readFileSync('E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx', 'utf8');

let lines = content.split('\n');
console.log(lines.slice(2120, 2145).join('\n'));
