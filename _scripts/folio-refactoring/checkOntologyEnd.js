const fs = require('fs');
const content = fs.readFileSync('E:/DATA/Ngoding/Node/original.tsx', 'utf8').split('\n');

for (let i = 1465; i < 1600; i++) {
  if (content[i].includes('}, [')) {
    console.log(i + ': ' + content[i]);
  }
}
