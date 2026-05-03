const fs = require('fs');
const lines = fs.readFileSync('E:/DATA/Ngoding/Node/original_utf8_direct.tsx', 'utf8').split('\n');
console.log('Total lines array length: ' + lines.length);
console.log('Line 1723: ' + lines[1722]);
console.log('Line 1724: ' + lines[1723]);
console.log('Line 1725: ' + lines[1724]);
console.log('Line 2000: ' + lines[1999]);
