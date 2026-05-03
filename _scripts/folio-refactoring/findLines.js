const fs = require('fs');
const content = fs.readFileSync('E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx', 'utf8').split('\n');

const findLine = (pattern) => content.findIndex(l => l.match(pattern));

console.log('SaveStart:', findLine(/const getCleanContent =/));
console.log('SaveEnd:', findLine(/const updateFormatState = useCallback/));

console.log('FormatStateEnd:', findLine(/const fetchBacklinks = useCallback/));

console.log('BacklinksEnd:', findLine(/const buildChecklistItem =/));

console.log('BlockSystemStart:', findLine(/const buildChecklistItem =/));
console.log('BlockSystemEnd:', findLine(/const slashInsert = useCallback/));

console.log('SlashMenuEnd:', findLine(/const handleInput = useCallback/));
