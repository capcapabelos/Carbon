const fs = require('fs');
const content = fs.readFileSync('E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx', 'utf8');

let depth = 0;
let lines = content.split('\n');

const startIndex = lines.findIndex(l => l.includes('const handleOntologySelect ='));
const endIndex = lines.findIndex((l, i) => i > startIndex && l.includes('}, [triggerAutoSave]);'));

console.log('handleOntologySelect braces:');
for (let i = startIndex; i <= endIndex; i++) {
  const line = lines[i];
  let cleaned = line.replace(/`[^`]*`/g, '').replace(/"[^"]*"/g, '').replace(/'[^']*'/g, '').replace(/\/\/.*/g, '');
  for (let char of cleaned) {
    if (char === '{') depth++;
    if (char === '}') depth--;
  }
}
console.log(`Depth after handleOntologySelect: ${depth}`);
