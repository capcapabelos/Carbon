const { Project, SyntaxKind } = require('ts-morph');
const project = new Project();
project.addSourceFileAtPath('E:/DATA/Ngoding/Node/original_pure.tsx');
const sourceFile = project.getSourceFileOrThrow('original_pure.tsx');
const folioInner = sourceFile.getFunction('FolioEditorInner');
console.log('original_pure.tsx parsed successfully!');
console.log('FolioEditorInner starts at line: ' + folioInner.getStartLineNumber());
console.log('FolioEditorInner ends at line: ' + folioInner.getEndLineNumber());
