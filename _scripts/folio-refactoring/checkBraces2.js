const fs = require('fs');
const content = fs.readFileSync('E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx', 'utf8');

let depth = 0;
let lines = content.split('\n');
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  let cleaned = line.replace(/`[^`]*`/g, '').replace(/"[^"]*"/g, '').replace(/'[^']*'/g, '').replace(/\/\/.*/g, '').replace(/\{\/\*.*\*\/\}/g, '');
  
  // also strip JSX things that might confuse the simple counter?
  // JSX `{` and `}` are perfectly balanced.
  
  for (let char of cleaned) {
    if (char === '{') depth++;
    if (char === '}') depth--;
  }
}
console.log(`Final depth: ${depth}`);
