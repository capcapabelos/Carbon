const fs = require('fs');
const content = fs.readFileSync('E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx', 'utf8');

let depth = 0;
let lines = content.split('\n');
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  // Simple brace counting (ignoring strings and comments for a quick check)
  // Let's strip strings and comments first
  let cleaned = line.replace(/`[^`]*`/g, '').replace(/"[^"]*"/g, '').replace(/'[^']*'/g, '').replace(/\/\/.*/g, '');
  
  for (let char of cleaned) {
    if (char === '{') depth++;
    if (char === '}') {
      depth--;
      if (depth < 0) {
        console.log(`Extra closing brace at line ${i + 1}: ${line}`);
        process.exit(1);
      }
    }
  }
}
console.log(`Final depth: ${depth}`);
