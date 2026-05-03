const fs = require('fs');
const lines = fs.readFileSync('original_pure.tsx', 'utf8').split('\n');
const matches = lines.map((l, i) => l.includes('handleOntologySelect') ? i : -1).filter(i => i !== -1);
console.log('Matches at lines:', matches);
