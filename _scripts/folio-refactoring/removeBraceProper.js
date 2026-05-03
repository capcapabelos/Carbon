const fs = require('fs');
const path = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let lines = fs.readFileSync(path, 'utf8').split('\n');

const lastBraceIdx = lines.findLastIndex(l => l.trim() === '}');
if (lastBraceIdx > -1) {
  const innerBraceIdx = lines.findLastIndex((l, i) => i < lastBraceIdx && l.trim() === '}');
  if (innerBraceIdx > -1) {
    console.log("Removing brace at line: " + (innerBraceIdx + 1));
    lines.splice(innerBraceIdx, 1);
  }
}
fs.writeFileSync(path, lines.join('\n'));
console.log('Removed inner brace correctly');
