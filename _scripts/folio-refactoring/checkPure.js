const fs = require('fs');
const lines = fs.readFileSync('original_pure.tsx', 'utf8').split('\n');
console.log('Total lines: ' + lines.length);
console.log('Line 219: ' + lines[218]);
console.log('Line 1301: ' + lines[1300]);
