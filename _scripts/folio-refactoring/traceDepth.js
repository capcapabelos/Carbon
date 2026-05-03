const fs = require('fs');
const content = fs.readFileSync('E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx', 'utf8');

let depth = 0;
let lines = content.split('\n');

for (let i = 136; i <= 740; i++) {
  const line = lines[i];
  let cleaned = line.replace(/`[^`]*`/g, '').replace(/"[^"]*"/g, '').replace(/'[^']*'/g, '').replace(/\/\/.*/g, '').replace(/\{\/\*.*\*\/\}/g, '');
  
  for (let char of cleaned) {
    if (char === '{') depth++;
    if (char === '}') depth--;
  }
  console.log(`Line ${i + 1} depth: ${depth}`);
}
