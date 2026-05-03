const fs = require('fs');
const path = 'E:/DATA/Ngoding/Node/components/workspace/tabs/pages/folio/FolioEditor.tsx';
let lines = fs.readFileSync(path, 'utf8').split('\n');

const lastBraceIdx = lines.findLastIndex(l => l === '}');
if (lastBraceIdx > -1) {
  // Wait, the very last brace is for `export default function FolioEditor`.
  // The one before it is the error one.
  const innerBraceIdx = lines.findLastIndex((l, i) => i < lastBraceIdx && l === '}');
  if (innerBraceIdx > -1) {
    lines.splice(innerBraceIdx, 1);
  }
}
fs.writeFileSync(path, lines.join('\n'));
console.log('Removed inner brace');
