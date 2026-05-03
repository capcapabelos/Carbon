const fs = require('fs');
// PowerShell '>' adds BOM for UTF-16 LE. Node reads it as UCS-2/UTF-16 LE.
const buffer = fs.readFileSync('original_raw.txt');
const text = buffer.toString('utf16le').replace(/^\uFEFF/, '');
fs.writeFileSync('original_utf8_true.tsx', text, 'utf8');
console.log('Lines: ' + text.split('\n').length);
