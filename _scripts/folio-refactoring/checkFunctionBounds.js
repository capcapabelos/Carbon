const { Project } = require('ts-morph');
const project = new Project();
project.addSourceFileAtPath('E:/DATA/Ngoding/Node/original_utf8.tsx');
const sourceFile = project.getSourceFileOrThrow('original_utf8.tsx');
const folioInner = sourceFile.getFunction('FolioEditorInner');

console.log('FolioEditorInner starts at line: ' + folioInner.getStartLineNumber());
console.log('FolioEditorInner ends at line: ' + folioInner.getEndLineNumber());
