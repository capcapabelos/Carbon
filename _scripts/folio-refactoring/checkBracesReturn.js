const fs = require('fs');
const content = fs.readFileSync('E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx', 'utf8');

let depth = 0;
let lines = content.split('\n');

const innerStart = lines.findIndex(l => l.includes('function FolioEditorInner'));
const returnStart = lines.findIndex(l => l.includes('return (') && !l.includes('return () =>'));

for (let i = innerStart; i <= returnStart; i++) {
  const line = lines[i];
  let cleaned = line.replace(/`[^`]*`/g, '').replace(/"[^"]*"/g, '').replace(/'[^']*'/g, '').replace(/\/\/.*/g, '').replace(/\{\/\*.*\*\/\}/g, '');
  
  for (let char of cleaned) {
    if (char === '{') depth++;
    if (char === '}') depth--;
    if (depth < 0) {
      console.log(`Depth went negative BEFORE RETURN at line ${i + 1}: ${line}`);
      process.exit(1);
    }
  }
}
console.log(`Depth at return statement: ${depth}`);
