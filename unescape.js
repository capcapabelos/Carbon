const fs = require('fs');
const file = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/blocks/BasicBlocks.ts';
let content = fs.readFileSync(file, 'utf8');
content = content.replace(/\\`/g, '`');
content = content.replace(/\\\$/g, '$');
fs.writeFileSync(file, content);
