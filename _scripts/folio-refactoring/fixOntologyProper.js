const fs = require('fs');
const orig = fs.readFileSync('E:/DATA/Ngoding/Node/original.tsx', 'utf16le').split('\n');

const start = orig.findIndex(l => l.includes('const handleOntologySelect = useCallback('));
let end = orig.findIndex((l, i) => i > start && l.includes('}, [triggerAutoSave]);'));

const handleOntologyCode = orig.slice(start, end + 1).join('\n');

const path = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let lines = fs.readFileSync(path, 'utf8').split('\n');

// Find insertion point
const insertIdx = lines.findIndex(l => l.includes('const handleInput = useCallback(() => {'));
if (insertIdx > -1) {
  lines.splice(insertIdx, 0, handleOntologyCode + '\n');
}

fs.writeFileSync(path, lines.join('\n'));
console.log(`Injected handleOntologySelect (lines: ${end - start + 1})`);
